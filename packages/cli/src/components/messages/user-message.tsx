import { type ModeType } from "@CleoCode/shared";
import { modeColor } from "../../lib/mode-style";
import { useTheme } from "../../providers/theme";
import { EmptyBorder } from "../border";
import { TextAttributes } from "@opentui/core";
type Props ={
    message: string;
    mode: ModeType;
    /** Paths attached with `@path` mentions (contents are not shown). */
    attachments?: string[];
};

export function UserMessage({ message, mode, attachments = [] }: Props) {
    const { colors } = useTheme();

    return (
        <box
            width="100%"
            alignItems="center">
                <box border={["left"]}
                    borderColor={modeColor(mode, colors)}
                    width="100%"
                    customBorderChars={{
                        ...EmptyBorder,
                        vertical:"┃",
                        bottomLeft: "┗",
                    }}
                    >
                    <box
                        justifyContent="center"
                        paddingX={2}
                        paddingY={1}
                        backgroundColor={colors.surface}
                        width="100%"
                    >
                        <text>{message}</text>
                        {attachments.map((path) => (
                            <text key={path} fg={colors.info} attributes={TextAttributes.DIM}>
                                {"↳ attached "}{path}
                            </text>
                        ))}
                    </box>
                </box>
        </box>
    )
};