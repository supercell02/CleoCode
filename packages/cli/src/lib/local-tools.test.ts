import { describe, expect, test } from "bun:test";
import { checkGitArgs, executeLocalTool } from "./local-tools";

describe("mode tool gating", () => {
    test("read-only modes refuse writes and commands", async () => {
        for (const mode of ["PLAN", "ASK", "REVIEW"] as const) {
            await expect(executeLocalTool("bash", { command: "echo hi" }, mode)).rejects.toThrow(/not allowed/);
            await expect(executeLocalTool("writeFile", { path: "x", content: "" }, mode)).rejects.toThrow(/not allowed/);
        }
    });

    test("git is only for Review", async () => {
        for (const mode of ["PLAN", "ASK", "BUILD", "DEBUG", "YOLO"] as const) {
            await expect(executeLocalTool("git", { subcommand: "status" }, mode)).rejects.toThrow(/not allowed/);
        }
    });

    test("Review runs a read-only git command", async () => {
        const result = (await executeLocalTool("git", { subcommand: "status", args: ["--short"] }, "REVIEW")) as {
            exitCode: number;
        };
        expect(result.exitCode).toBe(0);
    });

    test("Review rejects subcommands that write", async () => {
        await expect(executeLocalTool("git", { subcommand: "commit", args: [] }, "REVIEW")).rejects.toThrow();
    });
});

describe("checkGitArgs", () => {
    test("blocks options that write files, run programs or leave the repo", () => {
        for (const arg of ["--output=x.patch", "--output", "--ext-diff", "--textconv", "--no-index", "--EXT-DIFF"]) {
            expect(() => checkGitArgs([arg])).toThrow(/not allowed/);
        }
    });

    test("allows ordinary read options", () => {
        expect(() => checkGitArgs(["--stat", "HEAD~1", "--", "src"])).not.toThrow();
    });
});
