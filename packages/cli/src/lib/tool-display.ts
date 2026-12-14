/**
 * One-line, opencode-style summaries of tool calls for the transcript:
 * display only, no expansion.
 *
 *   → Read src/index.ts        ✱ Grep "TODO" in src (*.ts)
 *   → List src                 ← Edit src/index.ts
 *   ✱ Glob "**\/*.tsx" in .     ← Write notes.md
 *   $ bun test                 ⚙ Some Tool key=value
 *   $ git diff --stat
 */

export type ToolSummary = {
    icon: string;
    /** "Read", "Grep"… empty for bash, whose line is the command itself. */
    title: string;
    detail: string;
    /** Dim trailing note (bash description). */
    note?: string;
};

const MAX_DETAIL = 120;

function clip(value: string, max = MAX_DETAIL): string {
    const line = value.split(/\r?\n/)[0]!.trim();
    const more = line.length > max || value.trim().includes("\n");
    return more ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

function str(input: Record<string, unknown>, key: string): string {
    const value = input[key];
    return typeof value === "string" ? value : "";
}

/** "readFile" → "Read File", "my_tool" → "My Tool". */
export function formatToolName(name: string): string {
    return name
        .replace(/[_-]+/g, " ")
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/(^|\s)\S/g, (c) => c.toUpperCase());
}

function quotedIn(input: Record<string, unknown>): string {
    const pattern = `"${clip(str(input, "pattern"), 60)}"`;
    const path = str(input, "path");
    const include = str(input, "include");
    return [pattern, path && path !== "." ? `in ${clip(path, 60)}` : "", include ? `(${clip(include, 30)})` : ""]
        .filter(Boolean)
        .join(" ");
}

export function summarizeToolCall(toolName: string, rawInput: unknown): ToolSummary {
    const input = rawInput && typeof rawInput === "object" ? (rawInput as Record<string, unknown>) : {};
    switch (toolName) {
        case "readFile":
            return { icon: "→", title: "Read", detail: clip(str(input, "path")) };
        case "listDirectory":
            return { icon: "→", title: "List", detail: clip(str(input, "path") || ".") };
        case "glob":
            return { icon: "✱", title: "Glob", detail: quotedIn(input) };
        case "grep":
            return { icon: "✱", title: "Grep", detail: quotedIn(input) };
        case "writeFile":
            return { icon: "←", title: "Write", detail: clip(str(input, "path")) };
        case "editFile":
            return { icon: "←", title: "Edit", detail: clip(str(input, "path")) };
        case "bash": {
            const description = str(input, "description");
            return {
                icon: "$",
                title: "",
                detail: clip(str(input, "command")),
                ...(description ? { note: clip(description, 60) } : {}),
            };
        }
        case "skill":
            return { icon: "✦", title: "Skill", detail: clip(str(input, "name")) };
        case "git": {
            const args = Array.isArray(input.args) ? input.args.filter((arg) => typeof arg === "string") : [];
            return { icon: "$", title: "", detail: clip(["git", str(input, "subcommand"), ...args].join(" ")) };
        }
        default: {
            const args = Object.entries(input)
                .filter(([, value]) => value != null && typeof value !== "object")
                .map(([key, value]) => `${key}=${String(value)}`)
                .join(" ");
            return { icon: "⚙", title: formatToolName(toolName), detail: clip(args) };
        }
    }
}
