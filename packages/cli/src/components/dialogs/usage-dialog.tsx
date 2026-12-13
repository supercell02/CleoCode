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

    const historyTotal = useMemo<UsageTotals>(() => {
        let totalTokens = 0;
        let costUsd = 0;
        for (const s of sessions) {
            totalTokens += s.usage.totalTokens;
            costUsd += s.usage.costUsd;
        }
        return { totalTokens, costUsd: Math.round(costUsd * 10000) / 10000 };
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
                ) : (
                    <text attributes={TextAttributes.DIM}>No active session.</text>
                )}
                <box flexDirection="row" gap={1}>
                    <text>{`Last ${sessions.length} sessions:`}</text>
                    <text>{loading ? "loading..." : formatUsageTotal(historyTotal)}</text>
                </box>
                <text attributes={TextAttributes.DIM}>
                    {`Estimates from list prices; warns above ${formatUsd(SESSION_COST_WARNING_USD)} per session.`}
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
