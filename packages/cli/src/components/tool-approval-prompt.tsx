import { useEffect } from "react";
import { TextAttributes } from "@opentui/core";
import { useKeyboard } from "@opentui/react";
import { useKeyboardLayer } from "../providers/keyboard-layer";
import { useTheme } from "../providers/theme";
import { EmptyBorder } from "./border";
import {
    approvalPreview,
    type ApprovalDecision,
    type ApprovalRequest,
} from "../lib/tool-approval";
import { formatToolName } from "../lib/tool-display";

type Props = {
    request: ApprovalRequest;
    onRespond: (decision: ApprovalDecision) => void;
};

const LAYER = "approval";

/**
 * Asks before a write, edit or command in Build and Debug mode.
 * y / enter: allow · a: allow this tool for the rest of the session ·
 * n / esc / ctrl+c: decline (the model is told to stop and ask).
 * While it is shown the input bar is not focused, so keys don't leak into it.
 */
export function ToolApprovalPrompt({ request, onRespond }: Props) {
    const { colors } = useTheme();
    const { push, pop, isTopLayer } = useKeyboardLayer();
    const preview = approvalPreview(request.toolName, request.input);
    const toolLabel = formatToolName(request.toolName);

    useEffect(() => {
        push(LAYER, () => {
            onRespond("deny");
            return true;
        });
        return () => pop(LAYER);
    }, [push, pop, onRespond]);

    useKeyboard((key) => {
        if (!isTopLayer(LAYER)) return;
        if (key.name === "y" || key.name === "return" || key.name === "enter") {
            key.preventDefault();
            onRespond("allow");
        } else if (key.name === "a") {
            key.preventDefault();
            onRespond("always");
        } else if (key.name === "n" || key.name === "escape") {
            key.preventDefault();
            onRespond("deny");
        }
    });

    return (
        <box
            border={["left"]}
            borderColor={colors.info}
            customBorderChars={{ ...EmptyBorder, vertical: "┃" }}
            width="100%"
        >
            <box paddingX={2} paddingY={1} backgroundColor={colors.surface} width="100%" gap={1}>
                <box flexDirection="row" gap={1}>
                    <text fg={colors.info} attributes={TextAttributes.BOLD}>
                        {preview.action}
                    </text>
                    {preview.target ? <text>{preview.target}</text> : null}
                </box>
                {preview.lines.length > 0 ? (
                    <box>
                        {preview.lines.map((line, index) => (
                            <text
                                key={index}
                                fg={line.kind === "add" ? colors.success : line.kind === "remove" ? colors.error : undefined}
                                attributes={line.kind === "plain" && index > 0 ? TextAttributes.DIM : undefined}
                            >
                                {line.kind === "add" ? "+ " : line.kind === "remove" ? "- " : ""}
                                {line.text}
                            </text>
                        ))}
                    </box>
                ) : null}
                <box flexDirection="row" gap={2}>
                    <text>
                        <span fg={colors.success}>y</span> allow
                    </text>
                    <text>
                        <span fg={colors.info}>a</span> always allow {toolLabel} this session
                    </text>
                    <text>
                        <span fg={colors.error}>n</span> decline
                    </text>
                </box>
            </box>
        </box>
    );
}
