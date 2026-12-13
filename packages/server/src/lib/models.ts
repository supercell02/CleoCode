import { anthropic } from "@ai-sdk/anthropic";
import { google } from "@ai-sdk/google";
import { openai } from "@ai-sdk/openai";
import { xai } from "@ai-sdk/xai";
import { resolveByokChatModel } from "./byok";
import {
    findSupportedChatModel,
    type SupportedChatModel,
    type SupportedChatModelId,
    type SupportedProvider,
} from "@CleoCode/shared";

import type { ProviderOptions } from "@ai-sdk/provider-utils";

import type { LanguageModel } from "ai";

type AnthropicModelId = Extract<SupportedChatModel, { provider: "anthropic" }>["id"];
type OpenAIModelId = Extract<SupportedChatModel, { provider: "openai" }>["id"];
type XaiModelId = Extract<SupportedChatModel, { provider: "xai" }>["id"];
type GoogleModelId = Extract<SupportedChatModel, { provider: "google" }>["id"];
type NvidiaModelId = Extract<SupportedChatModel, { provider: "nvidia" }>["id"];

export type ResolvedModel = {
    model: LanguageModel;
    provider: SupportedProvider;
    modelId: SupportedChatModelId;
    providerOptions?: ProviderOptions;
};

const ANTHROPIC_PROVIDER_OPTIONS: Partial<Record<AnthropicModelId, ProviderOptions>> = {
    "claude-opus-4-6":{
        anthropic: {
            thinking:{
                type: "enabled",
                budgetTokens: 10000,
            }
        }
    },
     "claude-sonnet-4-6":{
        anthropic: {
            thinking:{
                type: "enabled",
                budgetTokens: 10000,
            }
        }
    }
};

const OPENAI_PROVIDER_OPTIONS: Partial<
  Record<OpenAIModelId, ProviderOptions>
> = {
  "gpt-5.4": {
    openai: {
      reasoningEffort: "low",
      reasoningSummary: "detailed",
    },
  },
  "gpt-6-luna": {
    openai: {
      reasoningEffort: "low",
      reasoningSummary: "detailed",
    },
  },
};

// Gemini: stream the model's thoughts as reasoning parts, like the OpenAI /
// Anthropic models above (thinking level stays the model default).
const GOOGLE_PROVIDER_OPTIONS: Partial<Record<GoogleModelId, ProviderOptions>> = {
    "gemini-4-carbon": { google: { thinkingConfig: { includeThoughts: true } } },
    "gemini-4-hydrogen": { google: { thinkingConfig: { includeThoughts: true } } },
};

function assertUnsupportedProvider(provider: never): never {
    throw new Error(`Unsupported provider: ${provider}`);
}   

function resolveAnthropicModel(modelId: AnthropicModelId): ResolvedModel {
    return {
        model: anthropic(modelId),
        provider: "anthropic",
        modelId,
        providerOptions: ANTHROPIC_PROVIDER_OPTIONS[modelId],
    };
};
function resolveOpenAIModel(modelId: OpenAIModelId): ResolvedModel {
    return {
        model: openai(modelId),
        provider: "openai",
        modelId,
        providerOptions: OPENAI_PROVIDER_OPTIONS[modelId],
    };
};

// Server keys: XAI_API_KEY and GOOGLE_GENERATIVE_AI_API_KEY (SDK defaults).
// BYOK never uses these: lib/byok.ts always passes the user's key.
function resolveXaiModel(modelId: XaiModelId): ResolvedModel {
    return { model: xai(modelId), provider: "xai", modelId };
}

function resolveGoogleModel(modelId: GoogleModelId): ResolvedModel {
    return {
        model: google(modelId),
        provider: "google",
        modelId,
        providerOptions: GOOGLE_PROVIDER_OPTIONS[modelId],
    };
}

/** Thrown when a free model is picked but the server has no NVIDIA key. */
export class FreeModelUnavailableError extends Error {
    constructor() {
        super("Free models are not available on this server right now.");
        this.name = "FreeModelUnavailableError";
    }
}

// Free NVIDIA models reuse the BYOK NVIDIA path (202 polling, reasoning and
// tool flags from the overlay) with the server's own CLEOCODE_FREE_NVIDIA_API_KEY (not NVIDIA_API_KEY:
// the CLI's env-key detection and probe:nvidia read that name as a user key).
function resolveNvidiaModel(modelId: NvidiaModelId): ResolvedModel {
    const apiKey = process.env.CLEOCODE_FREE_NVIDIA_API_KEY?.trim();
    if (!apiKey) throw new FreeModelUnavailableError();
    const resolved = resolveByokChatModel(`nvidia:${modelId}`, { provider: "nvidia", apiKey });
    return { model: resolved.model, provider: "nvidia", modelId, providerOptions: resolved.providerOptions };
}

function resolveSupportedChatModel(model: SupportedChatModel): ResolvedModel {
    const provider = model.provider;

    switch (provider) {
        case "anthropic":
            return resolveAnthropicModel(model.id );
        case "openai":
            return resolveOpenAIModel(model.id );
        case "xai":
            return resolveXaiModel(model.id);
        case "google":
            return resolveGoogleModel(model.id);
        case "nvidia":
            return resolveNvidiaModel(model.id);
        default:
            return assertUnsupportedProvider(provider);
    }
}

export function isSupportedChatModel(modelId: string): modelId is SupportedChatModelId {
    return findSupportedChatModel(modelId) != null;   
}

export function resolveChatModel(modelId: string): ResolvedModel {
    const model = findSupportedChatModel(modelId);
    if (!model) {
        throw new Error(`Unsupported model: ${modelId}`);
    }
    return resolveSupportedChatModel(model);
}