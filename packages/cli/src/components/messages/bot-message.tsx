import { type ModeType } from "@CleoCode/shared";
import { modeColor, modeLabel } from "../../lib/mode-style";
import type { Message } from "../../hooks/use-chat";
import { useTheme } from "../../providers/theme";
import { TextAttributes } from "@opentui/core";
import prettyMs from "pretty-ms";
import type { LanguageModelUsage } from "ai";
import { formatUsageTotal, getMessageUsage } from "../../lib/usage-format";
import { useCatalogIndex } from "../../lib/catalog";
import { summarizeToolCall } from "../../lib/tool-display";
import { AnswerText } from "./answer-text";
import { Spinner } from "../spinner";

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
    // Thinking text is never shown; a "Thinking…" indicator stands in for it.
    if (part.type === "reasoning") return false;
    return inProgress && isToolPart(part);
}

/** The model is thinking right now: its latest part is reasoning. */
function isThinkingNow(parts: ClientMessagePart[], inProgress: boolean): boolean {
    if (!inProgress) return false;
    const last = parts.findLast((part) => part.type !== "step-start");
    return last?.type === "reasoning";
}

function ThinkingIndicator({ mode }: { mode: ModeType }) {
    const { colors } = useTheme();
    return (
        <box paddingX={3} width="100%" flexDirection="row" gap={1}>
            <Spinner mode={mode} />
            <text fg={colors.thinking} attributes={TextAttributes.DIM | TextAttributes.ITALIC}>
                Thinking…
            </text>
        </box>
    );
}

type PartGroup = {
    kind: "text" | "tool";
    parts: ClientMessagePart[];
    key: string;
};

/** Consecutive parts of one kind share a block; all tool calls in a row stay together. */
function groupConsecutiveParts(parts: ClientMessagePart[], inProgress: boolean): PartGroup[] {
    const groups: PartGroup[] = [];
    parts.forEach((part, i) => {
        if (!isVisible(part, inProgress)) return;
        const kind: PartGroup["kind"] = isToolPart(part) ? "tool" : "text";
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
                                        <AnswerText content={part.text} streaming={streaming} />
                                    </box>
                                 )
                               }

                               return null;
                            })}
                    </box>
                ))}
                {isThinkingNow(parts, streaming) ? <ThinkingIndicator mode={mode} /> : null}
                <box paddingX={3} paddingY={1} gap={1} width="100%">
                    <box flexDirection="row" gap={2}>
                    <text 
                    fg={modeColor(mode, colors)}
                    >
                        ◉
                        </text>

                    <box flexDirection="row" gap={1}>

                       <text>
                        {modeLabel(mode)}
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
