import { useTheme } from "../providers/theme";
import { usePromptConfig } from "../providers/prompt-config";
import { modeColor } from "../lib/mode-style";
export function Header() { 
    const { mode } = usePromptConfig();
    const { colors } = useTheme();
    return (
        
        <box alignItems="center" justifyContent="center">
            <box justifyContent="center" alignItems="flex-end" flexDirection="row" gap={0.5}>
                <ascii-font text="Cleo" font="tiny" color={modeColor(mode, colors)}/>
                <ascii-font text="Code" font="tiny"/>
            </box>
        </box>
    )   
}