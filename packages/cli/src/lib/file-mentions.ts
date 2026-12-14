/**
 * `@path` mentions: each mentioned file (or folder) inside the project is
 * attached to the user message as an extra text part, so every model sees
 * it, including chat-only models without tools. The chat shows only the
 * mention; the attachment parts are recognised by their `<file path=…>` /
 * `<directory path=…>` opening line.
 *
 * `@skill:<name>` attaches a skill's instructions instead, as the same
 * `<skill_content name=…>` block the `skill` tool returns (see `skills.ts`).
 */
import { readdir, readFile, stat } from "node:fs/promises";
import { basename, isAbsolute, relative, resolve } from "node:path";
import { formatSkillContent, loadSkill } from "./skills";

export const MAX_FILE_CHARS = 50_000;
export const MAX_TOTAL_CHARS = 150_000;
const MAX_DIR_ENTRIES = 200;

export type Attachment = { path: string; kind: "file" | "directory" | "skill"; text: string; truncated: boolean };
export type MentionProblem = { path: string; reason: string };

// "@" not preceded by a word char or "@" (so emails stay text); the path may
// not end in ".,:;!?)" so "see @a.ts." mentions a.ts.
const MENTION = /(?<![\w@])@(?!skill:)((?:\.{1,2}[\\/])?[\w.\-\\/]*[\w\\/])/g;
const SKILL_MENTION = /(?<![\w@])@skill:([A-Za-z0-9](?:[\w.-]*[\w])?)/g;

export const SKILL_MENTION_PREFIX = "skill:";

/** Unique `@skill:<name>` names, in order. */
export function findSkillMentions(text: string): string[] {
    const seen = new Set<string>();
    for (const match of text.matchAll(SKILL_MENTION)) seen.add(match[1]!);
    return [...seen];
}

/** Unique mentioned paths, in order. */
export function findMentions(text: string): string[] {
    const seen = new Set<string>();
    for (const match of text.matchAll(MENTION)) seen.add(match[1]!.replace(/\\/g, "/"));
    return [...seen];
}

/** Looks like a path (not "@someone"): has a slash or an extension. */
function looksLikePath(mention: string): boolean {
    return mention.includes("/") || /\.\w+$/.test(mention);
}

/** Files that usually hold secrets are never sent. */
export function isSecretFile(path: string): boolean {
    const name = basename(path).toLowerCase();
    if (/^\.env(\..+)?$/.test(name)) return !/\.(example|sample|template)$/.test(name);
    return /\.(pem|key|p12|pfx)$/.test(name) || /^id_(rsa|ed25519|ecdsa|dsa)$/.test(name) || name === ".npmrc" || name === "credentials.json";
}

const ATTACHMENT_OPEN = /^<(file|directory) path="([^"]+)"/;
const SKILL_ATTACHMENT_OPEN = /^<skill_content name="([^"]+)"/;

/** The opening tag that marks an attachment part, and its path (`skill:<name>` for skills). */
export function attachmentPath(text: string): string | null {
    const skill = SKILL_ATTACHMENT_OPEN.exec(text)?.[1];
    if (skill) return `${SKILL_MENTION_PREFIX}${skill}`;
    return ATTACHMENT_OPEN.exec(text)?.[2] ?? null;
}

function wrap(kind: Attachment["kind"], path: string, body: string, note?: string): string {
    return `<${kind} path="${path}"${note ? ` note="${note}"` : ""}>\n${body}\n</${kind}>`;
}

/**
 * Reads every mentioned path inside `cwd`. Problems (missing, outside the
 * project, secret, binary, over the size budget) are reported, not thrown.
 */
export async function resolveMentions(
    text: string,
    cwd: string = process.cwd(),
): Promise<{ attachments: Attachment[]; problems: MentionProblem[] }> {
    const attachments: Attachment[] = [];
    const problems: MentionProblem[] = [];
    let budget = MAX_TOTAL_CHARS;

    for (const name of findSkillMentions(text)) {
        const path = `${SKILL_MENTION_PREFIX}${name}`;
        const skill = await loadSkill(name, cwd);
        if (!skill) {
            problems.push({ path, reason: "is not an installed skill" });
            continue;
        }
        if (budget <= 0) {
            problems.push({ path, reason: "was not attached: the message already has the maximum attached text" });
            continue;
        }
        const body = skill.instructions.slice(0, budget);
        const truncated = skill.truncated || body.length < skill.instructions.length;
        budget -= body.length;
        attachments.push({ path, kind: "skill", truncated, text: formatSkillContent(skill, body) });
    }

    for (const mention of findMentions(text)) {
        const absolute = resolve(cwd, mention);
        const rel = relative(cwd, absolute);
        if (rel.startsWith("..") || isAbsolute(rel)) {
            problems.push({ path: mention, reason: "is outside the project folder" });
            continue;
        }
        const path = rel.replace(/\\/g, "/") || ".";
        let info;
        try {
            info = await stat(absolute);
        } catch {
            if (looksLikePath(mention)) problems.push({ path: mention, reason: "was not found" });
            continue;
        }

        if (info.isDirectory()) {
            const entries = await readdir(absolute, { withFileTypes: true });
            const names = entries
                .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
                .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name));
            const shown = names.slice(0, MAX_DIR_ENTRIES);
            const truncated = names.length > shown.length;
            attachments.push({
                path,
                kind: "directory",
                truncated,
                text: wrap("directory", path, shown.join("\n"), truncated ? `first ${shown.length} of ${names.length} entries` : undefined),
            });
            continue;
        }

        if (isSecretFile(path)) {
            problems.push({ path, reason: "looks like a secrets file, so it was not attached" });
            continue;
        }
        const buffer = await readFile(absolute);
        if (buffer.subarray(0, 8000).includes(0)) {
            problems.push({ path, reason: "is a binary file, so it was not attached" });
            continue;
        }
        if (budget <= 0) {
            problems.push({ path, reason: "was not attached: the message already has the maximum attached text" });
            continue;
        }
        const content = buffer.toString("utf8");
        const limit = Math.min(MAX_FILE_CHARS, budget);
        const truncated = content.length > limit;
        const body = truncated ? content.slice(0, limit) : content;
        budget -= body.length;
        attachments.push({
            path,
            kind: "file",
            truncated,
            text: wrap("file", path, body, truncated ? `truncated: first ${limit} of ${content.length} characters` : undefined),
        });
        if (truncated) problems.push({ path, reason: `is long; only the first ${limit.toLocaleString("en-US")} characters were attached` });
    }
    return { attachments, problems };
}
