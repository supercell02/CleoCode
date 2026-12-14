import { useCallback } from "react";
import { useDialog } from "../../providers/dialog";
import { DialogSearchList } from "../../providers/dialog/dialog-search-list";
import { useTheme } from "../../providers/theme";
import { MODE_LIST, type ModeDefinition, type ModeType } from "@CleoCode/shared";
import { modeColor } from "../../lib/mode-style";

type AgentsDialogContentProps = {
    currentMode: ModeType;
    onSelectMode: (mode: ModeType) => void;
}

export const AgentsDialogContent = ({
    currentMode,
    onSelectMode
}: AgentsDialogContentProps) => {
    const dialog = useDialog();
    const { colors } = useTheme();

    const handleSelect = useCallback(
        (next: ModeDefinition) => {
            onSelectMode(next.id);
            dialog.close();
        },
        [onSelectMode, dialog]
    );

    return (
        <DialogSearchList
            items={MODE_LIST}
            onSelect={handleSelect}
            filterFn={(item, query) => {
                const q = query.toLowerCase();
                return item.label.toLowerCase().includes(q) || item.description.toLowerCase().includes(q);
            }}
            renderItem={(item, isSelected) => (
                <box flexDirection="row" gap={1}>
                    <text selectable={false} fg={isSelected ? "black" : modeColor(item.id, colors)}>
                        {item.id === currentMode ? "•" : " "}
                        {item.label.padEnd(7)}
                    </text>
                    <text selectable={false} fg={isSelected ? "black" : "gray"}>
                        {item.description}
                    </text>
                </box>
            )}
            getKey={(item) => item.id}
            placeholder="Search modes"
            emptyText="No matching modes"
        />
    );
};
