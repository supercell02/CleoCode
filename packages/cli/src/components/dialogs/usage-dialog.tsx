import { useCallback, useEffect, useMemo, useState } from "react";
import { TextAttributes } from "@opentui/core";
import { format } from "date-fns";
import { useNavigate } from "react-router";
import { useDialog } from "../../providers/dialog";
import { useToast } from "../../providers/toast";
import { useTheme } from "../../providers/theme";
import { apiClient } from "../../lib/api-client";
import { getErrorMessage } from "../../lib/http-errors";
import { openBillingPortal } from "../../lib/upgrade";
import { SESSION_COST_WARNING_USD, USAGE_HISTORY_LIMIT } from "../../lib/config";
import { formatTokens, formatUsageTotal, formatUsd, type UsageTotals } from "../../lib/usage-format";
import { useCatalogIndex } from "../../lib/catalog";
import { providerLabel } from "../../lib/model-selection";
import { DialogSearchList } from "../../providers/dialog/dialog-search-list";

type SessionSummary = {
    id: string;
    title: string;
    createdAt: string;
    usage: UsageTotals;
};

type UsageItem =
    | { kind: "portal" }
    | { kind: "session"; session: SessionSummary };

type UsageDialogContentProps = {
    /** Running totals of the open session; null outside a session. */
    currentUsage: UsageTotals | null;
};

function hasUsage(value: unknown): value is SessionSummary {
    return value != null && typeof value === "object" && "usage" in value;
}

export const UsageDialogContent = ({ currentUsage }: UsageDialogContentProps) => {
    const [sessions, setSessions] = useState<SessionSummary[]>([]);
    const [loading, setLoading] = useState(true);
    const { close } = useDialog();
    const navigate = useNavigate();
    const { show } = useToast();
    const { colors } = useTheme();

    useEffect(() => {
        let ignore = false;

        const fetchUsage = async () => {
            try {
                const res = await apiClient.sessions.$get({
                    query: { withUsage: "true", limit: String(USAGE_HISTORY_LIMIT) },
                });
                if (!res.ok) throw new Error(await getErrorMessage(res));
                const data = (await res.json()) as unknown[];
                if (!ignore) {
                    setSessions(data.filter(hasUsage));
                    setLoading(false);
                }
            } catch (error) {
                if (!ignore) {
                    // Keep the dialog usable (current session + portal) offline.
                    setLoading(false);
                    show({
                        variant: "error",
                        message: error instanceof Error ? error.message : "Failed to load usage history",
                    });
                }
            }
        };

        fetchUsage();
        return () => {
            ignore = true;
        };
    }, [show]);

    const historyTotal = useMemo(() => {
        let totalTokens = 0;
        let costUsd = 0;
        let unpricedTokens = 0;
        const byok = { totalTokens: 0, costUsd: 0, unpricedTokens: 0 };
        for (const s of sessions) {
            totalTokens += s.usage.totalTokens;
            costUsd += s.usage.costUsd;
            unpricedTokens += s.usage.unpricedTokens ?? 0;
            const b = s.usage.billing?.byok;
            if (b) {
                byok.totalTokens += b.totalTokens;
                byok.costUsd += b.costUsd;
                byok.unpricedTokens += b.unpricedTokens;
            }
        }
        const round = (value: number) => Math.round(value * 10000) / 10000;
        return {
            all: { totalTokens, costUsd: round(costUsd), unpricedTokens } satisfies UsageTotals,
            byok: { ...byok, costUsd: round(byok.costUsd) } satisfies UsageTotals,
        };
    }, [sessions]);

    const items = useMemo<UsageItem[]>(
        () => [{ kind: "portal" }, ...sessions.map((session) => ({ kind: "session" as const, session }))],
        [sessions],
    );

    const handleSelect = useCallback(
        async (item: UsageItem) => {
            close();
            if (item.kind === "session") {
                navigate(`/sessions/${item.session.id}`);
                return;
            }
            show({ message: "Opening billing portal..." });
            try {
                await openBillingPortal();
                show({ variant: "success", message: "Billing portal opened in your browser." });
            } catch (error) {
                show({
                    variant: "error",
                    message: error instanceof Error ? error.message : "Failed to open billing portal.",
                });
            }
        },
        [close, navigate, show],
    );

    const currentOverThreshold = (currentUsage?.costUsd ?? 0) > SESSION_COST_WARNING_USD;

    return (
        <box flexDirection="column" gap={1}>
            <box flexDirection="column">
                {currentUsage ? (
                    <box flexDirection="row" gap={1}>
                        <text>This session:</text>
                        <text fg={currentOverThreshold ? colors.error : undefined}>
                            {formatUsageTotal(currentUsage)}
                        </text>
                        <text attributes={TextAttributes.DIM}>
                            {`in ${formatTokens(currentUsage.inputTokens ?? 0)} / out ${formatTokens(currentUsage.outputTokens ?? 0)}`}
                        </text>
                    </box>
                ) : null}
                {currentUsage ? <BillingSplit usage={currentUsage} /> : (
                    <text attributes={TextAttributes.DIM}>No active session.</text>
                )}
                <box flexDirection="row" gap={1}>
                    <text>{`Last ${sessions.length} sessions:`}</text>
                    <text>{loading ? "loading..." : formatUsageTotal(historyTotal.all)}</text>
                    {!loading && historyTotal.byok.totalTokens > 0 ? (
                        <text attributes={TextAttributes.DIM}>
                            {`· your providers: ${formatUsageTotal(historyTotal.byok)}`}
                        </text>
                    ) : null}
                </box>
                <text attributes={TextAttributes.DIM}>
                    {`Estimates from list prices; warns above ${formatUsd(SESSION_COST_WARNING_USD)} per session. Only CleoCode models use credits.`}
                </text>
            </box>
            <DialogSearchList
                items={items}
                onSelect={(item) => void handleSelect(item)}
                filterFn={(item, query) =>
                    item.kind === "portal"
                        ? "open billing portal".includes(query.toLowerCase())
                        : item.session.title.toLowerCase().includes(query.toLowerCase())
                }
                renderItem={(item, isSelected) =>
                    item.kind === "portal" ? (
                        <text selectable={false} fg={isSelected ? "black" : colors.primary}>
                            Open billing portal
                        </text>
                    ) : (
                        <>
                            <text selectable={false} fg={isSelected ? "black" : "white"}>
                                {item.session.title}
                            </text>
                            <box flexGrow={1} />
                            <text
                                selectable={false}
                                fg={isSelected ? "black" : undefined}
                                attributes={TextAttributes.DIM}
                            >
                                {`${formatUsageTotal(item.session.usage)}  ${format(new Date(item.session.createdAt), "MMM d hh:mm a")}`}
                            </text>
                        </>
                    )
                }
                getKey={(item) => (item.kind === "portal" ? "__portal__" : item.session.id)}
                placeholder="Search sessions"
                emptyText="No matching sessions"
            />
        </box>
    );
};

/**
 * "CleoCode credits" vs "Billed by your providers" (BYOK Phase 5.3), with a
 * line per provider. Hidden when the session used no BYOK model.
 */
function BillingSplit({ usage }: { usage: UsageTotals }) {
    const catalog = useCatalogIndex();
    const billing = usage.billing;
    if (!billing || billing.byok.totalTokens === 0) return null;
    return (
        <box flexDirection="column" paddingLeft={2}>
            <box flexDirection="row" gap={1}>
                <text attributes={TextAttributes.DIM}>CleoCode credits:</text>
                <text>{formatUsageTotal(billing.credits)}</text>
            </box>
            <box flexDirection="row" gap={1}>
                <text attributes={TextAttributes.DIM}>Billed by your providers:</text>
                <text>{formatUsageTotal(billing.byok)}</text>
            </box>
            {billing.byok.byProvider.map((provider) => (
                <box key={provider.provider} flexDirection="row" gap={1} paddingLeft={2}>
                    <text attributes={TextAttributes.DIM}>{`${providerLabel(provider.provider, catalog)}:`}</text>
                    <text attributes={TextAttributes.DIM}>{formatUsageTotal(provider)}</text>
                </box>
            ))}
        </box>
    );
}
