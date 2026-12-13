import { describe, expect, test } from "bun:test";
import { isSupportedChatModel } from "./models";

describe("isSupportedChatModel", () => {
    test("accepts supported models and rejects retired/unknown ones", () => {
        expect(isSupportedChatModel("gpt-6-luna")).toBe(true);
        expect(isSupportedChatModel("gpt-5.4")).toBe(true);
        expect(isSupportedChatModel("gpt-5.4-nano")).toBe(false);
        expect(isSupportedChatModel("not-a-model")).toBe(false);
    });
});
