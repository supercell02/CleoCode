import { describe, expect, test } from "bun:test";
import { MODE_LIST, getToolContracts, isMcpToolAllowed, mcpToolNeedsApproval, modeSchema, toolNeedsApproval } from "./schemas";

describe("modes", () => {
    test("every mode is in the schema and the list", () => {
        expect(MODE_LIST.map((m) => m.id).sort()).toEqual([...modeSchema.options].sort());
    });

    test("tool sets per mode", () => {
        const tools = (mode: (typeof modeSchema.options)[number]) => Object.keys(getToolContracts(mode)).sort();
        expect(tools("PLAN")).toEqual(["glob", "grep", "listDirectory", "readFile"]);
        expect(tools("ASK")).toEqual(tools("PLAN"));
        expect(tools("REVIEW")).toEqual(["git", "glob", "grep", "listDirectory", "readFile"]);
        for (const mode of ["BUILD", "DEBUG", "YOLO"] as const) {
            expect(tools(mode)).toEqual(["bash", "editFile", "glob", "grep", "listDirectory", "readFile", "writeFile"]);
        }
    });

    test("Build and Debug ask before writes and commands; YOLO never asks; reads never ask", () => {
        for (const tool of ["writeFile", "editFile", "bash"]) {
            expect(toolNeedsApproval("BUILD", tool)).toBe(true);
            expect(toolNeedsApproval("DEBUG", tool)).toBe(true);
            expect(toolNeedsApproval("YOLO", tool)).toBe(false);
        }
        expect(toolNeedsApproval("BUILD", "readFile")).toBe(false);
        expect(toolNeedsApproval("REVIEW", "git")).toBe(false);
    });

    test("the skill tool is added in every mode when the user has skills", () => {
        for (const mode of modeSchema.options) {
            expect("skill" in getToolContracts(mode)).toBe(false);
            expect("skill" in getToolContracts(mode, { skills: true })).toBe(true);
        }
    });

    test("MCP tools: read-only modes only get read-only ones; Build/Debug ask for the others", () => {
        expect(isMcpToolAllowed("PLAN", false)).toBe(false);
        expect(isMcpToolAllowed("REVIEW", true)).toBe(true);
        expect(isMcpToolAllowed("BUILD", false)).toBe(true);
        expect(mcpToolNeedsApproval("BUILD", false)).toBe(true);
        expect(mcpToolNeedsApproval("BUILD", true)).toBe(false);
        expect(mcpToolNeedsApproval("YOLO", false)).toBe(false);
    });
});
