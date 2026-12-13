/**
 * `/models` (BYOK Phase 4.1): CleoCode models plus every model of each
 * provider the user has a key for. Type to search. Tool-less models are
 * hidden in BUILD mode. "Custom model id…" takes any id (decision D4).
 */
import { useCallback, useMemo, useState } from "react";
import { TextAttributes } from "@opentui/core";
import { useKeyboard, usePaste } from "@opentui/react";
import type { ModeType, ProviderDefinition } from "@CleoCode/shared";

import { useDialog } from "../../providers/dialog";
import { DialogSearchList } from "../../providers/dialog/dialog-search-list";
import { useKeyboardLayer } from "../../providers/keyboard-layer";
import { useTheme } from "../../providers/theme";
import { useCatalogIndex } from "../../lib/catalog";
import { getKey, useKeyStoreVersion } from "../../lib/key-store";
import {
    buildModelList,
    checkCustomModelListed,
    matchesModelItem,
    savePreferredModel,
    validateCustomModelId,
    type ModelListItem,
} from "../../lib/model-selection";
import { KeysDialogContent } from "./keys-dialog";

type ModelsDialogContentProps = {
    mode: ModeType;
    currentModel: string;
    onSelectModel: (model: string) => void;
};

export const ModelsDialogContent = ({ mode, currentModel, onSelectModel }: ModelsDialogContentProps) => {
    const dialog = useDialog();
    const catalog = useCatalogIndex();
    const keysVersion = useKeyStoreVersion();
    const items = useMemo(() => buildModelList(mode, catalog), [mode, catalog, keysVersion]);
    const [customFor, setCustomFor] = useState<ProviderDefinition | null>(null);

    const choose = useCallback(
        (id: string) => {
            onSelectModel(id);
            savePreferredModel(id);
            dialog.close();
        },
        [onSelectModel, dialog],
    );

    const handleSelect = useCallback(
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

    return (
        <DialogSearchList
            items={items}
            onSelect={handleSelect}
            filterFn={matchesModelItem}
            renderItem={(item, isSelected) => <ModelRow item={item} selected={isSelected} current={item.id === currentModel} />}
            getKey={(item) => item.id}
            placeholder={mode === "BUILD" ? "Search models (tool-capable only in BUILD)" : "Search models"}
            emptyText="No matching models"
        />
    );
};

function ModelRow({ item, selected, current }: { item: ModelListItem; selected: boolean; current: boolean }) {
    const fg = selected ? "black" : "white";
    // "Your key · NVIDIA" → "NVIDIA", "CleoCode credits" → "CleoCode".
    const prefix = item.group ? `${item.group.replace(/^Your key · /, "").replace(/ credits$/, "")} › ` : "";
    return (
        <box flexDirection="row" justifyContent="space-between" width="100%" gap={2}>
            <text selectable={false} fg={fg} flexShrink={1} wrapMode="none">
                {current ? "• " : "  "}
                <span attributes={selected ? undefined : TextAttributes.DIM}>{prefix}</span>
                {item.label}
            </text>
            <text
                selectable={false}
                flexShrink={0}
                fg={selected ? "black" : undefined}
                attributes={selected ? undefined : TextAttributes.DIM}
            >
                {item.badges.join(" · ")}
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
