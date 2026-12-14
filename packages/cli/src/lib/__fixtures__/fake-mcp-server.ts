/**
 * Minimal MCP server over stdio (newline-delimited JSON-RPC) for tests:
 * tools `echo` (read-only) and `fail` (returns isError).
 */
const tools = [
    {
        name: "echo",
        description: "Echo the text back",
        inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
        annotations: { readOnlyHint: true },
    },
    { name: "fail", description: "Always fails", inputSchema: { type: "object", properties: {} } },
];

function send(message: unknown) {
    process.stdout.write(JSON.stringify(message) + "\n");
}

function handle(message: { id?: number | string; method?: string; params?: Record<string, unknown> }) {
    if (message.id === undefined) return; // notification
    switch (message.method) {
        case "initialize":
            return send({
                jsonrpc: "2.0",
                id: message.id,
                result: {
                    protocolVersion: (message.params?.protocolVersion as string) ?? "2025-06-18",
                    capabilities: { tools: {} },
                    serverInfo: { name: "fake", version: "1.0.0" },
                    instructions: "Use echo to repeat text.",
                },
            });
        case "tools/list":
            return send({ jsonrpc: "2.0", id: message.id, result: { tools } });
        case "tools/call": {
            const name = message.params?.name;
            const args = (message.params?.arguments ?? {}) as { text?: string };
            if (name === "echo") {
                return send({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: `echo: ${args.text}` }] } });
            }
            return send({ jsonrpc: "2.0", id: message.id, result: { isError: true, content: [{ type: "text", text: "it broke" }] } });
        }
        case "ping":
            return send({ jsonrpc: "2.0", id: message.id, result: {} });
        default:
            return send({ jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } });
    }
}

let buffer = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk: string) => {
    buffer += chunk;
    let newline;
    while ((newline = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) handle(JSON.parse(line));
    }
});
