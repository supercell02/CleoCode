import { Hono } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";

import {
  convertToModelMessages,
  jsonSchema,
  streamText,
  tool,
  type ToolSet,
  validateUIMessages,
  type InferUITools,
  type LanguageModelUsage,
  type UIMessage,
} from "ai";

import { db } from "@CleoCode/database/client";
import type { Prisma } from "@CleoCode/database";
import {
  PROVIDER_CREDENTIAL_HEADER,
  decodeProviderCredential,
  getToolContracts,
  isByokModelId,
  isMcpToolAllowed,
  mcpServersSchema,
  mcpToolsSchema,
  skillSummariesSchema,
  type McpToolDefinition,
  isFreeChatModel,
  modeSchema,
  resolveProvider,
  type ModeType,
  type ProviderCredential,
  type ToolContracts,
} from "@CleoCode/shared";

import { buildSystemPrompt } from "../system-prompt";
import type { AuthenticatedEnv } from "../middleware/require-auth";
import { checkCreditsBalance } from "../middleware/require-credits-balance";
import { calculateCreditsForUsage } from "../lib/credits";
import { ingestAiUsage } from "../lib/polar";
import { FreeModelUnavailableError, isSupportedChatModel, resolveChatModel } from "../lib/models";
import {
  ByokRequestError,
  isKnownByokModel,
  resolveByokChatModel,
} from "../lib/byok";
import { formatByokStreamError, mapByokProviderError, providerHttpStatus, redactSecrets } from "../lib/byok-errors";
import { byokChatLimiter, freeChatLimiter } from "../lib/rate-limit";
import { getCatalogIndex } from "../lib/catalog";

type ChatMessageMetadata = {
  mode?: ModeType;
  model?: string;
  /** "credits": CleoCode platform model. "byok": billed by the user's provider. */
  billing?: "credits" | "byok";
  durationMs?: number;
  usage?: LanguageModelUsage;
};

type CleoCodeUIMessage = UIMessage<
  ChatMessageMetadata,
  never,
  InferUITools<ToolContracts>
>;

const submitSchema = z.object({
  id: z.string(),
  messages: z
    .array(
      z.custom<CleoCodeUIMessage>((value) => {
        return (
          value !== null &&
          typeof value === "object" &&
          "id" in value &&
          "parts" in value
        );
      }),
    )
    .min(1),
  mode: modeSchema,
  model: z
    .string()
    .max(300)
    .refine(
      (model) => isSupportedChatModel(model) || isKnownByokModel(model),
      "Unsupported model",
    ),
  /** The user's skills (name + description); the CLI loads the instructions. */
  skills: skillSummariesSchema.optional(),
  /** Tools of the user's connected MCP servers; the CLI runs the calls. */
  mcpTools: mcpToolsSchema.optional(),
  mcpServers: mcpServersSchema.optional(),
});

/**
 * MCP tools are declared to the model without `execute`: the call streams to
 * the CLI, which runs it against the server and returns the result (like the
 * built-in tools). Read-only modes only get tools marked read-only.
 * Names must not shadow a built-in tool.
 */
/** Every built-in tool name in any mode: an MCP tool may never take one. */
const RESERVED_TOOL_NAMES = new Set([
  ...Object.keys(getToolContracts("BUILD", { skills: true })),
  ...Object.keys(getToolContracts("REVIEW", { skills: true })),
]);

export function buildMcpTools(definitions: McpToolDefinition[], mode: ModeType, builtIn: ToolSet): ToolSet {
  const tools: ToolSet = {};
  for (const definition of definitions) {
    if (RESERVED_TOOL_NAMES.has(definition.name) || definition.name in builtIn) continue;
    if (!isMcpToolAllowed(mode, definition.readOnly)) continue;
    tools[definition.name] = tool({
      description: definition.description,
      inputSchema: jsonSchema(definition.inputSchema as Parameters<typeof jsonSchema>[0]),
    });
  }
  return tools;
}

const submitValidator = zValidator("json", submitSchema, (result, c) => {
  if (!result.success) {
    return c.json({ error: result.error.message }, 400);
  }
});

function hasPendingToolCalls(messages: CleoCodeUIMessage) {
  return messages.parts.some((part) => {
    if (part.type === "dynamic-tool" || part.type.startsWith("tool-")) {
      const state = (part as { state?: string }).state;
      return state !== "output-available" && state !== "output-error";
    }
    return false;
  });
}

type ChatTarget =
  | {
      billing: "credits";
      resolved: ReturnType<typeof resolveChatModel>;
      useTools: true;
    }
  | {
      billing: "byok";
      resolved: ReturnType<typeof resolveByokChatModel>;
      credential: ProviderCredential;
      providerLabel: string;
      useTools: boolean;
    };

const app = new Hono<AuthenticatedEnv>().post(
  "/",
  submitValidator,
  async (c) => {
    const userId = c.get("userId");
    const { id, messages, mode, model, skills = [], mcpTools = [], mcpServers = [] } = c.req.valid("json");
    const byok = isByokModelId(model);

    let target: ChatTarget;
    if (byok) {
      // BYOK: the user's provider bills them; no CleoCode credits needed, so
      // a per-user limit keeps the server from being a free relay (6.4).
      const limited = byokChatLimiter.check(userId);
      if (!limited.ok) {
        c.header("Retry-After", String(limited.retryAfterSeconds));
        return c.json(
          {
            error: `Too many requests with your own keys. Try again in ${limited.retryAfterSeconds}s.`,
            code: "byok_rate_limited",
          },
          429,
        );
      }
      const decoded = decodeProviderCredential(c.req.header(PROVIDER_CREDENTIAL_HEADER));
      if (!decoded.ok) {
        const code = decoded.reason === "missing" ? "byok_credential_missing" : "byok_credential_invalid";
        return c.json({ error: `${decoded.message} Run /keys to add your key.`, code }, 422);
      }
      try {
        const resolved = resolveByokChatModel(model, decoded.credential);
        target = {
          billing: "byok",
          resolved,
          credential: decoded.credential,
          providerLabel: resolveProvider(resolved.provider, getCatalogIndex())?.label ?? resolved.provider,
          useTools: resolved.supportsTools,
        };
      } catch (error) {
        if (error instanceof ByokRequestError) {
          return c.json({ error: error.message, code: error.code }, 422);
        }
        throw error;
      }
    } else if (isFreeChatModel(model)) {
      // Free models: no credits needed or charged; CleoCode's key pays, so
      // each user is rate-limited instead.
      const limited = freeChatLimiter.check(userId);
      if (!limited.ok) {
        c.header("Retry-After", String(limited.retryAfterSeconds));
        return c.json(
          { error: `Too many requests to free models. Try again in ${limited.retryAfterSeconds}s.`, code: "free_rate_limited" },
          429,
        );
      }
      try {
        target = { billing: "credits", resolved: resolveChatModel(model), useTools: true };
      } catch (error) {
        if (error instanceof FreeModelUnavailableError) return c.json({ error: error.message, code: "free_unavailable" }, 503);
        throw error;
      }
    } else {
      const creditsError = await checkCreditsBalance(userId);
      if (creditsError) return c.json({ error: creditsError.error }, creditsError.status);
      target = { billing: "credits", resolved: resolveChatModel(model), useTools: true };
    }
    const billing = target.billing;

    const session = await db.session.findUnique({
      where: { id, userId },
    });

    if (!session) {
      return c.json({ error: "Session not found" }, 404);
    }

    const startTime = Date.now();
    const builtInTools: ToolSet = getToolContracts(mode, { skills: skills.length > 0 });
    const mcpToolSet = buildMcpTools(mcpTools, mode, builtInTools);
    const tools: ToolSet = { ...builtInTools, ...mcpToolSet };
    const resolvedModel = target.resolved;
    const previousMessages = Array.isArray(session.messages)
      ? (session.messages as unknown as CleoCodeUIMessage[])
      : [];
    const mergedMessages = [...previousMessages];

    for (const message of messages) {
      const incomingMessage = {
        ...message,
        metadata: { ...message.metadata, mode, model, billing },
      } satisfies CleoCodeUIMessage;
      const existingMessageIndex = mergedMessages.findIndex(
        (m) => m.id === incomingMessage.id,
      );

      if (existingMessageIndex !== -1) {
        mergedMessages[existingMessageIndex] = incomingMessage;
      } else {
        mergedMessages.push(incomingMessage);
      }
    }

    const nextMessages = await validateUIMessages<CleoCodeUIMessage>({
      messages: mergedMessages,
      tools,
    });

    const modelMessages = await convertToModelMessages(nextMessages, { tools });
    let completedUsage: LanguageModelUsage | null = null;

    const knownSecrets = target.billing === "byok" ? [target.credential.apiKey] : [];
    const result = streamText({
      model: resolvedModel.model,
      system: buildSystemPrompt({
        mode,
        tools: target.useTools,
        skills,
        mcpServers: Object.keys(mcpToolSet).length > 0 ? mcpServers : [],
      }),
      messages: modelMessages,
      // Models without tool support (custom ids, NVIDIA Tier B/C) chat only.
      ...(target.useTools ? { tools } : {}),
      providerOptions: resolvedModel.providerOptions,
      onFinish(event) {
        completedUsage = event.totalUsage;
      },
      onError({ error }) {
        // Replaces the default console.error(error): never log raw provider errors for BYOK.
        if (target.billing === "byok") {
          const mapped = mapByokProviderError(error, target.providerLabel, knownSecrets);
          // Code + HTTP status only (the message may quote provider text).
          console.warn("BYOK provider error", {
            provider: target.resolved.provider,
            code: mapped.code,
            httpStatus: providerHttpStatus(error),
          });
          return;
        }
        console.error(error);
      },
    });

    return result.toUIMessageStreamResponse<CleoCodeUIMessage>({
      originalMessages: nextMessages,
      messageMetadata({ part }) {
        if (part.type === "start") {
          return { mode, model, billing };
        }

        if (part.type !== "finish") return undefined;
        // `part.totalUsage` is the synchronous source of truth on the finish
        // chunk. The outer `completedUsage` (set in `streamText onFinish`) is
        // only a fallback — it may not have fired yet when this runs, which
        // previously dropped `usage` and left client totals at zero.
        const usage = part.totalUsage ?? completedUsage;
        const hasBillableUsage =
          usage?.inputTokens != null && usage?.outputTokens != null;
        return {
          mode,
          model,
          billing,
          durationMs: Date.now() - startTime,
          ...(hasBillableUsage ? { usage } : {}),
        };
      },
      async onFinish(event) {
        if (event.isAborted) return;

        if (hasPendingToolCalls(event.responseMessage)) return;

        await db.session.update({
          where: { id, userId },
          data: {
            messages: event.messages as unknown as Prisma.JsonArray,
          },
        });

        // BYOK usage is billed by the user's provider, never in CleoCode credits;
        // free models are never billed.
        if (target.billing !== "credits" || isFreeChatModel(model)) return;
        if (!completedUsage) return;

        try {
          const billableUsage = calculateCreditsForUsage({
            provider: target.resolved.provider,
            model: target.resolved.modelId,
            usage: completedUsage,
          });

          await ingestAiUsage({
            externalCustomerId: userId,
            eventId: `chat-message:${event.responseMessage.id}`,
            credits: billableUsage.credits,
          });
        } catch (error) {
          console.error("Failed to ingest Polar AI Usage for chat message", {
            error,
            sessionId: id,
            messageId: event.responseMessage.id,
            userId,
          });
        }
      },
      onError(error) {
        if (target.billing === "byok") {
          return formatByokStreamError(
            mapByokProviderError(error, target.providerLabel, knownSecrets),
          );
        }
        return redactSecrets(error instanceof Error ? error.message : String(error));
      },
    });
  },
);

export default app;
