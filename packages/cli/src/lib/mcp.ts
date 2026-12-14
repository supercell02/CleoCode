/**
 * MCP servers: connects to the configured servers (`mcp-config.ts`), lists
 * their tools for the chat request, and runs the model's calls.
 *
 * Like opencode, a tool is offered to the model as `<server>_<tool>` (other
 * characters become `_`). Connections start in the background when the CLI
 * starts; a chat request waits a little for servers still connecting.
 *
 * Project servers (`.cleocode/mcp.json`) wait for /mcp → trust: a config
 * from a cloned repo could run any command or send your env tokens anywhere.
 */
import { createMCPClient, type MCPClient } from "@ai-sdk/mcp";
import { StdioMCPTransport } from "@ai-sdk/mcp/mcp-stdio";
import {
    MAX_MCP_TOOLS_PER_REQUEST,
    MCP_TOOL_NAME_PATTERN,
    type McpServerSummary,
    type McpToolDefinition,
} from "@CleoCode/shared";
import { scrubbedEnv } from "./child-env";
import {
    isProjectTrusted,
    loadMcpConfig,
    trustProject,
    type McpConfigProblem,
    type McpServerConfig,
} from "./mcp-config";

const DEFAULT_CONNECT_TIMEOUT_MS = 30_000;
const CALL_TIMEOUT_MS = 120_000;
const MAX_RESULT_CHARS = 20_000;
/** How long a chat request waits for servers that are still connecting. */
export const REQUEST_WAIT_MS = 5_000;

export type McpServerStatus = "connecting" | "connected" | "failed" | "disabled" | "untrusted";

export type McpTool = McpToolDefinition & { server: string; toolName: string };

export type McpServerState = {
    name: string;
    config: McpServerConfig;
    status: McpServerStatus;
    error?: string;
    tools: McpTool[];
    instructions?: string;
};

/** `<server>_<tool>`, only [A-Za-z0-9_-], like opencode's effectiveName. */
export function mcpToolName(server: string, tool: string): string {
    const clean = (value: string) => value.replace(/[^A-Za-z0-9_-]/g, "_");
    return `${clean(server.replaceAll(".", "_"))}_${clean(tool)}`.slice(0, 128);
}

function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(message)), ms);
        promise.then(
            (value) => {
                clearTimeout(timer);
                resolve(value);
            },
            (error) => {
                clearTimeout(timer);
                reject(error);
            },
        );
    });
}

function errorText(error: unknown): string {
    return (error instanceof Error ? error.message : String(error)).split("\n")[0]!.slice(0, 300);
}

type CallResult = Awaited<ReturnType<MCPClient["callTool"]>>;

/** Text for the model: structured content, else text parts; other media noted. */
export function formatToolResult(result: CallResult): { text: string; isError: boolean } {
    const record = result as Record<string, unknown>;
    const content = Array.isArray(record.content) ? (record.content as Record<string, unknown>[]) : [];
    const pieces: string[] = [];
    for (const part of content) {
        if (part.type === "text" && typeof part.text === "string") pieces.push(part.text);
        else if (part.type === "resource" && typeof part.resource === "object" && part.resource && "text" in part.resource) {
            pieces.push(String((part.resource as { text: unknown }).text));
        } else if (part.type === "resource_link" && typeof part.uri === "string") pieces.push(`[resource ${part.uri}]`);
        else if (typeof part.type === "string") pieces.push(`[${part.type} content omitted]`);
    }
    let text = pieces.join("\n").trim();
    if (record.structuredContent !== undefined && !text) text = JSON.stringify(record.structuredContent, null, 2);
    if (!text && "toolResult" in record) text = JSON.stringify(record.toolResult, null, 2);
    if (text.length > MAX_RESULT_CHARS) text = `${text.slice(0, MAX_RESULT_CHARS)}\n... (truncated, ${text.length} total chars)`;
    return { text, isError: record.isError === true };
}

export class McpManager {
    private servers = new Map<string, McpServerState>();
    private clients = new Map<string, MCPClient>();
    private listeners = new Set<() => void>();
    private pending = new Map<string, Promise<void>>();
    private snapshot: McpServerState[] = [];
    problems: McpConfigProblem[] = [];
    private started = false;

    constructor(
        private cwd: string = process.cwd(),
        private home?: string,
    ) {}

    /** Reads the config and connects every enabled, trusted server (once). */
    start(): void {
        if (this.started) return;
        this.started = true;
        this.reload();
    }

    /** Re-reads the config, closes everything and connects again. */
    reload(): void {
        void this.closeAll();
        const { servers, problems } = loadMcpConfig(this.cwd, this.home);
        this.problems = problems;
        this.servers.clear();
        const trusted = isProjectTrusted(this.cwd, this.home);
        for (const config of servers) {
            const status: McpServerStatus = config.disabled
                ? "disabled"
                : config.source === "project" && !trusted
                  ? "untrusted"
                  : "connecting";
            this.servers.set(config.name, { name: config.name, config, status, tools: [] });
            if (status === "connecting") this.connect(config.name);
        }
        this.emit();
    }

    trustProjectAndConnect(): void {
        trustProject(this.cwd, this.home);
        for (const state of this.servers.values()) {
            if (state.status === "untrusted") {
                this.update(state.name, { status: "connecting", error: undefined });
                this.connect(state.name);
            }
        }
    }

    reconnect(name: string): void {
        const state = this.servers.get(name);
        if (!state || state.status === "untrusted" || state.status === "disabled") return;
        const client = this.clients.get(name);
        this.clients.delete(name);
        void client?.close().catch(() => {});
        this.update(name, { status: "connecting", error: undefined, tools: [] });
        this.connect(name);
    }

    private connect(name: string): void {
        const state = this.servers.get(name);
        if (!state) return;
        const promise = this.open(state.config)
            .then(({ client, tools, instructions }) => {
                if (this.servers.get(name)?.config !== state.config) {
                    void client.close().catch(() => {});
                    return;
                }
                this.clients.set(name, client);
                this.update(name, { status: "connected", tools, instructions, error: undefined });
            })
            .catch((error) => {
                if (this.servers.get(name)?.config !== state.config) return;
                this.update(name, { status: "failed", error: errorText(error), tools: [] });
            })
            .finally(() => this.pending.delete(name));
        this.pending.set(name, promise);
    }

    private async open(config: McpServerConfig) {
        const transport =
            config.type === "local"
                ? new StdioMCPTransport({
                      command: config.command[0]!,
                      args: config.command.slice(1),
                      // Provider keys are scrubbed like for bash; set what the server needs in "env".
                      env: { ...scrubbedEnv(process.env), ...config.env },
                      cwd: config.cwd ?? this.cwd,
                      stderr: "ignore",
                  })
                : { type: config.transport, url: config.url, headers: config.headers };
        const timeout = config.timeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
        const client = await withTimeout(
            createMCPClient({ transport, clientName: "cleocode", onUncaughtError: () => {} }),
            timeout,
            `did not start within ${Math.round(timeout / 1000)}s`,
        );
        try {
            const listed = await withTimeout(client.listTools(), timeout, "did not list its tools in time");
            const tools: McpTool[] = [];
            for (const tool of listed.tools) {
                const name = mcpToolName(config.name, tool.name);
                if (!MCP_TOOL_NAME_PATTERN.test(name)) continue;
                tools.push({
                    name,
                    server: config.name,
                    toolName: tool.name,
                    description: (tool.description ?? tool.title ?? "").slice(0, 4000),
                    inputSchema: (tool.inputSchema ?? { type: "object", properties: {} }) as Record<string, unknown>,
                    readOnly: tool.annotations?.readOnlyHint === true,
                });
            }
            return { client, tools, instructions: client.instructions?.slice(0, 4000) };
        } catch (error) {
            void client.close().catch(() => {});
            throw error;
        }
    }

    /** Waits up to `ms` for servers still connecting. */
    async ready(ms: number = REQUEST_WAIT_MS): Promise<void> {
        if (this.pending.size === 0) return;
        await Promise.race([Promise.allSettled([...this.pending.values()]), new Promise((r) => setTimeout(r, ms))]);
    }

    list = (): McpServerState[] => this.snapshot;

    /** Tools of connected servers, for the chat request. */
    tools(): McpTool[] {
        const tools: McpTool[] = [];
        for (const state of this.servers.values()) {
            if (state.status === "connected") tools.push(...state.tools);
        }
        return tools.slice(0, MAX_MCP_TOOLS_PER_REQUEST);
    }

    /** Connected servers, with their own usage instructions. */
    serverSummaries(): McpServerSummary[] {
        return [...this.servers.values()]
            .filter((state) => state.status === "connected")
            .map((state) => ({ name: state.name, ...(state.instructions ? { instructions: state.instructions } : {}) }));
    }

    findTool(name: string): McpTool | undefined {
        return this.tools().find((tool) => tool.name === name);
    }

    async callTool(name: string, args: unknown): Promise<string> {
        const tool = this.findTool(name);
        if (!tool) throw new Error(`MCP tool ${name} is not available (is its server connected? see /mcp)`);
        const client = this.clients.get(tool.server);
        if (!client) throw new Error(`MCP server "${tool.server}" is not connected`);
        const result = await withTimeout(
            client.callTool({
                name: tool.toolName,
                arguments: (args && typeof args === "object" ? args : {}) as Record<string, unknown>,
            }),
            CALL_TIMEOUT_MS,
            `MCP tool ${name} did not answer within ${CALL_TIMEOUT_MS / 1000}s`,
        );
        const { text, isError } = formatToolResult(result);
        if (isError) throw new Error(text || `MCP tool ${name} returned an error`);
        return text || "(no output)";
    }

    async closeAll(): Promise<void> {
        const clients = [...this.clients.values()];
        this.clients.clear();
        await Promise.allSettled(clients.map((client) => client.close()));
    }

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    private update(name: string, patch: Partial<McpServerState>) {
        const state = this.servers.get(name);
        if (!state) return;
        this.servers.set(name, { ...state, ...patch });
        this.emit();
    }

    private emit() {
        this.snapshot = [...this.servers.values()];
        for (const listener of this.listeners) listener();
    }
}

let shared: McpManager | null = null;

/** The CLI's MCP manager (started on first use). */
export function getMcpManager(): McpManager {
    if (!shared) {
        shared = new McpManager();
        shared.start();
        // Stop stdio servers with the CLI.
        process.once("exit", () => void shared?.closeAll());
    }
    return shared;
}
