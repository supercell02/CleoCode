import { describe, expect, test } from "bun:test";
import type { LanguageModelUsage } from "ai";
import { formatTokens, formatUsageTotal, formatUsd, getMessageUsage } from "./usage-format";

function usage(inputTokens?: number, outputTokens?: number): LanguageModelUsage {
    return {
        inputTokens,
        outputTokens,
        totalTokens: undefined,
        inputTokenDetails: { noCacheTokens: undefined, cacheReadTokens: undefined, cacheWriteTokens: undefined },
        outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
    };
}

describe("formatTokens", () => {
    test("formats raw, k and M ranges", () => {
        expect(formatTokens(0)).toBe("0");
        expect(formatTokens(999)).toBe("999");
        expect(formatTokens(1000)).toBe("1k");
        expect(formatTokens(1234)).toBe("1.2k");
        expect(formatTokens(12_400)).toBe("12.4k");
        expect(formatTokens(2_500_000)).toBe("2.50M");
        expect(formatTokens(Number.NaN)).toBe("0");
    });
});

describe("formatUsd / formatUsageTotal", () => {
    test("4 decimals, empty session is $0.0000", () => {
        expect(formatUsd(0.0034)).toBe("$0.0034");
        expect(formatUsd(-1)).toBe("$0.0000");
        expect(formatUsageTotal(null)).toBe("0 tok ($0.0000)");
        expect(formatUsageTotal({ totalTokens: 1200, costUsd: 0.0034 })).toBe("1.2k tok ($0.0034)");
    });
});

describe("getMessageUsage", () => {
    test("prices gpt-5.4 at 2.5 in / 15 out per M", () => {
        const r = getMessageUsage("gpt-5.4", usage(1000, 500));
        expect(r).toEqual({ inputTokens: 1000, outputTokens: 500, totalTokens: 1500, costUsd: 0.01 });
    });

    test("hides when usage, counts or model are missing", () => {
        expect(getMessageUsage("gpt-5.4", undefined)).toBeNull();
        expect(getMessageUsage(undefined, usage(1, 1))).toBeNull();
        expect(getMessageUsage("gpt-5.4", usage(undefined, 10))).toBeNull();
        expect(getMessageUsage("not-a-model", usage(1, 1))).toBeNull();
    });
});

describe("BYOK cost display (Phase 5.2)", () => {
    test("some tokens unpriced → '$x + n/a'", () => {
        expect(formatUsageTotal({ totalTokens: 12_400, costUsd: 0.042, unpricedTokens: 500 })).toBe("12.4k tok ($0.0420 + n/a)");
    });

    test("all unpriced → 'cost n/a'", () => {
        expect(formatUsageTotal({ totalTokens: 1200, costUsd: 0, unpricedTokens: 1200 })).toBe("1.2k tok (cost n/a)");
    });

    test("no unpriced tokens → unchanged", () => {
        expect(formatUsageTotal({ totalTokens: 1200, costUsd: 0.01 })).toBe("1.2k tok ($0.0100)");
    });

    test("message footer for an unpriced BYOK model shows tokens with cost n/a", () => {
        const usage = getMessageUsage("nvidia:some/custom-model", { inputTokens: 300, outputTokens: 200 } as never);
        expect(usage).toEqual({ inputTokens: 300, outputTokens: 200, totalTokens: 500, costUsd: 0, unpricedTokens: 500 });
        expect(formatUsageTotal(usage)).toBe("500 tok (cost n/a)");
        expect(getMessageUsage("gpt-99", { inputTokens: 1, outputTokens: 1 } as never)).toBeNull();
    });
});
