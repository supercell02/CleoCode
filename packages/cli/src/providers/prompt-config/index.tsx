import { createContext, useContext, useState, useCallback, } from "react";
import type { ReactNode } from "react";
import { 
    Mode,
    type ModeType
} from "@CleoCode/shared";
import { getCatalogIndex } from "../../lib/catalog";
import { loadPreferredModel } from "../../lib/model-selection";

type PromptConfigContextValue ={
    mode: ModeType;
    toggleMode: () => void;
    setMode: (mode: ModeType) => void;
    /** Platform id (e.g. `gpt-5.4`) or BYOK id `provider:modelId`. */
    model: string;
    setModel: (model: string) => void;
}

const PromptConfigContext = createContext<PromptConfigContextValue | undefined>(undefined);

export function usePromptConfig() : PromptConfigContextValue {
    const value = useContext(PromptConfigContext);
    if (!value) {
        throw new Error("usePromptConfig must be used within a PromptConfigProvider");
    }
    return value;
};

type PromptConfigProviderProps = {
    children: ReactNode;
};

export function PromptConfigProvider({ children }: PromptConfigProviderProps) {
    const [mode, setMode] = useState<ModeType>(Mode.BUILD);
    // Last choice from ~/.cleocode/config.json, or the default if its key is gone.
    const [model, setModel] = useState<string>(() => loadPreferredModel(getCatalogIndex()));

    // Tab switches between Build and Plan only; other modes are picked in
    // /agents. From any other mode, Tab returns to Build.
    const toggleMode = useCallback(() => {
        setMode((m) => (m === Mode.BUILD ? Mode.PLAN : Mode.BUILD));
    }, []);

    return (
        <PromptConfigContext.Provider
         value={{ 
            mode, 
            toggleMode, 
            setMode, 
            model,
            setModel }}>
            {children}
        </PromptConfigContext.Provider>
    )
};