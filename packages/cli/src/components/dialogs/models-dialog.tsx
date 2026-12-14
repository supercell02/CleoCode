/**
 * `/models`: two levels. First the companies (OpenAI, Anthropic, and each
 * provider you have a key for), then "Add a provider key…"; pick one to see
 * its models. Where a company has both CleoCode-billed models and your own
 * key, each row says which bills it. Typing on the provider level also finds models from every
 * provider. Tool-less models are hidden in BUILD mode. "Custom model id…"
 * takes any id (decision D4).
 */
import { useCallback, useMemo, useState } from "react";
import { TextAttributes } from "@opentui/core";
import { useKeyboard, usePaste } from "@opentui/react";
import { getModeDefinition, type ModeType, type ProviderDefinition } from "@CleoCode/shared";

import { useDialog } from "../../providers/dialog";
import { DialogSearchList } from "../../providers/dialog/dialog-search-list";
import { useKeyboardLayer } from "../../providers/keyboard-layer";
import { useTheme } from "../../providers/theme";
import { useToast } from "../../providers/toast";
import { useCatalogIndex } from "../../lib/catalog";
import { getKey, useKeyStoreVersion } from "../../lib/key-store";
import {
    buildModelList,
    billingTag,
    buildProviderList,
    checkCustomModelListed,
    lacksTools,
    matchesModelItem,
    matchesProviderItem,
    modelsForProvider,
    providerKeyOf,
    providerKeyOfModelId,
    savePreferredModel,
    validateCustomModelId,
    type ModelListItem,
    type ProviderListItem,
} from "../../lib/model-selection";
import { KeysDialogContent } from "./keys-dialog";

type ModelsDialogContentProps = {
    mode: ModeType;
    currentModel: string;
    onSelectModel: (model: string) => void;
};

/** Provider level: providers, plus (only while searching) models from all of them. */
type ProviderLevelItem = ProviderListItem | { kind: "model"; id: string; item: ModelListItem; providerLabel: string };
/** Model level: a way back, then the provider's models. */
type ModelLevelItem = { kind: "back"; id: string } | { kind: "model"; id: string; item: ModelListItem };

export const ModelsDialogContent = ({ mode, currentModel, onSelectModel }: ModelsDialogContentProps) => {
    const dialog = useDialog();
    const toast = useToast();
    const catalog = useCatalogIndex();
    const keysVersion = useKeyStoreVersion();
    const models = useMemo(() => buildModelList(mode, catalog), [mode, catalog, keysVersion]);
    const providers = useMemo(() => buildProviderList(models, catalog), [models, catalog]);
    const [openProvider, setOpenProvider] = useState<string | null>(null);
    const [customFor, setCustomFor] = useState<ProviderDefinition | null>(null);
    const currentProvider = providerKeyOfModelId(currentModel);
    // Companies with both CleoCode-billed models and the user's own key.
    const mixed = useMemo(
        () => new Set(providers.filter((p) => p.kind === "provider" && p.creditsCount > 0 && p.hasKey).map((p) => p.id)),
        [providers],
    );
    const tagFor = (item: ModelListItem) => (mixed.has(providerKeyOf(item) ?? "") ? billingTag(item) : null);

    const choose = useCallback(
        (id: string) => {
            onSelectModel(id);
            savePreferredModel(id);
            dialog.close();
            // Chat-only models get no tools: say so once, here, not in the input bar.
            if (lacksTools(id, catalog)) {
                const name = models.find((item) => item.id === id)?.label ?? id;
                toast.show({
                    variant: "info",
                    duration: 6000,
                    message: `${name} can't read or edit files (chat only). Pick a model with tools to work on your project.`,
                });
            }
        },
        [onSelectModel, dialog, catalog, models, toast],
    );

    const selectModel = useCallback(
        (item: ModelListItem) => {
            switch (item.kind) {
                case "platform":
                case "byok":
                    choose(item.id);
                    return;
                case "custom":
                    setCustomFor(item.provider);
                    return;
                case "add-key":
                    dialog.open({ title: "Provider keys", width: 80, children: <KeysDialogContent /> });
                    return;
            }
        },
        [choose, dialog],
    );

    if (customFor) {
        return <CustomModelEntry provider={customFor} onDone={choose} />;
    }

    if (openProvider) {
        const provider = providers.find((entry) => entry.id === openProvider);
        const providerModels = modelsForProvider(models, openProvider);
        const items: ModelLevelItem[] = [
            { kind: "back", id: "__back__" },
            ...providerModels.map((item) => ({ kind: "model" as const, id: item.id, item })),
        ];
        const currentIndex = items.findIndex((entry) => entry.id === currentModel);
        return (
            <box flexDirection="column" gap={1}>
                <text attributes={TextAttributes.DIM}>
                    {provider?.kind === "provider" ? `${provider.label} · ${provider.detail}` : openProvider}
                </text>
                <DialogSearchList<ModelLevelItem>
                    key={`models:${openProvider}`}
                    items={items}
                    initialSelectedIndex={currentIndex > 0 ? currentIndex : 1}
                    onSelect={(entry) => (entry.kind === "back" ? setOpenProvider(null) : selectModel(entry.item))}
                    filterFn={(entry, query) => entry.kind === "back" || matchesModelItem(entry.item, query)}
                    renderItem={(entry, isSelected) =>
                        entry.kind === "back" ? (
                            <text selectable={false} fg={isSelected ? "black" : undefined} attributes={isSelected ? undefined : TextAttributes.DIM}>
                                ‹ All providers
                            </text>
                        ) : (
                            <ModelRow item={entry.item} selected={isSelected} current={entry.id === currentModel} tag={tagFor(entry.item)} />
                        )
                    }
                    getKey={(entry) => entry.id}
                    placeholder={getModeDefinition(mode).toolset === "full" ? `Search models (tool-capable only in ${getModeDefinition(mode).label})` : "Search models"}
                    emptyText="No matching models"
                />
            </box>
        );
    }

    const labels = new Map(providers.map((entry) => [entry.id, entry.label]));
    const items: ProviderLevelItem[] = [
        ...providers,
        ...models
            .filter((item) => item.kind === "platform" || item.kind === "byok")
            .map((item) => ({
                kind: "model" as const,
                id: `model:${item.id}`,
                item,
                providerLabel: labels.get(providerKeyOf(item) ?? "") ?? "",
            })),
    ];
    const currentIndex = items.findIndex((entry) => entry.kind === "provider" && entry.id === currentProvider);

    return (
        <DialogSearchList<ProviderLevelItem>
            key="providers"
            items={items}
            initialSelectedIndex={Math.max(0, currentIndex)}
            searchOnly={(entry) => entry.kind === "model"}
            onSelect={(entry) => {
                if (entry.kind === "provider") setOpenProvider(entry.id);
                else if (entry.kind === "model") selectModel(entry.item);
                else dialog.open({ title: "Provider keys", width: 80, children: <KeysDialogContent /> });
            }}
            filterFn={(entry, query) =>
                entry.kind === "model" ? matchesModelItem(entry.item, query) : matchesProviderItem(entry as ProviderListItem, query)
            }
            renderItem={(entry, isSelected) =>
                entry.kind === "model" ? (
                    <ModelRow
                        item={entry.item}
                        selected={isSelected}
                        current={entry.item.id === currentModel}
                        prefix={`${entry.providerLabel} › `}
                        tag={tagFor(entry.item)}
                    />
                ) : (
                    <ProviderRow entry={entry} selected={isSelected} current={entry.id === currentProvider} />
                )
            }
            getKey={(entry) => entry.id}
            placeholder="Search providers or models"
            emptyText="No matching providers or models"
        />
    );
};

function ProviderRow({ entry, selected, current }: { entry: ProviderListItem; selected: boolean; current: boolean }) {
    const fg = selected ? "black" : entry.kind === "add-key" ? undefined : "white";
    return (
        <box flexDirection="row" justifyContent="space-between" width="100%" gap={2}>
            <text selectable={false} fg={fg} flexShrink={1} wrapMode="none">
                {current ? "• " : "  "}
                {entry.label}
                {entry.kind === "provider" ? " ›" : ""}
            </text>
            {entry.kind === "provider" ? (
                <text
                    selectable={false}
                    flexShrink={0}
                    fg={selected ? "black" : undefined}
                    attributes={selected ? undefined : TextAttributes.DIM}
                >
                    {entry.detail}
                </text>
            ) : null}
        </box>
    );
}

function ModelRow({
    item,
    selected,
    current,
    prefix = "",
    tag = null,
}: {
    item: ModelListItem;
    selected: boolean;
    current: boolean;
    prefix?: string;
    /** "credits" / "your key", only where a company has both. */
    tag?: string | null;
}) {
    const fg = selected ? "black" : "white";
    return (
        <box flexDirection="row" justifyContent="space-between" width="100%" gap={2}>
            <text selectable={false} fg={fg} flexShrink={1} wrapMode="none">
                {current ? "• " : "  "}
                {prefix ? <span attributes={selected ? undefined : TextAttributes.DIM}>{prefix}</span> : null}
                {item.label}
            </text>
            <text
                selectable={false}
                flexShrink={0}
                fg={selected ? "black" : undefined}
                attributes={selected ? undefined : TextAttributes.DIM}
            >
                {(tag ? [tag, ...item.badges] : item.badges).join(" · ")}
            </text>
        </box>
    );
}

function CustomModelEntry({ provider, onDone }: { provider: ProviderDefinition; onDone: (id: string) => void }) {
    const [value, setValue] = useState("");
    const [error, setError] = useState<string | null>(null);
    const [checking, setChecking] = useState(false);
    const { isTopLayer } = useKeyboardLayer();
    const { colors } = useTheme();

    const submit = useCallback(async () => {
        const modelId = value.trim();
        const invalid = validateCustomModelId(provider.id, modelId);
        if (invalid) {
            setError(invalid);
            return;
        }
        setChecking(true);
        const key = await getKey(provider.id);
        const notListed = key ? await checkCustomModelListed(provider, key, modelId) : null;
        setChecking(false);
        if (notListed) {
            setError(notListed);
            return;
        }
        onDone(`${provider.id}:${modelId}`);
    }, [onDone, provider, value]);

    useKeyboard((key) => {
        if (!isTopLayer("dialog") || checking) return;
        if (key.name === "return" || key.name === "enter") void submit();
        else if (key.name === "backspace") setValue((v) => v.slice(0, -1));
        else if (key.ctrl && key.name === "u") setValue("");
        else if (!key.ctrl && !key.meta && key.sequence?.length === 1 && key.sequence >= " ") {
            setValue((v) => (v.length < 200 ? v + key.sequence : v));
            setError(null);
        }
    });

    usePaste((event) => {
        if (!isTopLayer("dialog")) return;
        setValue((v) => (v + new TextDecoder().decode(event.bytes).replace(/\s+/g, "")).slice(0, 200));
    });

    return (
        <box flexDirection="column" gap={1}>
            <text>{provider.label}: custom model id</text>
            <text selectable={false}>
                {"> "}
                {value}
                {"▏"}
            </text>
            {error ? <text fg={colors.error}>{error}</text> : null}
            <text attributes={TextAttributes.DIM}>
                {checking
                    ? `Checking with ${provider.label}…`
                    : "Use the provider's exact id. Custom models are used without tools and without a price."}
            </text>
        </box>
    );
}
