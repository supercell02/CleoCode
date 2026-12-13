import { useMemo } from "react";
import { useChat as useAiChat } from "@ai-sdk/react";
import {
  DefaultChatTransport,
  type InferUITools,
  lastAssistantMessageIsCompleteWithToolCalls,
  type LanguageModelUsage,
  type UIMessage,
} from "ai";

import {
  PROVIDER_CREDENTIAL_HEADER,
  encodeProviderCredential,
  estimateCostUsd,
  findChatModelPricing,
  parseQualifiedModelId,
  type ModeType,
  type ToolContracts,
} from "@CleoCode/shared";
import { apiClient, getConfiguredApiOrigin } from "../lib/api-client";
import { getAuthForOrigin } from "../lib/auth";
import { useCatalogIndex } from "../lib/catalog";
import { executeLocalTool } from "../lib/local-tools";
import { getErrorMessage } from "../lib/http-errors";
import { getCatalogIndex } from "../lib/catalog";
import { getCredential } from "../lib/key-store";
import { ByokError, providerLabel } from "../lib/model-selection";

/** Raised when `POST /chat` returns 402 (no credits left). */
export class InsufficientCreditsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InsufficientCreditsError";
  }
}

const UPGRADE_HINT = "Run /upgrade to add more credits.";

// Turns JSON error bodies (`{ error }`) into readable errors instead of the
// AI SDK's default raw response text, and tags 402 so the UI can hint /upgrade.
const chatFetch: typeof fetch = Object.assign(
  async (...args: Parameters<typeof fetch>) => {
    const response = await fetch(...args);
    if (response.ok) return response;

    // BYOK problems found before streaming: 422 with a `byok_*` code
    // (never 401/402, so they can't log the user out or ask for credits).
    const code = await response
      .clone()
      .json()
      .then((data: { code?: unknown }) => (typeof data.code === "string" ? data.code : undefined))
      .catch(() => undefined);
    const message = await getErrorMessage(response);
    if (code?.startsWith("byok_")) {
      throw new ByokError(code, message);
    }
    if (response.status === 402) {
      throw new InsufficientCreditsError(
        /\/upgrade/.test(message) ? message : `${message} ${UPGRADE_HINT}`,
      );
    }
    throw new Error(message);
  },
  { preconnect: fetch.preconnect },
);

export type ChatMessageMetadata = {
  mode?: ModeType;
  model?: string;
  /** "credits": CleoCode platform model. "byok": billed by the user's provider. */
  billing?: "credits" | "byok";
  durationMs?: number;
  usage?: LanguageModelUsage;
};

type ChatTools = {
  [Name in keyof InferUITools<ToolContracts>]: {
    input: InferUITools<ToolContracts>[Name]["input"];
    output: unknown;
  };
};

export type Message = UIMessage<ChatMessageMetadata, never, ChatTools>;

export type SessionUsage = {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
};

const EMPTY_SESSION_USAGE: SessionUsage = {
  inputTokens: 0,
  outputTokens: 0,
  totalTokens: 0,
  costUsd: 0,
};

/**
 * Body + headers for `POST /chat`. BYOK models carry the user's key in
 * `x-cleocode-provider-credential` (decision D1: per request, never stored
 * by the server). Exported for tests.
 */
export async function prepareChatRequest(
  sessionId: string,
  messages: Message[],
  headers: HeadersInit | undefined,
) {
    const message = messages[messages.length - 1];
    if (!message) throw new Error("No messages to send");

    const metadata = messages.findLast(
      (m) => m.metadata?.mode && m.metadata?.model,
    )?.metadata;
    const previousMessage = messages[messages.length - 2];
    const requestMessages =
      message.role === "assistant" && previousMessage?.role === "user"
        ? [previousMessage, message]
        : [message];

    const model = message.metadata?.model ?? metadata?.model;

    // BYOK: send the user's key for this request only (decision D1).
    const requestHeaders = new Headers(headers);
    const byok = model ? parseQualifiedModelId(model) : null;
    if (byok) {
      const credential = await getCredential(byok.provider);
      if (!credential) {
        throw new ByokError(
          "byok_credential_missing",
          `No ${providerLabel(byok.provider, getCatalogIndex())} key is set up. Run /keys to add it.`,
        );
      }
      requestHeaders.set(PROVIDER_CREDENTIAL_HEADER, encodeProviderCredential(credential));
    }

    return {
      headers: requestHeaders,
      body: {
        id: sessionId,
        messages: requestMessages,
        mode: message.metadata?.mode ?? metadata?.mode,
        model,
      },
    };
}

export function useChat(sessionId: string, initialMessages: Message[]) {
  const transport = useMemo(() => {
    return new DefaultChatTransport<Message>({
      api: apiClient.chat.$url().toString(),
      fetch: chatFetch,
      headers() {
        const auth = getAuthForOrigin(getConfiguredApiOrigin());
        return auth ? { Authorization: `Bearer ${auth.token}` } : new Headers();
      },
      prepareSendMessagesRequest({ messages, headers }) {
        return prepareChatRequest(sessionId, messages, headers);
      },
    });
  }, [sessionId]);

  const chat = useAiChat<Message>({
    id: sessionId,
    messages: initialMessages,
    transport,
    onToolCall({ toolCall }) {
      const mode = chat.messages.at(-1)?.metadata?.mode ?? "BUILD";
      void executeLocalTool(toolCall.toolName, toolCall.input, mode).then(
        (output) =>
          chat.addToolOutput({
            tool: toolCall.toolName as keyof ChatTools,
            toolCallId: toolCall.toolCallId,
            output,
          }),
      )
      .catch((error) =>
        chat.addToolOutput({
            tool: toolCall.toolName as keyof ChatTools,
            toolCallId: toolCall.toolCallId,
            state: "output-error",
            errorText: error instanceof Error ? error.message : String(error),
        })
    )
    },
    sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
  });

  // Running session totals. `metadata.usage` only arrives on `finish`
  // (server `routes/chat.ts`), so this recomputes exactly once per completed
  // assistant message. Skips streaming/aborted/history messages without
  // usage and unknown models (never throws). Mirrors server `getSessionUsage`
  // totals (per-message pricing, 4-decimal session total).
  const catalog = useCatalogIndex();
  const sessionUsage = useMemo<SessionUsage>(() => {
    let inputTokens = 0;
    let outputTokens = 0;
    let rawCostUsd = 0;

    for (const m of chat.messages) {
      const model = m.metadata?.model;
      const usage = m.metadata?.usage;
      if (!model || !usage) continue;

      const inTokens = usage.inputTokens;
      const outTokens = usage.outputTokens;
      if (inTokens == null || outTokens == null) continue;

      const supported = findChatModelPricing(model, catalog);
      if (!supported) continue;

      inputTokens += inTokens;
      outputTokens += outTokens;
      rawCostUsd += estimateCostUsd(
        { inputTokens: inTokens, outputTokens: outTokens },
        supported.pricing,
      );
    }

    if (inputTokens === 0 && outputTokens === 0) return EMPTY_SESSION_USAGE;

    return {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens,
      costUsd: Math.round(rawCostUsd * 10000) / 10000,
    };
  }, [chat.messages, catalog]);

  return {
    messages: chat.messages,
    status: chat.status,
    error: chat.error,
    sessionUsage,
    submit: (params: { userText: string; mode:ModeType; model: string }) => {
        return chat.sendMessage({
            text: params.userText,
            metadata: {
                mode: params.mode,
                model: params.model,
            },
        })
    },
    abort: chat.stop,
    interrupt: chat.stop,
  }
}
