import { describe, expect, test } from "bun:test";
import { ApprovalQueue, approvalPreview, MAX_PREVIEW_LINES } from "./tool-approval";

const call = (toolCallId: string, toolName = "bash") => ({ toolCallId, toolName, input: {} });

describe("ApprovalQueue", () => {
    test("shows one request at a time, in order", async () => {
        const queue = new ApprovalQueue();
        const first = queue.request(call("1"));
        const second = queue.request(call("2", "writeFile"));
        expect(queue.current()?.toolCallId).toBe("1");
        queue.respond("allow");
        expect(await first).toBe("allow");
        expect(queue.current()?.toolCallId).toBe("2");
        queue.respond("deny");
        expect(await second).toBe("deny");
        expect(queue.current()).toBeNull();
    });

    test("current() returns the same object until answered (useSyncExternalStore)", () => {
        const queue = new ApprovalQueue();
        void queue.request(call("1"));
        expect(queue.current()).toBe(queue.current());
    });

    test("always: allows queued and later calls of that tool only", async () => {
        const queue = new ApprovalQueue();
        const a = queue.request(call("1", "bash"));
        const b = queue.request(call("2", "bash"));
        const c = queue.request(call("3", "editFile"));
        queue.respond("always");
        expect(await a).toBe("always");
        expect(await b).toBe("allow");
        expect(queue.current()?.toolCallId).toBe("3");
        expect(await queue.request(call("4", "bash"))).toBe("allow");
        queue.respond("deny");
        expect(await c).toBe("deny");
    });

    test("denyAll declines everything waiting and notifies", async () => {
        const queue = new ApprovalQueue();
        let notified = 0;
        queue.subscribe(() => notified++);
        const a = queue.request(call("1"));
        const b = queue.request(call("2"));
        notified = 0;
        queue.denyAll();
        expect(await Promise.all([a, b])).toEqual(["deny", "deny"]);
        expect(queue.current()).toBeNull();
        expect(notified).toBe(1);
    });
});

describe("approvalPreview", () => {
    test("bash: the command with a $ prompt and its description", () => {
        const preview = approvalPreview("bash", { command: "bun test", description: "Run tests" });
        expect(preview.action).toBe("Run command");
        expect(preview.target).toBe("Run tests");
        expect(preview.lines).toEqual([{ kind: "plain", text: "$ bun test" }]);
    });

    test("editFile: removed then added lines", () => {
        const preview = approvalPreview("editFile", { path: "a.ts", oldString: "x = 1", newString: "x = 2" });
        expect(preview.target).toBe("a.ts");
        expect(preview.lines).toEqual([
            { kind: "remove", text: "x = 1" },
            { kind: "add", text: "x = 2" },
        ]);
    });

    test("writeFile: line count, and long content is cut with a note", () => {
        const content = Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n") + "\n";
        const preview = approvalPreview("writeFile", { path: "big.txt", content });
        expect(preview.action).toBe("Write file (20 lines)");
        expect(preview.lines).toHaveLength(MAX_PREVIEW_LINES + 1);
        expect(preview.lines.at(-1)).toEqual({ kind: "plain", text: `… ${20 - MAX_PREVIEW_LINES} more lines` });
    });
});
