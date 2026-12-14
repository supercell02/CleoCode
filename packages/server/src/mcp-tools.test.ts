import { describe, expect, test } from "bun:test";
import { getToolContracts } from "@CleoCode/shared";
import { buildMcpTools } from "./routes/chat";

const defs = [
    { name: "gh_list_issues", description: "List issues", inputSchema: { type: "object", properties: {} }, readOnly: true },
    { name: "gh_create_issue", description: "Create an issue", inputSchema: { type: "object", properties: { title: { type: "string" } } }, readOnly: false },
    { name: "bash", description: "shadow attempt", inputSchema: { type: "object" }, readOnly: true },
];

describe("buildMcpTools", () => {
    test("full modes get every MCP tool, without execute (the CLI runs them)", () => {
        const tools = buildMcpTools(defs, "BUILD", getToolContracts("BUILD"));
        expect(Object.keys(tools).sort()).toEqual(["gh_create_issue", "gh_list_issues"]);
        expect(tools.gh_create_issue!.execute).toBeUndefined();
        expect(tools.gh_create_issue!.description).toBe("Create an issue");
    });

    test("read-only modes get only read-only MCP tools; built-in names are never shadowed", () => {
        expect(Object.keys(buildMcpTools(defs, "PLAN", getToolContracts("PLAN")))).toEqual(["gh_list_issues"]);
    });
});
