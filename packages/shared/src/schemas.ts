import {z} from "zod";
import { tool } from "ai";

export const Mode ={
    BUILD: "BUILD",
    PLAN: "PLAN",
    ASK: "ASK",
    REVIEW: "REVIEW",
    DEBUG: "DEBUG",
    YOLO: "YOLO",
} as const;

export const modeSchema = z.enum([
    Mode.BUILD,
    Mode.PLAN,
    Mode.ASK,
    Mode.REVIEW,
    Mode.DEBUG,
    Mode.YOLO,
]);

export type ModeType = (typeof Mode)[keyof typeof Mode];

/**
 * Which tools a mode gets:
 * - `read-only`: read, list, glob, grep.
 * - `review`: read-only plus `git` (status/diff/log/show/blame only).
 * - `full`: read-only plus writeFile, editFile and bash.
 */
export type ModeToolset = "read-only" | "review" | "full";

export type ModeDefinition = {
    id: ModeType;
    label: string;
    description: string;
    toolset: ModeToolset;
    /** Ask the user before each writeFile, editFile or bash call. */
    requiresApproval: boolean;
};

/** Order is the order shown in /agents. */
export const MODES: Record<ModeType, ModeDefinition> = {
    BUILD: {
        id: Mode.BUILD,
        label: "Build",
        description: "Implement changes; asks before writes and commands",
        toolset: "full",
        requiresApproval: true,
    },
    PLAN: {
        id: Mode.PLAN,
        label: "Plan",
        description: "Analyse and propose a plan; read-only",
        toolset: "read-only",
        requiresApproval: false,
    },
    ASK: {
        id: Mode.ASK,
        label: "Ask",
        description: "Answer questions about the code; read-only",
        toolset: "read-only",
        requiresApproval: false,
    },
    REVIEW: {
        id: Mode.REVIEW,
        label: "Review",
        description: "Review code or the git diff for bugs; read-only",
        toolset: "review",
        requiresApproval: false,
    },
    DEBUG: {
        id: Mode.DEBUG,
        label: "Debug",
        description: "Find the root cause, then make a minimal fix; asks first",
        toolset: "full",
        requiresApproval: true,
    },
    YOLO: {
        id: Mode.YOLO,
        label: "YOLO",
        description: "Build without asking before writes and commands",
        toolset: "full",
        requiresApproval: false,
    },
};

export const MODE_LIST: ModeDefinition[] = Object.values(MODES);

export function getModeDefinition(mode: ModeType): ModeDefinition {
    return MODES[mode] ?? MODES.BUILD;
}

/** git subcommands the Review mode may run. All of them only read. */
export const READ_ONLY_GIT_SUBCOMMANDS = ["status", "diff", "log", "show", "blame"] as const;

/**
 * Skills: folders with a SKILL.md (frontmatter `name`, `description`, then
 * instructions) on the user's machine. The CLI sends only name + description
 * with each request; the model loads a skill's instructions with the `skill`
 * tool (same shape as opencode's).
 */
export const SKILL_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const MAX_SKILLS_PER_REQUEST = 100;
export const MAX_SKILL_DESCRIPTION = 1024;

export const skillSummarySchema = z.object({
    name: z.string().regex(SKILL_NAME_PATTERN),
    description: z.string().max(MAX_SKILL_DESCRIPTION),
});

export type SkillSummary = z.infer<typeof skillSummarySchema>;

export const skillSummariesSchema = z.array(skillSummarySchema).max(MAX_SKILLS_PER_REQUEST);

export const toolInputSchemas = {
    readFile: z.object({
        path: z.string().describe("Relative path to the file to read"),
    }),
    listDirectory: z.object({
        path: z.string().describe("Relative directory path to list"),
    }),
    glob: z.object({
        pattern: z.string().describe("Glob pattern to match files"),
        path: z.string().describe("ODirectory to search from"),
    }),
    grep: z.object({
        pattern: z.string().describe("Regex pattern to search for"),
        path: z.string().describe("Directory to search from"),
        include: z.string().optional().describe("Optional glob for files to include"),
    }), 
    writeFile: z.object({
        path: z.string().describe("Relative path to write"),
        content: z.string().describe("Content to write to the file"),
    }),
    editFile: z.object({
        path: z.string().describe("Relative path to the file to edit"),
        oldString: z.string().describe("Exact text to replace; must be unique"),
        newString: z.string().describe("Replacement text"),
    }),
    skill: z.object({
        name: z.string().describe("The name of an available skill, or a skill the user referenced"),
    }),
    git: z.object({
        subcommand: z.enum(READ_ONLY_GIT_SUBCOMMANDS).describe("Read-only git subcommand"),
        args: z.array(z.string()).default([]).describe('Arguments, e.g. ["--stat", "HEAD~1"]'),
    }),
    bash: z.object({
        command: z.string().describe("Shell command to run"),
        description: z.string().optional().describe("Short description of the command"),
        timeout: z.number().optional().describe("Timeout in milliseconds"),
    }),
} as const;

export const readOnlyToolContracts ={
    readFile: tool({
        description: "Read a file from the current directory",
        inputSchema: toolInputSchemas.readFile,
    }),
    listDirectory: tool({
        description: "List entries in a directory under the current directory",
        inputSchema: toolInputSchemas.listDirectory,
    }),
    glob: tool({
        description: "Find files matching a glob pattern under the current directory",
        inputSchema: toolInputSchemas.glob,
    }),
    grep: tool({
        description: "Search file contents for a regular expression under the current project directory",
        inputSchema: toolInputSchemas.grep,
    })
};

/** Loads a skill; offered in every mode, only when the user has skills. */
export const skillToolContracts = {
    skill: tool({
        description:
            "Load a specialized skill's instructions and resources into the conversation when the task at hand matches its description. The name must match an available skill or a skill the user referenced.",
        inputSchema: toolInputSchemas.skill,
    }),
} as const;

/**
 * MCP: the CLI connects to the user's MCP servers and sends their tools with
 * each request. The server only declares them to the model (no execute); the
 * CLI runs the calls. Tool names are `<server>_<tool>` like opencode.
 */
export const MCP_TOOL_NAME_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
export const MAX_MCP_TOOLS_PER_REQUEST = 200;

export const mcpToolDefinitionSchema = z.object({
    name: z.string().regex(MCP_TOOL_NAME_PATTERN),
    description: z.string().max(4000),
    /** JSON Schema of the arguments, as the server reported it. */
    inputSchema: z.record(z.string(), z.unknown()),
    /** The server marked it read-only (`readOnlyHint`). */
    readOnly: z.boolean(),
});

export type McpToolDefinition = z.infer<typeof mcpToolDefinitionSchema>;

export const mcpServerSummarySchema = z.object({
    name: z.string().max(64),
    /** The server's own usage instructions from its initialize result. */
    instructions: z.string().max(4000).optional(),
});

export type McpServerSummary = z.infer<typeof mcpServerSummarySchema>;

export const mcpToolsSchema = z.array(mcpToolDefinitionSchema).max(MAX_MCP_TOOLS_PER_REQUEST);
export const mcpServersSchema = z.array(mcpServerSummarySchema).max(50);

/** Read-only modes get only read-only MCP tools. */
export function isMcpToolAllowed(mode: ModeType, readOnly: boolean): boolean {
    return readOnly || getModeDefinition(mode).toolset === "full";
}

/** Build and Debug ask before every MCP call the server did not mark read-only. */
export function mcpToolNeedsApproval(mode: ModeType, readOnly: boolean): boolean {
    return getModeDefinition(mode).requiresApproval && !readOnly;
}

export const buildToolsContracts = {
    ...readOnlyToolContracts,
    writeFile: tool({
        description: "Create or overwrite a file in the current directory",
        inputSchema: toolInputSchemas.writeFile,
    }),
    editFile: tool({
        description: "Replace exact text in a file under the current directory",
        inputSchema: toolInputSchemas.editFile,
    }),
    bash: tool({
        description: "Run a shell command in the current directory",
        inputSchema: toolInputSchemas.bash,
    })
} as const;

export const reviewToolContracts = {
    ...readOnlyToolContracts,
    git: tool({
        description: "Run a read-only git command (status, diff, log, show, blame) in the current directory",
        inputSchema: toolInputSchemas.git,
    }),
} as const;

/** Every tool any mode can have (for message typing and validation). */
export type ToolContracts = typeof buildToolsContracts & typeof reviewToolContracts & typeof skillToolContracts;

/** Tools that change files or run arbitrary commands: approval-gated. */
export const MUTATING_TOOLS = ["writeFile", "editFile", "bash"] as const;

function modeToolContracts(mode: ModeType) {
    switch (getModeDefinition(mode).toolset) {
        case "read-only":
            return readOnlyToolContracts;
        case "review":
            return reviewToolContracts;
        case "full":
            return buildToolsContracts;
    }
}

/** The mode's tools, plus `skill` when the user has skills. */
export function getToolContracts(mode: ModeType, options: { skills?: boolean } = {}) {
    const tools = modeToolContracts(mode);
    return options.skills ? { ...tools, ...skillToolContracts } : tools;
}

export function isToolAllowed(mode: ModeType, toolName: string): boolean {
    return toolName === "skill" || toolName in modeToolContracts(mode);
}

export function toolNeedsApproval(mode: ModeType, toolName: string): boolean {
    return (
        getModeDefinition(mode).requiresApproval &&
        (MUTATING_TOOLS as readonly string[]).includes(toolName)
    );
}