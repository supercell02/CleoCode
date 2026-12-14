import { getModeDefinition, type ModeType } from "@CleoCode/shared";
import type { ThemeColors } from "../providers/theme/theme";

/** Amber for Debug: no theme has a warning colour, and it reads on every dark theme. */
const DEBUG_COLOR = "#F5A623";

/** Accent for a mode (header, input border, status bar, messages, spinner). */
export function modeColor(mode: ModeType | undefined, colors: ThemeColors): string {
    switch (mode) {
        case "PLAN":
            return colors.planMode;
        case "ASK":
            return colors.selection;
        case "REVIEW":
            return colors.success;
        case "DEBUG":
            return DEBUG_COLOR;
        case "YOLO":
            return colors.error;
        default:
            return colors.primary;
    }
}

export function modeLabel(mode: ModeType | undefined): string {
    return getModeDefinition(mode ?? "BUILD").label;
}
