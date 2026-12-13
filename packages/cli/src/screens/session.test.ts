import { expect, test } from "bun:test";
import type { Message } from "../hooks/use-chat";
import { isReplyInProgress } from "./session";

const user = { id: "u", role: "user", parts: [{ type: "text", text: "hi" }] } as unknown as Message;
const reply = (...parts: unknown[]) => ({ id: "a", role: "assistant", parts: [{ type: "step-start" }, ...parts] }) as unknown as Message;
const tool = (state: string) => ({ type: "tool-readFile", toolCallId: "t", state, input: { path: "a" }, ...(state === "output-available" ? { output: "x" } : {}) });

test("isReplyInProgress: streaming, local tool running, or result about to be sent", () => {
    expect(isReplyInProgress([user, reply()], "streaming")).toBe(true);
    expect(isReplyInProgress([user], "submitted")).toBe(false);
    // Between requests: the local tool is still running…
    expect(isReplyInProgress([user, reply(tool("input-available"))], "ready")).toBe(true);
    // …or finished and the follow-up request is about to go out.
    expect(isReplyInProgress([user, reply(tool("output-available"))], "ready")).toBe(true);
    // Done: the model answered after the tool.
    expect(isReplyInProgress([user, reply(tool("output-available"), { type: "step-start" }, { type: "text", text: "ok", state: "done" })], "ready")).toBe(false);
    expect(isReplyInProgress([user, reply(tool("input-available"))], "error")).toBe(false);
});
