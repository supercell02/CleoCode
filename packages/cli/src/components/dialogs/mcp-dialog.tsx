import { useSyncExternalStore } from "react";
import { TextAttributes } from "@opentui/core";
import { DialogSearchList } from "../../providers/dialog/dialog-search-list";
import { useTheme } from "../../providers/theme";
import type { ThemeColors } from "../../providers/theme/theme";
import { getMcpManager, type McpServerState } from "../../lib/mcp";

function statusText(server: McpServerState): string {
    switch (server.status) {
        case "connected":
            return `connected · ${server.tools.length} ${server.tools.length === 1 ? "tool" : "tools"}`;
        case "connecting":
            return "connecting…";
        case "failed":
            return `failed: ${server.error ?? "unknown error"} · Enter to retry`;
        case "disabled":
            return "disabled in config";
        case "untrusted":
            return "project server · Enter to trust this project";
    }
}

function statusColor(server: McpServerState, colors: ThemeColors): string {
    return server.status === "connected"
        ? colors.success
        : server.status === "failed"
          ? colors.error
          : server.status === "untrusted"
            ? colors.info
            : "gray";
}

/**
 * /mcp: configured MCP servers and their state. Enter on a failed server
 * reconnects; on an untrusted project server it trusts this project.
 */
export function McpDialogContent() {
    const { colors } = useTheme();
    const mcp = getMcpManager();
    const servers = useSyncExternalStore(mcp.subscribe, mcp.list);

    if (servers.length === 0) {
        return (
            <box flexDirection="column" gap={1}>
                <text>No MCP servers configured.</text>
                <text attributes={TextAttributes.DIM}>
                    Add them to ~/.cleocode/mcp.json (or .cleocode/mcp.json in this project):
                </text>
                <text fg={colors.success}>
                    {'{\n  "mcp": { "servers": {\n    "fs": { "type": "local", "command": ["npx", "-y", "@modelcontextprotocol/server-filesystem", "."] },\n    "api": { "type": "remote", "url": "https://example.com/mcp", "headers": { "Authorization": "Bearer {env:API_TOKEN}" } }\n  } }\n}'}
                </text>
                {mcp.problems.map((problem, i) => (
                    <text key={i} fg={colors.error}>
                        {problem.file} {problem.message}
                    </text>
                ))}
            </box>
        );
    }

    return (
        <box flexDirection="column" gap={1}>
            <DialogSearchList
                items={servers}
                onSelect={(server) => {
                    if (server.status === "untrusted") mcp.trustProjectAndConnect();
                    else if (server.status === "failed" || server.status === "connected") mcp.reconnect(server.name);
                }}
                filterFn={(server, query) => server.name.toLowerCase().includes(query.toLowerCase())}
                renderItem={(server, isSelected) => (
                    <box flexDirection="row" gap={1}>
                        <text selectable={false} fg={isSelected ? "black" : "white"}>
                            {server.name}
                        </text>
                        <text selectable={false} fg={isSelected ? "black" : "gray"}>
                            {server.config.source} · {server.config.type === "local" ? server.config.command[0] : server.config.url}
                        </text>
                        <text selectable={false} fg={isSelected ? "black" : statusColor(server, colors)}>
                            {statusText(server)}
                        </text>
                    </box>
                )}
                getKey={(server) => server.name}
                placeholder="Search servers"
                emptyText="No matching servers"
            />
            {mcp.problems.map((problem, i) => (
                <text key={i} fg={colors.error}>
                    {problem.file} {problem.message}
                </text>
            ))}
            <text attributes={TextAttributes.DIM}>
                Tools are offered to the model as server_tool. Build and Debug ask before calls not marked read-only.
            </text>
        </box>
    );
}
