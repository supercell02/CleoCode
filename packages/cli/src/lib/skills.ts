/**
 * Skills: reusable instructions the model loads when a task needs them.
 *
 * A skill is a folder with a SKILL.md:
 *
 *   ---
 *   name: release-notes
 *   description: Write release notes from the git log. Use when asked for a changelog.
 *   ---
 *   1. Run git log …
 *
 * Searched, first match of a name wins (like opencode, which also reads
 * the `.claude` and `.agents` folders so existing skills work as-is):
 *   <project>/.cleocode/skills/<name>/SKILL.md
 *   <project>/.claude/skills/<name>/SKILL.md
 *   <project>/.agents/skills/<name>/SKILL.md
 *   ~/.cleocode/skills/…, ~/.claude/skills/…, ~/.agents/skills/…
 *
 * Only name + description go to the server with each message (the system
 * prompt lists them). The instructions are read when the model calls the
 * `skill` tool or the user mentions `@skill:<name>`; both give the same
 * `<skill_content>` block. `disable-model-invocation: true` in the
 * frontmatter keeps a skill out of the model's list: only `@skill:` uses it.
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { MAX_SKILL_DESCRIPTION, MAX_SKILLS_PER_REQUEST, SKILL_NAME_PATTERN, type SkillSummary } from "@CleoCode/shared";

export const SKILL_FILE = "SKILL.md";
export const MAX_SKILL_CHARS = 50_000;
const MAX_SKILL_FILES = 100;
const CACHE_TTL_MS = 5_000;

export type SkillSource = "project" | "user";

export type Skill = SkillSummary & {
    /** Absolute folder of the skill. */
    dir: string;
    source: SkillSource;
    /** False when the frontmatter says `disable-model-invocation: true`. */
    modelInvocable: boolean;
};

export type LoadedSkill = Skill & {
    instructions: string;
    truncated: boolean;
    /** Other files in the skill folder, relative to it (scripts, templates…). */
    files: string[];
};

let homeOverride: string | null = null;

/** For tests: look for user skills in this folder instead of the real home. */
export function setSkillHomeForTests(home: string | null): void {
    homeOverride = home;
    cache = null;
}

function defaultHome(): string {
    return homeOverride ?? homedir();
}

export function skillRoots(cwd: string = process.cwd(), home: string = defaultHome()): { dir: string; source: SkillSource }[] {
    const roots: { dir: string; source: SkillSource }[] = [];
    for (const [base, source] of [[cwd, "project"], [home, "user"]] as const) {
        for (const folder of [".cleocode", ".claude", ".agents"]) {
            roots.push({ dir: join(base, folder, "skills"), source });
        }
    }
    return roots;
}

/**
 * Minimal YAML frontmatter: `key: value`, quoted values, and `>` / `|`
 * block values on the following indented lines. Returns the body after it.
 */
export function parseFrontmatter(text: string): { data: Record<string, string>; body: string } {
    const normalized = text.replace(/^﻿/, "").replace(/\r\n/g, "\n");
    const match = /^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(normalized);
    if (!match) return { data: {}, body: normalized };
    const data: Record<string, string> = {};
    const lines = match[1]!.split("\n");
    for (let i = 0; i < lines.length; i++) {
        const field = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(lines[i]!);
        if (!field) continue;
        let value = field[2]!.trim();
        if (/^[>|][+-]?$/.test(value)) {
            const block: string[] = [];
            while (i + 1 < lines.length && (/^\s+\S/.test(lines[i + 1]!) || lines[i + 1]!.trim() === "")) {
                block.push(lines[++i]!.trim());
            }
            value = value.startsWith(">") ? block.filter(Boolean).join(" ") : block.join("\n").trim();
        } else if (/^(["']).*\1$/.test(value)) {
            value = value.slice(1, -1);
        }
        data[field[1]!] = value;
    }
    return { data, body: normalized.slice(match[0].length) };
}

async function readSkill(dir: string, source: SkillSource, folderName: string): Promise<Skill | null> {
    let text: string;
    try {
        text = await readFile(join(dir, SKILL_FILE), "utf8");
    } catch {
        return null;
    }
    const { data } = parseFrontmatter(text);
    const name = (data.name || folderName).trim();
    if (!SKILL_NAME_PATTERN.test(name)) return null;
    const description = (data.description ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_SKILL_DESCRIPTION);
    const modelInvocable = !/^(true|yes|on|1)$/i.test(data["disable-model-invocation"] ?? "");
    return { name, description, dir, source, modelInvocable };
}

let cache: { key: string; at: number; skills: Skill[] } | null = null;

/** Every skill found, project ones first; a name appears once. */
export async function listSkills(cwd: string = process.cwd(), home: string = defaultHome()): Promise<Skill[]> {
    const key = `${cwd}\0${home}`;
    if (cache && cache.key === key && Date.now() - cache.at < CACHE_TTL_MS) return cache.skills;
    const skills: Skill[] = [];
    const seen = new Set<string>();
    for (const root of skillRoots(cwd, home)) {
        let dirents;
        try {
            dirents = await readdir(root.dir, { withFileTypes: true });
        } catch {
            continue;
        }
        dirents.sort((a, b) => a.name.localeCompare(b.name));
        for (const dirent of dirents) {
            if (!dirent.isDirectory() && !dirent.isSymbolicLink()) continue;
            const skill = await readSkill(join(root.dir, dirent.name), root.source, dirent.name);
            if (!skill || seen.has(skill.name.toLowerCase())) continue;
            seen.add(skill.name.toLowerCase());
            skills.push(skill);
            if (skills.length >= MAX_SKILLS_PER_REQUEST) break;
        }
    }
    cache = { key, at: Date.now(), skills };
    return skills;
}

/** For tests and after creating a skill: read the folders again next time. */
export function clearSkillCache(): void {
    cache = null;
}

/**
 * Name + description of each skill the model may load, for the chat
 * request. Skills without a description are left out (opencode does the
 * same): the model could not tell when to use them.
 */
export async function listSkillSummaries(cwd?: string, home?: string): Promise<SkillSummary[]> {
    return (await listSkills(cwd, home))
        .filter((skill) => skill.modelInvocable && skill.description)
        .map(({ name, description }) => ({ name, description }));
}

export async function findSkill(name: string, cwd?: string, home?: string): Promise<Skill | null> {
    const wanted = name.trim().toLowerCase();
    return (await listSkills(cwd, home)).find((skill) => skill.name.toLowerCase() === wanted) ?? null;
}

async function listSkillFiles(dir: string): Promise<string[]> {
    const files: string[] = [];
    const queue = [""];
    while (queue.length > 0 && files.length < MAX_SKILL_FILES) {
        const sub = queue.shift()!;
        let dirents;
        try {
            dirents = await readdir(join(dir, sub), { withFileTypes: true });
        } catch {
            continue;
        }
        for (const dirent of dirents.sort((a, b) => a.name.localeCompare(b.name))) {
            if (dirent.name.startsWith(".") || dirent.name === "node_modules") continue;
            const path = sub ? `${sub}/${dirent.name}` : dirent.name;
            if (dirent.isDirectory()) queue.push(path);
            else if (path !== SKILL_FILE) files.push(path);
            if (files.length >= MAX_SKILL_FILES) break;
        }
    }
    return files;
}

/** The skill's instructions (frontmatter removed) and its other files. */
export async function loadSkill(name: string, cwd?: string, home?: string): Promise<LoadedSkill | null> {
    const skill = await findSkill(name, cwd, home);
    if (!skill) return null;
    const { body } = parseFrontmatter(await readFile(join(skill.dir, SKILL_FILE), "utf8"));
    const instructions = body.trim();
    const truncated = instructions.length > MAX_SKILL_CHARS;
    return {
        ...skill,
        instructions: truncated ? instructions.slice(0, MAX_SKILL_CHARS) : instructions,
        truncated,
        files: await listSkillFiles(skill.dir),
    };
}

/**
 * Absolute path of a file inside a known skill folder, or null. Lets readFile
 * open a skill's supporting files even when the skill lives in the home folder.
 */
export async function resolveSkillFile(path: string, cwd?: string, home?: string): Promise<string | null> {
    if (!isAbsolute(path)) return null;
    const target = resolve(path);
    for (const skill of await listSkills(cwd, home)) {
        const rel = relative(skill.dir, target);
        if (rel && !rel.startsWith("..") && !isAbsolute(rel)) {
            try {
                if ((await stat(target)).isFile()) return target;
            } catch {
                return null;
            }
        }
    }
    return null;
}

/**
 * What the model sees for a loaded skill, from the `skill` tool or an
 * `@skill:` mention (opencode's format): instructions, base folder, files.
 */
export function formatSkillContent(skill: LoadedSkill, instructions: string = skill.instructions): string {
    const directory = skill.dir.replace(/\\/g, "/");
    return [
        `<skill_content name="${skill.name}">`,
        `# Skill: ${skill.name}`,
        "",
        instructions.trim(),
        ...(instructions.length < skill.instructions.length || skill.truncated ? ["", "(Instructions truncated.)"] : []),
        "",
        `Base directory for this skill: ${directory}`,
        "Relative paths in this skill (e.g., scripts/, reference/) are relative to this base directory.",
        "Read its files with readFile and the full path, e.g. readFile(\"" + directory + "/<file>\").",
        "",
        "<skill_files>",
        ...skill.files.map((file) => `<file>${file}</file>`),
        "</skill_files>",
        "</skill_content>",
    ].join("\n");
}
