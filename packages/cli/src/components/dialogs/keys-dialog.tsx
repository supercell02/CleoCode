/**
 * `/keys`: set up bring-your-own-key providers (BYOK Phase 3.3).
 *
 * list (type to search, featured first) → provider actions → masked entry of
 * each credential field → key check straight to the provider → save to the
 * OS keychain. Esc closes the dialog at any step.
 */
import { useCallback, useMemo, useState } from "react";
import { TextAttributes } from "@opentui/core";
import { useKeyboard, usePaste } from "@opentui/react";
import open from "open";
import type { CredentialField, ProviderDefinition } from "@CleoCode/shared";

import { useDialog } from "../../providers/dialog";
import { DialogSearchList } from "../../providers/dialog/dialog-search-list";
import { useKeyboardLayer } from "../../providers/keyboard-layer";
import { useTheme } from "../../providers/theme";
import { useToast } from "../../providers/toast";
import { useCatalogIndex } from "../../lib/catalog";
import { checkProviderKey } from "../../lib/key-check";
import { describeKeyStatus, listKeyProviders, matchesProvider } from "../../lib/key-providers";
import {
    KeychainUnavailableError,
    deleteKey,
    detectEnvKey,
    getKey,
    getKeyEntry,
    setKey,
    setKeyStatus,
    adoptEnvKey,
    useKeyStoreVersion,
    type CredentialExtras,
} from "../../lib/key-store";

type View =
    | { kind: "list" }
    | { kind: "provider"; provider: ProviderDefinition; message?: { text: string; error?: boolean } }
    | { kind: "enter"; provider: ProviderDefinition; fieldIndex: number; values: Record<string, string>; error?: string }
    | { kind: "busy"; provider: ProviderDefinition; text: string };

export const KeysDialogContent = () => {
    const catalog = useCatalogIndex();
    useKeyStoreVersion(); // re-render on key changes
    const providers = useMemo(() => listKeyProviders(catalog), [catalog]);
    const [view, setView] = useState<View>({ kind: "list" });

    switch (view.kind) {
        case "list":
            return <ProviderList providers={providers} onSelect={(provider) => setView({ kind: "provider", provider })} />;
        case "provider":
            return <ProviderPanel view={view} setView={setView} />;
        case "enter":
            return <FieldEntry view={view} setView={setView} />;
        case "busy":
            return <text attributes={TextAttributes.DIM}>{view.text}</text>;
    }
};

function ProviderList({
    providers,
    onSelect,
}: {
    providers: ProviderDefinition[];
    onSelect: (provider: ProviderDefinition) => void;
}) {
    return (
        <DialogSearchList
            items={providers}
            onSelect={onSelect}
            filterFn={matchesProvider}
            renderItem={(provider, isSelected) => {
                const status = describeKeyStatus(provider.id);
                return (
                    <box flexDirection="row" justifyContent="space-between" width="100%">
                        <text selectable={false} fg={isSelected ? "black" : "white"}>
                            {provider.curated ? "★ " : "  "}
                            {provider.label}
                        </text>
                        <text
                            selectable={false}
                            fg={isSelected ? "black" : undefined}
                            attributes={status === "not set" ? TextAttributes.DIM : undefined}
                        >
                            {status}
                        </text>
                    </box>
                );
            }}
            getKey={(provider) => provider.id}
            placeholder={`Search ${providers.length} providers`}
            emptyText="No matching providers"
        />
    );
}

type Action = { id: string; label: string; run: () => void | Promise<void> };

function ProviderPanel({
    view,
    setView,
}: {
    view: Extract<View, { kind: "provider" }>;
    setView: (view: View) => void;
}) {
    const { provider } = view;
    const toast = useToast();
    const { colors } = useTheme();
    const entry = getKeyEntry(provider.id);
    const envVar = entry ? undefined : detectEnvKey(provider.envVars);

    const startEntry = useCallback(
        () => setView({ kind: "enter", provider, fieldIndex: 0, values: {} }),
        [provider, setView],
    );

    const runCheck = useCallback(async () => {
        const key = await getKey(provider.id);
        if (!key) {
            setView({ kind: "provider", provider, message: { text: "No key to test.", error: true } });
            return;
        }
        setView({ kind: "busy", provider, text: `Checking the key with ${provider.label}…` });
        const result = await checkProviderKey(provider, key, fetch, getKeyEntry(provider.id)?.extras);
        if (result.status !== "unreachable") setKeyStatus(provider.id, result.status);
        setView({
            kind: "provider",
            provider,
            message: { text: result.message, error: result.status === "invalid" || result.status === "unreachable" },
        });
    }, [provider, setView]);

    const actions: Action[] = [];
    if (envVar) {
        actions.push({
            id: "env",
            label: `Use ${envVar} from your environment`,
            run: () => {
                try {
                    adoptEnvKey(provider.id, envVar);
                    toast.show({ message: `${provider.label} will use ${envVar}.`, variant: "success" });
                    void runCheck();
                } catch (error) {
                    setView({
                        kind: "provider",
                        provider,
                        message: { text: error instanceof Error ? error.message : String(error), error: true },
                    });
                }
            },
        });
    }
    actions.push({ id: "enter", label: entry ? "Replace key" : "Enter key", run: startEntry });
    if (entry) {
        actions.push({ id: "test", label: "Test key", run: runCheck });
        actions.push({
            id: "delete",
            label: entry.source === "env" ? `Stop using ${entry.envVar}` : "Delete key",
            run: async () => {
                await deleteKey(provider.id);
                toast.show({ message: `${provider.label} key removed.`, variant: "success" });
                setView({ kind: "provider", provider });
            },
        });
    }
    actions.push({ id: "page", label: "Open the key page in your browser", run: () => void open(provider.keyPageUrl) });
    actions.push({ id: "back", label: "Back to providers", run: () => setView({ kind: "list" }) });

    return (
        <box flexDirection="column" gap={1}>
            <box flexDirection="column">
                <text>
                    {provider.label} <span fg={colors.info}>{describeKeyStatus(provider.id)}</span>
                </text>
                <text attributes={TextAttributes.DIM}>{provider.keyPageUrl}</text>
                {provider.keyPrefixHint ? (
                    <text attributes={TextAttributes.DIM}>Keys usually start with {provider.keyPrefixHint}</text>
                ) : null}
            </box>
            {view.message ? (
                <text fg={view.message.error ? colors.error : colors.success}>{view.message.text}</text>
            ) : null}
            <ActionList actions={actions} />
            <text attributes={TextAttributes.DIM}>Keys stay on this computer, in the system keychain.</text>
        </box>
    );
}

function ActionList({ actions }: { actions: Action[] }) {
    const [selected, setSelected] = useState(0);
    const { isTopLayer } = useKeyboardLayer();
    const { colors } = useTheme();

    useKeyboard((key) => {
        if (!isTopLayer("dialog")) return;
        if (key.name === "up") setSelected((i) => Math.max(0, i - 1));
        else if (key.name === "down") setSelected((i) => Math.min(actions.length - 1, i + 1));
        else if (key.name === "return" || key.name === "enter") void actions[selected]?.run();
    });

    return (
        <box flexDirection="column">
            {actions.map((action, i) => (
                <box
                    key={action.id}
                    height={1}
                    backgroundColor={i === selected ? colors.selection : undefined}
                    onMouseMove={() => setSelected(i)}
                    onMouseDown={() => void action.run()}
                >
                    <text selectable={false} fg={i === selected ? "black" : "white"}>
                        {action.label}
                    </text>
                </box>
            ))}
        </box>
    );
}

function FieldEntry({
    view,
    setView,
}: {
    view: Extract<View, { kind: "enter" }>;
    setView: (view: View) => void;
}) {
    const { provider, fieldIndex, values } = view;
    const toast = useToast();
    const field = provider.credentialFields[fieldIndex]!;

    const save = useCallback(
        async (all: Record<string, string>) => {
            const apiKey = all.apiKey ?? "";
            const extras: CredentialExtras = {};
            for (const name of ["region", "resourceName", "project", "location"] as const) {
                if (all[name]) extras[name] = all[name];
            }

            setView({ kind: "busy", provider, text: `Checking the key with ${provider.label}…` });
            const result = await checkProviderKey(provider, apiKey, fetch, extras);
            if (result.status === "invalid") {
                setView({ kind: "enter", provider, fieldIndex: 0, values: {}, error: result.message });
                return;
            }

            try {
                await setKey(provider.id, apiKey, extras);
                if (result.status !== "unreachable") setKeyStatus(provider.id, result.status);
                toast.show({ message: `${provider.label} key saved.`, variant: "success" });
                setView({ kind: "provider", provider, message: { text: result.message, error: result.status === "unreachable" } });
            } catch (error) {
                const text =
                    error instanceof KeychainUnavailableError
                        ? error.message
                        : `Could not save the key: ${error instanceof Error ? error.message : String(error)}`;
                setView({ kind: "provider", provider, message: { text, error: true } });
            }
        },
        [provider, setView, toast],
    );

    const submit = useCallback(
        (value: string) => {
            const trimmed = value.trim();
            if (!field.pattern.test(trimmed)) {
                setView({ ...view, error: `That doesn't look like a valid ${field.label.toLowerCase()}.` });
                return;
            }
            const next = { ...values, [field.name]: trimmed };
            if (fieldIndex + 1 < provider.credentialFields.length) {
                setView({ kind: "enter", provider, fieldIndex: fieldIndex + 1, values: next });
            } else {
                void save(next);
            }
        },
        [field, fieldIndex, provider, save, setView, values, view],
    );

    return (
        <box flexDirection="column" gap={1}>
            <text>
                {provider.label}: {field.label}
                {provider.credentialFields.length > 1 ? ` (${fieldIndex + 1}/${provider.credentialFields.length})` : ""}
            </text>
            <MaskedInput key={`${provider.id}:${field.name}`} field={field} onSubmit={submit} />
            {view.error ? <ErrorText text={view.error} /> : null}
            <text attributes={TextAttributes.DIM}>
                {field.secret ? "Paste the key and press Enter. It is hidden as you type." : "Type the value and press Enter."}
            </text>
        </box>
    );
}

function ErrorText({ text }: { text: string }) {
    const { colors } = useTheme();
    return <text fg={colors.error}>{text}</text>;
}

/**
 * Text entry that never renders a secret: OpenTUI's <input> has no password
 * mode, so keystrokes and pastes are collected here and shown as dots.
 */
function MaskedInput({ field, onSubmit }: { field: CredentialField; onSubmit: (value: string) => void }) {
    const [value, setValue] = useState("");
    const { isTopLayer } = useKeyboardLayer();

    useKeyboard((key) => {
        if (!isTopLayer("dialog")) return;
        if (key.name === "return" || key.name === "enter") {
            onSubmit(value);
        } else if (key.name === "backspace") {
            setValue((v) => v.slice(0, -1));
        } else if (key.ctrl && key.name === "u") {
            setValue("");
        } else if (!key.ctrl && !key.meta && key.sequence && key.sequence.length === 1 && key.sequence >= " ") {
            setValue((v) => (v.length < 512 ? v + key.sequence : v));
        }
    });

    usePaste((event) => {
        if (!isTopLayer("dialog")) return;
        const text = new TextDecoder().decode(event.bytes).replace(/[\r\n]+/g, "").trim();
        setValue((v) => (v + text).slice(0, 512));
    });

    const shown = field.secret ? "•".repeat(Math.min(value.length, 40)) + (value.length > 40 ? ` (${value.length})` : "") : value;
    return (
        <box flexDirection="row" height={1}>
            <text selectable={false}>
                {"> "}
                {shown}
                {"▏"}
            </text>
        </box>
    );
}
