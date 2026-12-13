import { useMemo } from "react";
import { resolveMentions, type MentionProblem } from "../lib/file-mentions";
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
  isByokModelId,
  parseQualifiedModelId,
  summarizeUsage,
  type ModeType,
  type ToolContracts,
} from "@CleoCode/shared";
import { apiClient, getConfiguredApiOrigin, getConfiguredApiUrl } from "../lib/api-client";
import { isSecureApiUrl } from "../lib/config";
import { getAuthForOrigin } from "../lib/auth";
import { useCatalogIndex } from "../lib/catalog";
import { executeLocalTool } from "../lib/local-tools";
import { getErrorMessage } from "../lib/http-errors";
import { getCatalogIndex } from "../lib/catalog";
import { getCredential } from "../lib/key-store";
import { ByokError, providerLabel } from "../lib/model-selection";
import type { UsageTotals } from "../lib/usage-format";

/** Raised when `POST /chat` returns 402 (no credits left). */
export class InsufficientCreditsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InsufficientCreditsError";
  }
}

const UPGRADE_HINT = "Run /upgrade to add more credits.";

/**
 * A server from before BYOK rejects every `provider:model` id in validation
 * ("Unsupported model", 400), which reads like the model is broken. Explain
 * the real cause instead: the server needs restarting or updating.
 */
export function outdatedServerError(
  status: number,
  message: string,
  requestBody: unknown,
  origin: string,
): ByokError | null {
  if (status !== 400 || !/Unsupported model/i.test(message) || typeof requestBody !== "string") return null;
  let model: unknown;
  try {
    model = (JSON.parse(requestBody) as { model?: unknown }).model;
  } catch {
    return null;
  }
  if (typeof model !== "string" || !isByokModelId(model)) return null;
  return new ByokError(
    "byok_server_outdated",
    `The CleoCode server at ${origin} doesn't support your own keys (it is an older version). ` +
      "Restart it if you run it locally, or update the deployment.",
  );
}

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
    const outdated = outdatedServerError(response.status, message, args[1]?.body, new URL(response.url || getConfiguredApiOrigin()).origin);
    if (outdated) throw outdated;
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

/** Running totals of a session, split by billing (shared `summarizeUsage`). */
export type SessionUsage = UsageTotals & {
  inputTokens: number;
  outputTokens: number;
  unpricedTokens: number;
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
  apiUrl: string = getConfiguredApiUrl(),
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
      if (!isSecureApiUrl(apiUrl)) {
        throw new ByokError(
          "byok_insecure_connection",
          `Your provider keys are only sent over HTTPS, but API_URL is ${new URL(apiUrl).origin}. Use an https:// server (localhost is fine for development).`,
        );
      }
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
  // usage and unknown models (never throws). Same shared `summarizeUsage` as
  // the server's `getSessionUsage`, split into CleoCode credits vs BYOK.
  const catalog = useCatalogIndex();
  const sessionUsage = useMemo<SessionUsage>(() => {
    const summary = summarizeUsage(chat.messages, catalog);
    return {
      inputTokens: summary.inputTokens,
      outputTokens: summary.outputTokens,
      totalTokens: summary.totalTokens,
      costUsd: summary.costUsd,
      unpricedTokens: summary.unpricedTokens,
      billing: { credits: summary.credits, byok: summary.byok },
    };
  }, [chat.messages, catalog]);

  return {
    messages: chat.messages,
    status: chat.status,
    error: chat.error,
    sessionUsage,
    /**
     * Sends the user's text plus one text part per `@path` mention (the file
     * or folder contents). Mention problems are returned before the reply
     * streams, so the caller can show them right away.
     */
    submit: async (params: { userText: string; mode:ModeType; model: string }): Promise<MentionProblem[]> => {
        const { attachments, problems } = await resolveMentions(params.userText);
        void chat.sendMessage({
            parts: [
                { type: "text", text: params.userText },
                ...attachments.map((attachment) => ({ type: "text" as const, text: attachment.text })),
            ],
            metadata: {
                mode: params.mode,
                model: params.model,
            },
        });
        return problems;
    },
    abort: chat.stop,
    interrupt: chat.stop,
  }
}
