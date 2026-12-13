import { TextAttributes } from "@opentui/core";
import { useTheme } from "../providers/theme";
import { usePromptConfig } from "../providers/prompt-config";
import { Mode } from "@CleoCode/shared";
import { formatUsageTotal, type UsageTotals } from "../lib/usage-format";
import { SESSION_COST_WARNING_USD } from "../lib/config";

export type StatusBarUsage = UsageTotals;

export {
    formatTokens,
    formatUsd,
    formatUsageTotal as formatSessionTotal,
} from "../lib/usage-format";

export function StatusBar({ usage }: { usage?: StatusBarUsage | null }) {
    const { mode, model } = usePromptConfig();
    const { colors } = useTheme();
    const overThreshold = (usage?.costUsd ?? 0) > SESSION_COST_WARNING_USD;
    // New session (or nothing used yet): no "0 tok ($0.00)" placeholder.
    const hasUsage = (usage?.totalTokens ?? 0) > 0;
    return (
        <box flexDirection="row" gap={1} width="100%" justifyContent="space-between">
            <box flexDirection="row" gap={1}>
            <text fg={ mode === Mode.PLAN ? colors.planMode : colors.primary}>
                {mode === Mode.BUILD ? "Build" : "Plan"}
            </text>
            <text attributes={TextAttributes.DIM} fg={colors.dimSeparator}>
                &#8250;
            </text>
            <text fg={colors.primary}>
                {model}
            </text>
            </box>
            {hasUsage ? (
                <text
                    attributes={overThreshold ? undefined : TextAttributes.DIM}
                    fg={overThreshold ? colors.error : undefined}
                >
                    {formatUsageTotal(usage)}
                </text>
            ) : null}
        </box>
    )
}
