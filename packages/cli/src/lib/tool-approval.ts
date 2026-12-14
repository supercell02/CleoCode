/**
 * Approval of writes and commands in modes that ask first (Build, Debug).
 *
 * The agent loop may call several tools at once, so requests wait in a queue
 * and the prompt shows one at a time. "Always" allows that tool for the rest
 * of the session (this queue's lifetime), and settles queued calls of the
 * same tool right away.
 */

export type ApprovalDecision = "allow" | "always" | "deny";

export type ApprovalRequest = {
    toolCallId: string;
    toolName: string;
    input: unknown;
};

type Pending = {
    request: ApprovalRequest;
    resolve: (decision: ApprovalDecision) => void;
};

export class ApprovalQueue {
    private pending: Pending[] = [];
    private alwaysAllowed = new Set<string>();
    private listeners = new Set<() => void>();

    request(request: ApprovalRequest): Promise<ApprovalDecision> {
        if (this.alwaysAllowed.has(request.toolName)) return Promise.resolve("allow");
        return new Promise((resolve) => {
            this.pending.push({ request, resolve });
            this.emit();
        });
    }

    /** The request on screen, or null. Same object until it is answered. */
    current = (): ApprovalRequest | null => this.pending[0]?.request ?? null;

    isAlwaysAllowed(toolName: string): boolean {
        return this.alwaysAllowed.has(toolName);
    }

    respond(decision: ApprovalDecision): void {
        const head = this.pending.shift();
        if (!head) return;
        head.resolve(decision);
        if (decision === "always") {
            this.alwaysAllowed.add(head.request.toolName);
            const rest: Pending[] = [];
            for (const item of this.pending) {
                if (item.request.toolName === head.request.toolName) item.resolve("allow");
                else rest.push(item);
            }
            this.pending = rest;
        }
        this.emit();
    }

    /** Interrupt or leaving the session: every waiting call is declined. */
    denyAll(): void {
        const all = this.pending;
        this.pending = [];
        for (const item of all) item.resolve("deny");
        if (all.length > 0) this.emit();
    }

    subscribe = (listener: () => void): (() => void) => {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    };

    private emit() {
        for (const listener of this.listeners) listener();
    }
}

export class ToolDeclinedError extends Error {
    constructor(toolName: string) {
        super(
            `The user declined this ${toolName} call. Do not retry it: stop and ask the user how they want to proceed.`,
        );
        this.name = "ToolDeclinedError";
    }
}

// ---- what the prompt shows -------------------------------------------------

export type PreviewLine = { kind: "add" | "remove" | "plain"; text: string };

export type ApprovalPreview = {
    /** "Run command", "Edit file"… */
    action: string;
    /** The path or the command's first line. */
    target: string;
    lines: PreviewLine[];
};

export const MAX_PREVIEW_LINES = 6;

function str(input: unknown, key: string): string {
    if (!input || typeof input !== "object") return "";
    const value = (input as Record<string, unknown>)[key];
    return typeof value === "string" ? value : "";
}

function previewLines(text: string, kind: PreviewLine["kind"], max = MAX_PREVIEW_LINES): PreviewLine[] {
    const all = text.replace(/\r\n/g, "\n").split("\n");
    if (all.length > 1 && all.at(-1) === "") all.pop();
    const shown = all.slice(0, max).map((line) => ({ kind, text: line }));
    if (all.length > max) shown.push({ kind: "plain", text: `… ${all.length - max} more lines` });
    return shown;
}

export function approvalPreview(toolName: string, input: unknown): ApprovalPreview {
    switch (toolName) {
        case "bash": {
            const command = str(input, "command");
            const description = str(input, "description");
            return {
                action: "Run command",
                target: description,
                lines: previewLines(command, "plain").map((line, index) =>
                    index === 0 && line.kind === "plain" ? { ...line, text: `$ ${line.text}` } : line,
                ),
            };
        }
        case "writeFile": {
            const content = str(input, "content");
            const lineCount = content === "" ? 0 : content.replace(/\n$/, "").split("\n").length;
            return {
                action: `Write file (${lineCount} ${lineCount === 1 ? "line" : "lines"})`,
                target: str(input, "path"),
                lines: previewLines(content, "add"),
            };
        }
        case "editFile":
            return {
                action: "Edit file",
                target: str(input, "path"),
                lines: [
                    ...previewLines(str(input, "oldString"), "remove", MAX_PREVIEW_LINES / 2),
                    ...previewLines(str(input, "newString"), "add", MAX_PREVIEW_LINES / 2),
                ],
            };
        default: {
            // MCP tools (`<server>_<tool>`): show the arguments.
            let args = "";
            try {
                args = JSON.stringify(input ?? {}, null, 2);
            } catch {
                args = String(input);
            }
            return {
                action: "Call MCP tool",
                target: toolName,
                lines: args && args !== "{}" ? previewLines(args, "plain") : [],
            };
        }
    }
}
