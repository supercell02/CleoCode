import { Mode,type ModeType } from "@CleoCode/shared";
import type { Message } from "../../hooks/use-chat";
import { useTheme } from "../../providers/theme";
import { EmptyBorder } from "../border";
import { TextAttributes } from "@opentui/core";
import prettyMs from "pretty-ms";
import type { LanguageModelUsage } from "ai";
import { formatUsageTotal, getMessageUsage } from "../../lib/usage-format";
import { useCatalogIndex } from "../../lib/catalog";
import { summarizeToolCall } from "../../lib/tool-display";

type ClientMessagePart = Message["parts"][number];
type ToolPart = Extract<ClientMessagePart, { type: `tool-${string}` | "dynamic-tool" }>;

type Props ={
    parts: ClientMessagePart[]; 
    model: string;
    mode: ModeType;
    durationMs?: number;
    usage?: LanguageModelUsage;
    streaming?: boolean;
};

function isToolPart(part: ClientMessagePart): part is ToolPart {
    return part.type === "dynamic-tool" || part.type.startsWith("tool-");
};

/**
 * Parts that render something. Thinking and tool calls show only while the
 * reply is in progress; a finished reply keeps just its answer text.
 */
function isVisible(part: ClientMessagePart, inProgress: boolean): boolean {
    if (part.type === "text") return part.text.trim().length > 0;
    if (part.type === "reasoning") return inProgress && part.text.trim().length > 0;
    return inProgress && isToolPart(part);
}

type PartGroup = {
    kind: "text" | "reasoning" | "tool";
    parts: ClientMessagePart[];
    key: string;
};

/** Consecutive parts of one kind share a block; all tool calls in a row stay together. */
function groupConsecutiveParts(parts: ClientMessagePart[], inProgress: boolean): PartGroup[] {
    const groups: PartGroup[] = [];
    parts.forEach((part, i) => {
        if (!isVisible(part, inProgress)) return;
        const kind: PartGroup["kind"] = isToolPart(part) ? "tool" : part.type === "reasoning" ? "reasoning" : "text";
        const last = groups[groups.length - 1];
        if (last && last.kind === kind) {
            last.parts.push(part);
            return;
        }
        const key = isToolPart(part) ? `group-tc-${part.toolCallId}` : `group-${kind}-${i}`;
        groups.push({ kind, parts: [part], key });
    });
    return groups;
};

function toolNameOf(part: ToolPart): string {
    return part.type === "dynamic-tool" ? part.toolName : part.type.slice("tool-".length);
}

export function BotMessage({ 
    parts, 
    model, 
    mode,
    durationMs,
    usage,
    streaming=false,
 }: Props) {
    const { colors } = useTheme();
    const catalog = useCatalogIndex();
    const messageUsage = streaming ? null : getMessageUsage(model, usage, catalog);
    
    
    return (
        <box
            width="100%"
            alignItems="center">
               {groupConsecutiveParts(parts, streaming).map((group,i) => (
                    <box key={group.key} width="100%" paddingTop={i === 0 ? 0 : 1} >
                       
                            {group.parts.map((part,j) => {
                               if (part.type === "reasoning" ) {
                                return(
                                        <box 
                                        key={`reasoning-${j}`} 
                                        border={["left"]} 
                                        borderColor={colors.thinkingBorder}
                                        customBorderChars={{
                                            ...EmptyBorder,
                                            vertical: "│"
                                        }}
                                        paddingX={2}
                                        width="100%"
                                        >
                                            <text attributes={TextAttributes.DIM}>
                                                <em fg={colors.thinking}>Thinking:</em> <em>{part.text.trim()}</em>
                                            </text>
                                        </box>
                                    )
                               }
                               if (isToolPart(part)) {
                                const summary = summarizeToolCall(toolNameOf(part), "input" in part ? part.input : undefined);
                                const running = part.state !== "output-available" && part.state !== "output-error";
                                const failed = part.state === "output-error";
                                return (
                                    <box key={part.toolCallId} paddingX={3} width="100%">
                                        <text>
                                            <span fg={failed ? colors.error : colors.info}>{summary.icon}</span>
                                            {summary.title ? <span attributes={TextAttributes.DIM}> {summary.title}</span> : null}
                                            {summary.detail ? <span> {summary.detail}</span> : null}
                                            {summary.note ? <span attributes={TextAttributes.DIM}>  {summary.note}</span> : null}
                                            {running ? <span attributes={TextAttributes.DIM}> …</span> : null}
                                        </text>
                                        {failed && part.errorText ? (
                                            <text fg={colors.error} attributes={TextAttributes.DIM}>
                                                {"  "}{part.errorText.split(/\r?\n/)[0]}
                                            </text>
                                        ) : null}
                                    </box>
                                );
                               };
                               if(part.type === "text") {
                                 return (
                                    <box key={`text-${j}`} paddingX={3} width="100%">
                                        <text>{part.text}</text>
                                    </box>
                                 )
                               }

                               return null;
                            })}
                    </box>
                ))}
                <box paddingX={3} paddingY={1} gap={1} width="100%">
                    <box flexDirection="row" gap={2}>
                    <text 
                    fg={ mode === Mode.PLAN ? colors.planMode : colors.primary}
                    >
                        ◉
                        </text>

                    <box flexDirection="row" gap={1}>

                       <text>
                        {mode===Mode.PLAN ? "Plan" : "Build"}
                        </text>
                       <text attributes={ TextAttributes.DIM } fg={colors.dimSeparator}>
                        ›
                        </text>
                          <text attributes={ TextAttributes.DIM }>{model}</text>
                        {(durationMs != null) && (
                            <>
                            <text attributes={ TextAttributes.DIM } fg={colors.dimSeparator}>›</text>
                            <text attributes={ TextAttributes.DIM }> 
                                {prettyMs(durationMs)}
                                </text>
                            </>
                        )}
                        {messageUsage && (
                            <>
                            <text attributes={ TextAttributes.DIM } fg={colors.dimSeparator}>›</text>
                            <text attributes={ TextAttributes.DIM }>
                                {formatUsageTotal(messageUsage)}
                                </text>
                            </>
                        )}

                    </box>
                    </box>
                </box>
        </box>
    )
};
