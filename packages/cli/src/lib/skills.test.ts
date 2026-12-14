import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
    clearSkillCache,
    formatSkillContent,
    listSkillSummaries,
    listSkills,
    loadSkill,
    parseFrontmatter,
    resolveSkillFile,
} from "./skills";
import { attachmentPath, findMentions, findSkillMentions, resolveMentions } from "./file-mentions";
import { getMentionCandidates } from "./mention-candidates";

const root = mkdtempSync(join(tmpdir(), "cleocode-skills-"));
const project = join(root, "project");
const home = join(root, "home");
afterAll(() => rmSync(root, { recursive: true, force: true }));

function skill(base: string, folder: string, frontmatter: string, body = "Do the thing.") {
    const dir = join(base, folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), `---\n${frontmatter}\n---\n${body}\n`);
    return dir;
}

const releaseDir = skill(join(project, ".cleocode", "skills"), "release-notes", "name: release-notes\ndescription: Write release notes from git log.", "1. Run git log\n2. Group by type");
mkdirSync(join(releaseDir, "templates"), { recursive: true });
writeFileSync(join(releaseDir, "templates", "notes.md"), "# Notes");
writeFileSync(join(releaseDir, ".env"), "SECRET=1");
skill(join(project, ".claude", "skills"), "pdf", 'name: pdf\ndescription: >\n  Read and fill\n  PDF forms.');
skill(join(home, ".cleocode", "skills"), "release-notes", "name: release-notes\ndescription: user copy, shadowed");
skill(join(home, ".agents", "skills"), "deploy", "name: deploy\ndescription: Deploy the app.\ndisable-model-invocation: true");
skill(join(home, ".cleocode", "skills"), "nodesc", "name: nodesc");
skill(join(home, ".cleocode", "skills"), "bad", "name: not valid!\ndescription: x");
mkdirSync(join(project, "src"), { recursive: true });
writeFileSync(join(project, "src", "pdf-utils.ts"), "x");

beforeEach(() => clearSkillCache());

describe("discovery", () => {
    test("project first, .claude/.agents folders too, first name wins, invalid names skipped", async () => {
        const skills = await listSkills(project, home);
        expect(skills.map((s) => [s.name, s.source])).toEqual([
            ["release-notes", "project"],
            ["pdf", "project"],
            ["nodesc", "user"],
            ["deploy", "user"],
        ]);
        expect(skills.find((s) => s.name === "pdf")!.description).toBe("Read and fill PDF forms.");
    });

    test("the model's list leaves out manual-only skills and skills without a description", async () => {
        expect((await listSkillSummaries(project, home)).map((s) => s.name)).toEqual(["release-notes", "pdf"]);
    });

    test("frontmatter: quotes, block values, no frontmatter", () => {
        expect(parseFrontmatter('---\nname: "a b"\ndescription: |\n  line 1\n  line 2\n---\nbody').data).toEqual({
            name: "a b",
            description: "line 1\nline 2",
        });
        expect(parseFrontmatter("just text")).toEqual({ data: {}, body: "just text" });
    });
});

describe("loading", () => {
    test("instructions without frontmatter, files listed (hidden files skipped), opencode-style block", async () => {
        const loaded = (await loadSkill("Release-Notes", project, home))!;
        expect(loaded.instructions).toBe("1. Run git log\n2. Group by type");
        expect(loaded.files).toEqual(["templates/notes.md"]);
        const block = formatSkillContent(loaded);
        expect(block).toStartWith('<skill_content name="release-notes">');
        expect(block).toContain("# Skill: release-notes");
        expect(block).toContain(`Base directory for this skill: ${releaseDir.replace(/\\/g, "/")}`);
        expect(block).toContain("<file>templates/notes.md</file>");
        expect(block).toEndWith("</skill_content>");
        expect(await loadSkill("missing", project, home)).toBeNull();
    });

    test("readFile may open files inside a skill folder only", async () => {
        expect(await resolveSkillFile(join(releaseDir, "templates", "notes.md"), project, home)).toBeTruthy();
        expect(await resolveSkillFile(join(root, "elsewhere.txt"), project, home)).toBeNull();
        expect(await resolveSkillFile("templates/notes.md", project, home)).toBeNull(); // relative: project path rules apply
    });
});

describe("@skill: mentions", () => {
    test("found separately from file mentions", () => {
        const text = "use @skill:pdf on @src/pdf-utils.ts and @skill:a";
        expect(findSkillMentions(text)).toEqual(["pdf", "a"]);
        expect(findMentions(text)).toEqual(["src/pdf-utils.ts"]);
    });

    test("attached as a skill_content block; unknown skills reported", async () => {
        const originalHome = process.env.HOME;
        const originalProfile = process.env.USERPROFILE;
        process.env.HOME = home;
        process.env.USERPROFILE = home;
        try {
            const { attachments, problems } = await resolveMentions("@skill:pdf and @skill:nope", project);
            expect(attachments).toHaveLength(1);
            expect(attachments[0]!.kind).toBe("skill");
            expect(attachmentPath(attachments[0]!.text)).toBe("skill:pdf");
            expect(problems).toEqual([{ path: "skill:nope", reason: "is not an installed skill" }]);
        } finally {
            process.env.HOME = originalHome;
            process.env.USERPROFILE = originalProfile;
        }
    });

    test("autocomplete: skills first for a name, only skills after skill:", async () => {
        const byName = await getMentionCandidates("pdf", project, home);
        expect(byName[0]).toMatchObject({ kind: "skill", path: "skill:pdf" });
        expect(byName.some((c) => c.path === "src/pdf-utils.ts")).toBe(true);
        const onlySkills = await getMentionCandidates("skill:re", project, home);
        expect(onlySkills.map((c) => c.path)).toEqual(["skill:release-notes"]);
    });
});
