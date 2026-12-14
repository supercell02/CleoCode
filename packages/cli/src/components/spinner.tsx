import { type ModeType } from "@CleoCode/shared";
import { modeColor } from "../lib/mode-style";
import { useEffect, useState } from "react";
import { useTheme } from "../providers/theme";

type Props = {
    mode?: ModeType;
}

export function Spinner({ mode }: Props) {
    const { colors } = useTheme();
    const activeColor = modeColor(mode, colors);
    const frames = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];
    const [frame, setFrame] = useState(0);

    useEffect(() => {
        const id = setInterval(() => {
            setFrame((f) => (f + 1) % frames.length);
        }, 80);

        return () => clearInterval(id);
    }, [frames.length]);

    return <text fg={activeColor}>{frames[frame]}</text>;
}
