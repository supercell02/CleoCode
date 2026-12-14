/**
 * MCP server configuration.
 *
 * Files (project entries override user entries of the same name):
 *   ~/.cleocode/mcp.json            user servers, always started
 *   <project>/.cleocode/mcp.json    project servers; local (command) ones start
 *                                   only after the project is trusted in /mcp,
 *                                   because a cloned repo could run anything
 *
 * Both common shapes are accepted:
 *
 *   opencode:   { "mcp": { "servers": { "github": { "type": "remote", "url": "…", "headers": {…} },
 *                                         "fs": { "type": "local", "command": ["npx", "-y", "pkg"],
 *                                                 "environment": { "TOKEN": "{env:MY_TOKEN}" } } } } }
 *               (also "mcp": { name: … } or "servers": { name: … } at the top)
 *   mcpServers: { "mcpServers": { "fs": { "command": "npx", "args": ["-y", "pkg"], "env": {…} },
 *                                 "api": { "type": "http", "url": "…", "headers": {…} } } }
 *
 * `{env:NAME}` and `${NAME}` in env values, headers and urls read the
 * environment, so tokens need not be written in the file.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export type McpSource = "user" | "project";

export type McpServerConfig =
    | {
          name: string;
          source: McpSource;
          type: "local";
          command: string[];
          env: Record<string, string>;
          cwd?: string;
          disabled: boolean;
          timeoutMs?: number;
      }
    | {
          name: string;
          source: McpSource;
          type: "remote";
          url: string;
          transport: "http" | "sse";
          headers: Record<string, string>;
          disabled: boolean;
          timeoutMs?: number;
      };

export type McpConfigProblem = { file: string; message: string };

export const SERVER_NAME_PATTERN = /^[A-Za-z0-9_.-]{1,64}$/;

export function mcpConfigFiles(cwd: string = process.cwd(), home: string = homedir()) {
    return [
        { file: join(home, ".cleocode", "mcp.json"), source: "user" as const },
        { file: join(cwd, ".cleocode", "mcp.json"), source: "project" as const },
    ];
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `{env:NAME}` / `${NAME}` → the variable's value ("" when unset). */
export function expandEnv(value: string, env: NodeJS.ProcessEnv = process.env): string {
    return value
        .replace(/\{env:([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name: string) => env[name] ?? "")
        .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, name: string) => env[name] ?? "");
}

function stringRecord(value: unknown, env: NodeJS.ProcessEnv): Record<string, string> {
    if (!isRecord(value)) return {};
    const out: Record<string, string> = {};
    for (const [key, item] of Object.entries(value)) {
        if (typeof item === "string") out[key] = expandEnv(item, env);
    }
    return out;
}

function serverEntries(json: unknown): Record<string, unknown> {
    if (!isRecord(json)) return {};
    if (isRecord(json.mcpServers)) return json.mcpServers;
    if (isRecord(json.mcp)) return isRecord(json.mcp.servers) ? json.mcp.servers : json.mcp;
    if (isRecord(json.servers)) return json.servers;
    return {};
}

function timeoutOf(entry: Record<string, unknown>): number | undefined {
    const timeout = entry.timeout;
    if (typeof timeout === "number" && timeout > 0) return timeout;
    if (isRecord(timeout) && typeof timeout.startup === "number" && timeout.startup > 0) return timeout.startup;
    return undefined;
}

/** One server entry in either shape, or an error message. */
export function parseServerEntry(
    name: string,
    entry: unknown,
    source: McpSource,
    baseDir: string,
    env: NodeJS.ProcessEnv = process.env,
): McpServerConfig | string {
    if (!SERVER_NAME_PATTERN.test(name)) return `server name "${name}" may only use letters, digits, _ . -`;
    if (!isRecord(entry)) return `server "${name}" must be an object`;
    const disabled = entry.disabled === true || entry.enabled === false;
    const timeoutMs = timeoutOf(entry);
    const type = typeof entry.type === "string" ? entry.type : undefined;

    if (typeof entry.url === "string" || type === "remote" || type === "http" || type === "sse" || type === "streamable-http") {
        if (typeof entry.url !== "string" || !entry.url) return `server "${name}" needs a url`;
        const url = expandEnv(entry.url, env);
        try {
            const parsed = new URL(url);
            if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return `server "${name}" url must be http(s)`;
        } catch {
            return `server "${name}" has an invalid url`;
        }
        return {
            name,
            source,
            type: "remote",
            url,
            transport: type === "sse" ? "sse" : "http",
            headers: stringRecord(entry.headers, env),
            disabled,
            ...(timeoutMs ? { timeoutMs } : {}),
        };
    }

    let command: string[] = [];
    if (Array.isArray(entry.command)) command = entry.command.filter((part): part is string => typeof part === "string");
    else if (typeof entry.command === "string") command = [entry.command];
    if (Array.isArray(entry.args)) command.push(...entry.args.filter((part): part is string => typeof part === "string"));
    if (command.length === 0 || !command[0]) return `server "${name}" needs a command or a url`;
    return {
        name,
        source,
        type: "local",
        command,
        env: { ...stringRecord(entry.env, env), ...stringRecord(entry.environment, env) },
        ...(typeof entry.cwd === "string" ? { cwd: resolve(baseDir, entry.cwd) } : {}),
        disabled,
        ...(timeoutMs ? { timeoutMs } : {}),
    };
}

export function loadMcpConfig(
    cwd: string = process.cwd(),
    home: string = homedir(),
    env: NodeJS.ProcessEnv = process.env,
): { servers: McpServerConfig[]; problems: McpConfigProblem[] } {
    const byName = new Map<string, McpServerConfig>();
    const problems: McpConfigProblem[] = [];
    for (const { file, source } of mcpConfigFiles(cwd, home)) {
        if (!existsSync(file)) continue;
        let json: unknown;
        try {
            json = JSON.parse(readFileSync(file, "utf8"));
        } catch (error) {
            problems.push({ file, message: `is not valid JSON: ${error instanceof Error ? error.message : String(error)}` });
            continue;
        }
        // The project file's folder is .cleocode/; relative cwd values mean the project root.
        const baseDir = source === "project" ? cwd : dirname(file);
        for (const [name, entry] of Object.entries(serverEntries(json))) {
            const parsed = parseServerEntry(name, entry, source, baseDir, env);
            if (typeof parsed === "string") problems.push({ file, message: parsed });
            else byName.set(name, parsed);
        }
    }
    return { servers: [...byName.values()], problems };
}

// ---- trusted projects -------------------------------------------------------

function trustFile(home: string = homedir()) {
    return join(home, ".cleocode", "mcp-trust.json");
}

function readTrusted(home?: string): string[] {
    try {
        const json = JSON.parse(readFileSync(trustFile(home), "utf8")) as { trusted?: unknown };
        return Array.isArray(json.trusted) ? json.trusted.filter((item): item is string => typeof item === "string") : [];
    } catch {
        return [];
    }
}

function projectKey(cwd: string): string {
    const key = resolve(cwd);
    return process.platform === "win32" ? key.toLowerCase() : key;
}

export function isProjectTrusted(cwd: string = process.cwd(), home?: string): boolean {
    return readTrusted(home).includes(projectKey(cwd));
}

export function trustProject(cwd: string = process.cwd(), home?: string): void {
    const trusted = new Set(readTrusted(home));
    trusted.add(projectKey(cwd));
    const file = trustFile(home);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ trusted: [...trusted] }, null, 2) + "\n", { mode: 0o600 });
}
