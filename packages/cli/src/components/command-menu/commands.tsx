import { 
    AgentsDialogContent,
    KeysDialogContent,
    ModelsDialogContent,
    SessionDialogContent, 
    ThemeDialogContent,
    UsageDialogContent,
    SkillsDialogContent,
    McpDialogContent } 
    from "../dialogs";
import type { Command } from "./types"
import { openUpgradeCheckout } from "../../lib/upgrade";
import { performLogin } from "../../lib/oauth";
import { clearAuth } from "../../lib/auth";
export const COMMANDS: Command[]=[
    {
       name:"agents",
        description:"Switch mode: Build, Plan, Ask, Review, Debug, YOLO",
        value:"/agents" ,
        action: (ctx) => {
            ctx.dialog.open({
                title: "Select mode",
                width: 80,
                children: <AgentsDialogContent currentMode={ctx.mode} onSelectMode={ctx.setMode} />
            })
        }
    },
    {
        name:"models",
        description:"Select AI models for generation",
        value:"/models",
        action: (ctx) => {
            ctx.dialog.open({
                title: "Select Model",
                width: 100,
                children: <ModelsDialogContent mode={ctx.mode} currentModel={ctx.model} onSelectModel={ctx.setModel} />
            })
        }
    },
    {
        name:"skills",
        description:"Show your skills; pick one to mention it with @skill:",
        value:"/skills",
        action: (ctx) => {
            ctx.dialog.open({
                title: "Skills",
                width: 100,
                children: <SkillsDialogContent onUseSkill={(name) => ctx.insertText(`@skill:${name} `)} />
            })
        }
    },
    {
        name:"mcp",
        description:"Show MCP servers and their tools; trust project servers",
        value:"/mcp",
        action: (ctx) => {
            ctx.dialog.open({
                title: "MCP servers",
                width: 100,
                children: <McpDialogContent />
            })
        }
    },
    {
        name:"keys",
        description:"Use your own provider API keys (OpenAI, Anthropic, NVIDIA, ...)",
        value:"/keys",
        action: (ctx) => {
            ctx.dialog.open({
                title: "Provider keys",
                width: 80,
                children: <KeysDialogContent />
            })
        }
    },
    {
        name:"sessions",
        description:"Browse and manage your sessions",
        value:"/sessions",
        action: (ctx) => {
            ctx.dialog.open({
                title: "Sessions",
                children: <SessionDialogContent />
            })
        }
    },
    {
        name:"theme",
        description:"Change the application theme",
        value:"/theme",
        action: (ctx) => {
            ctx.dialog.open({
                title: "Select a Theme",
                children: <ThemeDialogContent />
            })
        },
    },
    {
        name:"login",
        description:"Sign in with your browser",
        value:"/login",
        action: async(ctx) => {
            ctx.toast.show({ message: "Opening browser to sign in..." });

            try{
                await performLogin();
                ctx.toast.show({ message: "Successfully signed in!" ,variant: "success"});
            } catch (error) {
                const message = error instanceof Error 
                ? error.message 
                : "Sign in failed or timed out";

                ctx.toast.show({ message, variant: "error" });
        }
    }
    },
    {
        name:"logout",
        description:"Sign out of your account",
        value:"/logout",
        action: (ctx) => {
            clearAuth();
            ctx.toast.show({ message: "Signed Out..." ,variant: "success"});
        }
    },
    {
        name:"upgrade",
        description:"Buy more credits",
        value:"/upgrade",
        action: async (ctx) => {
            ctx.toast.show({ message: "Opening credit checkout..." });
            try {
                await openUpgradeCheckout();
                ctx.toast.show({
                    variant: "success",
                    message: "Credit checkout opened in your browser.",
                })
            } catch (error) {
                const message = error instanceof Error ? error.message : "Failed to open credit checkout.";
                ctx.toast.show({ message, variant: "error" });
            }
        }
    },
    {
        name:"new",
        description:"Start a new conversation",
        value:"/new",
        action: (ctx) => {
            ctx.navigate("/");
        }
    },
    {
        name:"usage",
        description:"Show token usage and cost estimates",
        value:"/usage",
        action: (ctx) => {
            ctx.dialog.open({
                title: "Usage",
                children: <UsageDialogContent currentUsage={ctx.sessionUsage} />
            })
        }
    },
    {
        name:"exit",
        description:"Quit the application",
        value:"/exit",
        action: (ctx) =>{
            ctx.exit()
        }
    }
]