import { TextAttributes } from "@opentui/core";
import { useTheme } from "../providers/theme";
import { usePromptConfig } from "../providers/prompt-config";
import { Mode } from "@CleoCode/shared";
import { formatUsageTotal, type UsageTotals } from "../lib/usage-format";
import { SESSION_COST_WARNING_USD } from "../lib/config";
import { useCatalogIndex } from "../lib/catalog";
import { lacksTools } from "../lib/model-selection";

export type StatusBarUsage = UsageTotals;

export {
    formatTokens,
    formatUsd,
    formatUsageTotal as formatSessionTotal,
} from "../lib/usage-format";

export function StatusBar({ usage }: { usage?: StatusBarUsage | null }) {
    const { mode, model } = usePromptConfig();
    const { colors } = useTheme();
    const catalog = useCatalogIndex();
    const overThreshold = (usage?.costUsd ?? 0) > SESSION_COST_WARNING_USD;
    // BUILD with a model that can't call tools: it can only answer in text.
    const noTools = mode === Mode.BUILD && lacksTools(model, catalog);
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
            {noTools ? (
                <text fg={colors.error}>
                    no tools (text only)
                </text>
            ) : null}
            </box>
            <text
                attributes={overThreshold ? undefined : TextAttributes.DIM}
                fg={overThreshold ? colors.error : undefined}
            >
                {formatUsageTotal(usage)}
            </text>
        </box>
    )
}
