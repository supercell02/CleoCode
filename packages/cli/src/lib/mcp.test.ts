import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expandEnv, isProjectTrusted, loadMcpConfig, parseServerEntry } from "./mcp-config";
import { McpManager, mcpToolName } from "./mcp";

const root = mkdtempSync(join(tmpdir(), "cleocode-mcp-"));
const home = join(root, "home");
const project = join(root, "project");
mkdirSync(join(home, ".cleocode"), { recursive: true });
mkdirSync(join(project, ".cleocode"), { recursive: true });
afterAll(() => rmSync(root, { recursive: true, force: true }));

/** The rejection message (Bun's `expect(…).rejects` stalls on these calls). */
async function rejection(promise: Promise<unknown>): Promise<string> {
    try {
        await promise;
    } catch (error) {
        return error instanceof Error ? error.message : String(error);
    }
    return "(resolved)";
}

const fakeServer = join(import.meta.dir, "__fixtures__", "fake-mcp-server.ts");

describe("mcp config", () => {
    test("opencode shape and mcpServers shape both parse", () => {
        expect(parseServerEntry("fs", { type: "local", command: ["npx", "-y", "pkg"], environment: { A: "1" } }, "user", "/")).toMatchObject({
            type: "local",
            command: ["npx", "-y", "pkg"],
            env: { A: "1" },
        });
        expect(parseServerEntry("fs", { command: "npx", args: ["pkg"], env: { B: "2" } }, "user", "/")).toMatchObject({
            type: "local",
            command: ["npx", "pkg"],
            env: { B: "2" },
        });
        expect(parseServerEntry("api", { type: "sse", url: "https://x.dev/mcp" }, "user", "/")).toMatchObject({
            type: "remote",
            transport: "sse",
        });
        expect(parseServerEntry("api", { type: "remote", url: "ftp://x" }, "user", "/")).toMatch(/http/);
        expect(parseServerEntry("bad name!", { command: "x" }, "user", "/")).toMatch(/name/);
    });

    test("{env:NAME} and ${NAME} read the environment", () => {
        expect(expandEnv("Bearer {env:TOKEN} ${OTHER}", { TOKEN: "t", OTHER: "o" })).toBe("Bearer t o");
        expect(expandEnv("{env:MISSING}", {})).toBe("");
    });

    test("project entries override user entries; bad JSON is reported", () => {
        writeFileSync(join(home, ".cleocode", "mcp.json"), JSON.stringify({ mcp: { servers: { a: { command: ["u"] }, b: { command: ["u"] } } } }));
        writeFileSync(join(project, ".cleocode", "mcp.json"), JSON.stringify({ mcpServers: { b: { command: "p" } } }));
        const { servers, problems } = loadMcpConfig(project, home);
        expect(servers.map((s) => [s.name, s.source])).toEqual([["a", "user"], ["b", "project"]]);
        expect(problems).toEqual([]);
        writeFileSync(join(project, ".cleocode", "mcp.json"), "{oops");
        expect(loadMcpConfig(project, home).problems[0]!.message).toMatch(/not valid JSON/);
    });

    test("tool names are <server>_<tool> with safe characters", () => {
        expect(mcpToolName("git.hub", "create issue")).toBe("git_hub_create_issue");
    });
});

describe("McpManager with a real stdio server", () => {
    const configure = (where: "user" | "project") => {
        const config = JSON.stringify({ mcp: { servers: { fake: { type: "local", command: [process.execPath, fakeServer] } } } });
        writeFileSync(join(home, ".cleocode", "mcp.json"), where === "user" ? config : "{}");
        writeFileSync(join(project, ".cleocode", "mcp.json"), where === "project" ? config : "{}");
    };

    test("connects, lists tools with read-only hints, calls them, reports tool errors", async () => {
        configure("user");
        const manager = new McpManager(project, home);
        manager.start();
        await manager.ready(15_000);
        const [server] = manager.list();
        expect(server).toMatchObject({ name: "fake", status: "connected", instructions: "Use echo to repeat text." });
        expect(manager.tools().map((t) => [t.name, t.readOnly])).toEqual([["fake_echo", true], ["fake_fail", false]]);
        expect(await manager.callTool("fake_echo", { text: "hi" })).toBe("echo: hi");
        expect(await rejection(manager.callTool("fake_fail", {}))).toBe("it broke");
        expect(await rejection(manager.callTool("nope", {}))).toMatch(/not available/);
        await manager.closeAll();
    }, 30_000);

    test("project servers wait for trust, then connect", async () => {
        configure("project");
        const manager = new McpManager(project, home);
        manager.start();
        expect(manager.list()[0]!.status).toBe("untrusted");
        expect(manager.tools()).toEqual([]);
        manager.trustProjectAndConnect();
        expect(isProjectTrusted(project, home)).toBe(true);
        await manager.ready(15_000);
        expect(manager.list()[0]!.status).toBe("connected");
        await manager.closeAll();
    }, 30_000);

    test("a server that cannot start is marked failed", async () => {
        writeFileSync(join(home, ".cleocode", "mcp.json"), JSON.stringify({ mcp: { servers: { broken: { command: ["cleocode-no-such-binary-xyz"], timeout: 3000 } } } }));
        writeFileSync(join(project, ".cleocode", "mcp.json"), "{}");
        const manager = new McpManager(project, home);
        manager.start();
        await manager.ready(10_000);
        expect(manager.list()[0]!.status).toBe("failed");
        await manager.closeAll();
    }, 20_000);
});
