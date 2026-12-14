import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearMentionIndex, findActiveMention, getMentionCandidates } from "./mention-candidates";
import { setSkillHomeForTests } from "./skills";

// Skills from the real home folder must not show up in these lists.
setSkillHomeForTests(require("node:fs").mkdtempSync(require("node:path").join(require("node:os").tmpdir(), "cleocode-nohome-")));

const dir = mkdtempSync(join(tmpdir(), "cleocode-mention-ac-"));
for (const d of ["src/screens", "src/components", "node_modules/pkg", ".git", "docs"]) mkdirSync(join(dir, d), { recursive: true });
for (const f of ["src/screens/home.tsx", "src/screens/session.tsx", "src/components/home-header.tsx", "node_modules/pkg/home.js", ".git/HEAD", "README.md", "docs/homepage.md", ".env"]) {
    writeFileSync(join(dir, f), "x");
}
afterAll(() => rmSync(dir, { recursive: true, force: true }));
beforeEach(() => clearMentionIndex());

const paths = async (query: string) => (await getMentionCandidates(query, dir)).map((c) => c.path);

describe("findActiveMention", () => {
    test("cursor inside @query", () => {
        expect(findActiveMention("read @src/scr now", 13)).toEqual({ start: 5, end: 13, query: "src/scr" });
        expect(findActiveMention("read @src/scr now", 9)).toEqual({ start: 5, end: 13, query: "src/scr" });
        expect(findActiveMention("@", 1)).toEqual({ start: 0, end: 1, query: "" });
        expect(findActiveMention("mail me@x.com", 13)).toBeNull();
        expect(findActiveMention("read @src now", 2)).toBeNull();
    });
});

describe("getMentionCandidates", () => {
    test("@ alone: top level, folders first, hidden and ignored folders left out", async () => {
        expect(await paths("")).toEqual(["docs/", "src/", "README.md"]);
    });

    test("@name searches the whole project, best matches first, skips node_modules/.git", async () => {
        expect(await paths("home")).toEqual(["src/screens/home.tsx", "docs/homepage.md", "src/components/home-header.tsx"]);
        expect(await paths("sess")).toEqual(["src/screens/session.tsx"]);
    });

    test("@folder/prefix browses that folder", async () => {
        expect(await paths("src/")).toEqual(["src/components/", "src/screens/"]);
        expect(await paths("src/scr")).toEqual(["src/screens/"]);
        expect(await paths("src/screens/h")).toEqual(["src/screens/home.tsx"]);
        expect(await paths("./src/screens/s")).toEqual(["src/screens/session.tsx"]);
    });

    test("no folder match falls back to a path search; outside the project gives nothing", async () => {
        expect(await paths("screens/ses")).toEqual(["src/screens/session.tsx"]);
        expect(await paths("../etc")).toEqual([]);
        expect(await paths("/etc")).toEqual([]);
    });
});
