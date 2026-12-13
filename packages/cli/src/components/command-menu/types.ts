import type { DialogContextValue } from "../../providers/dialog";
import type { ToastContextValue } from "../../providers/toast";
import type { ModeType, SupportedChatModelId } from "@CleoCode/shared";
import type { UsageTotals } from "../../lib/usage-format";

export type CommandContext = {
    exit: () => void;
    toast: ToastContextValue;
    dialog: DialogContextValue;
    navigate: (path: string) => void;
    mode: ModeType;
    setMode: (mode: ModeType) => void;
    setModel: (model: SupportedChatModelId) => void;
    /** Running totals of the open session; null outside a session. */
    sessionUsage: UsageTotals | null;
};

export type Command = { 
    name: string;
    description: string;
    value: string;
    action?: (ctx: CommandContext) => void | Promise<void>;
}