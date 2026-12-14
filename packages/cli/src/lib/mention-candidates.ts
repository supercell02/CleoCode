/**
 * Autocomplete for `@path` mentions in the input bar.
 *
 *   @          → the project's top level (folders first)
 *   @home      → files and folders anywhere whose name matches "home"
 *                (name starts with it, then contains it, then path contains it)
 *   @src/scr   → entries of src/ starting with "scr" (path-wide search if none)
 *
 * Skills are suggested too: matching skills come first for a name query and
 * after the top level for a bare "@"; "@skill:" lists only skills. Picking one
 * inserts `@skill:<name>`.
 */
import { readdir } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { listSkills } from "./skills";

export type MentionMatch = { start: number; end: number; query: string };
export type MentionCandidate =
    | { path: string; kind: "file" | "directory" }
    /** `path` is `skill:<name>`, the text inserted after "@". */
    | { path: string; kind: "skill"; name: string; description: string };

const QUERY_CHARACTER = /[A-Za-z0-9._/\\:-]/;
const SKILL_PREFIX = "skill:";
export const IGNORED_DIRECTORIES = new Set([
    "node_modules", ".git", "dist", "build", "out", "coverage", ".next", ".turbo", ".cache", ".idea", ".vscode",
]);
const MAX_INDEXED = 20_000;
const MAX_RESULTS = 50;
const INDEX_TTL_MS = 10_000;

/** The `@query` around the cursor, if the cursor is inside one. */
export function findActiveMention(text: string, cursorOffset: number): MentionMatch | null {
    const offset = Math.max(0, Math.min(cursorOffset, text.length));
    let start = offset;
    while (start > 0 && !/\s/.test(text[start - 1]!)) start -= 1;
    let end = offset;
    while (end < text.length && !/\s/.test(text[end]!)) end += 1;

    const token = text.slice(start, end);
    const cursor = offset - start;
    const at = token.lastIndexOf("@", Math.max(0, cursor - 1));
    if (at === -1) return null;
    // "me@example.com" is not a mention.
    const before = token[at - 1];
    if (before && /[\w@]/.test(before)) return null;

    let mentionEnd = at + 1;
    while (mentionEnd < token.length && QUERY_CHARACTER.test(token[mentionEnd]!)) mentionEnd += 1;
    if (cursor <= at || cursor > mentionEnd) return null;
    return { start: start + at, end: start + mentionEnd, query: token.slice(at + 1, mentionEnd).replace(/\\/g, "/") };
}

function insideCwd(cwd: string, target: string): boolean {
    const rel = relative(cwd, target);
    return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function sortEntries(a: MentionCandidate, b: MentionCandidate): number {
    if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
    return a.path.localeCompare(b.path);
}

// ---- project index (all files and folders, cached briefly) ----------------
let index: { cwd: string; at: number; entries: MentionCandidate[] } | null = null;

export async function listProjectEntries(cwd: string): Promise<MentionCandidate[]> {
    if (index && index.cwd === cwd && Date.now() - index.at < INDEX_TTL_MS) return index.entries;
    const entries: MentionCandidate[] = [];
    const queue: string[] = [""];
    while (queue.length > 0 && entries.length < MAX_INDEXED) {
        const dir = queue.shift()!;
        let dirents;
        try {
            dirents = await readdir(resolve(cwd, dir || "."), { withFileTypes: true });
        } catch {
            continue;
        }
        for (const dirent of dirents) {
            if (dirent.name.startsWith(".") && dirent.name !== ".env.example") {
                if (dirent.isDirectory() || IGNORED_DIRECTORIES.has(dirent.name)) continue;
            }
            const path = dir ? `${dir}/${dirent.name}` : dirent.name;
            if (dirent.isDirectory()) {
                if (IGNORED_DIRECTORIES.has(dirent.name)) continue;
                entries.push({ path: `${path}/`, kind: "directory" });
                queue.push(path);
            } else {
                entries.push({ path, kind: "file" });
            }
            if (entries.length >= MAX_INDEXED) break;
        }
    }
    index = { cwd, at: Date.now(), entries };
    return entries;
}

/** For tests: forget the cached project index. */
export function clearMentionIndex(): void {
    index = null;
}

function nameOf(path: string): string {
    const trimmed = path.endsWith("/") ? path.slice(0, -1) : path;
    return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}

/** Ranked search: exact name → name starts with → name contains → path contains. */
function searchIndex(entries: MentionCandidate[], query: string): MentionCandidate[] {
    const q = query.toLowerCase();
    const ranked: { entry: MentionCandidate; rank: number }[] = [];
    for (const entry of entries) {
        const name = nameOf(entry.path).toLowerCase();
        const path = entry.path.toLowerCase();
        const stem = name.includes(".") ? name.slice(0, name.lastIndexOf(".")) : name;
        const rank =
            name === q || stem === q ? 0 : name.startsWith(q) ? 1 : name.includes(q) ? 2 : path.includes(q) ? 3 : -1;
        if (rank >= 0) ranked.push({ entry, rank });
    }
    ranked.sort((a, b) => a.rank - b.rank || a.entry.path.length - b.entry.path.length || a.entry.path.localeCompare(b.entry.path));
    return ranked.slice(0, MAX_RESULTS).map((item) => item.entry);
}

/** Skills whose name matches: starts with the query first, then contains it. */
export async function getSkillCandidates(query: string, cwd: string = process.cwd(), home?: string): Promise<MentionCandidate[]> {
    const q = query.toLowerCase();
    const ranked: { candidate: MentionCandidate; rank: number }[] = [];
    for (const skill of await listSkills(cwd, home)) {
        const name = skill.name.toLowerCase();
        const rank = q === "" || name.startsWith(q) ? 0 : name.includes(q) ? 1
            // Descriptions only for longer queries: two letters match almost anything.
            : q.length >= 3 && skill.description.toLowerCase().includes(q) ? 2 : -1;
        if (rank < 0) continue;
        ranked.push({
            rank,
            candidate: { path: `${SKILL_PREFIX}${skill.name}`, kind: "skill", name: skill.name, description: skill.description },
        });
    }
    ranked.sort((a, b) => a.rank - b.rank);
    return ranked.map((item) => item.candidate);
}

export async function getMentionCandidates(query: string, cwd: string = process.cwd(), home?: string): Promise<MentionCandidate[]> {
    if (query.toLowerCase().startsWith(SKILL_PREFIX)) {
        return getSkillCandidates(query.slice(SKILL_PREFIX.length), cwd, home);
    }
    const files = await getFileCandidates(query, cwd);
    // Name queries put matching skills first (there are few, and they are the
    // likely intent); the bare "@" list keeps the project's top level first.
    if (query.includes("/") || query.includes(":")) return files;
    const skills = query === ""
        ? await getSkillCandidates("", cwd, home)
        : (await getSkillCandidates(query, cwd, home)).filter((c) => c.kind === "skill" && c.name.toLowerCase().includes(query.toLowerCase()));
    return query === ""
        ? [...files.slice(0, Math.max(0, MAX_RESULTS - skills.length)), ...skills]
        : [...skills, ...files].slice(0, MAX_RESULTS);
}

async function getFileCandidates(query: string, cwd: string): Promise<MentionCandidate[]> {
    const normalized = query.replace(/\\/g, "/").replace(/^\.\//, "");
    if (normalized.startsWith("/") || normalized.startsWith("..")) return [];

    const slash = normalized.lastIndexOf("/");
    if (slash === -1 && normalized !== "") {
        return searchIndex(await listProjectEntries(cwd), normalized);
    }

    // Browse a folder: "src/scr" → entries of src/ starting with "scr".
    const directory = slash === -1 ? "" : normalized.slice(0, slash);
    const prefix = normalized.slice(slash + 1).toLowerCase();
    const absolute = resolve(cwd, directory || ".");
    if (!insideCwd(cwd, absolute)) return [];
    try {
        const dirents = await readdir(absolute, { withFileTypes: true });
        const showHidden = prefix.startsWith(".");
        const matches = dirents
            .filter((dirent) => showHidden || !dirent.name.startsWith("."))
            .filter((dirent) => !(dirent.isDirectory() && IGNORED_DIRECTORIES.has(dirent.name)))
            .filter((dirent) => dirent.name.toLowerCase().startsWith(prefix))
            .map((dirent): MentionCandidate => {
                const path = directory ? `${directory}/${dirent.name}` : dirent.name;
                return dirent.isDirectory() ? { path: `${path}/`, kind: "directory" } : { path, kind: "file" };
            })
            .sort(sortEntries);
        if (matches.length > 0 || prefix === "") return matches.slice(0, MAX_RESULTS);
    } catch {
        // folder does not exist: fall through to the path-wide search
    }
    return searchIndex(await listProjectEntries(cwd), normalized);
}
