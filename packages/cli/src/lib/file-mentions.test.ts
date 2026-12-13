import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MAX_FILE_CHARS, attachmentPath, findMentions, isSecretFile, resolveMentions } from "./file-mentions";

const dir = mkdtempSync(join(tmpdir(), "cleocode-mentions-"));
mkdirSync(join(dir, "src", "screens"), { recursive: true });
writeFileSync(join(dir, "src", "screens", "home.tsx"), "import { a } from 'b';\nexport const Home = 1;\n");
writeFileSync(join(dir, "README.md"), "# Demo\n");
writeFileSync(join(dir, ".env"), "SECRET=1\n");
writeFileSync(join(dir, ".env.example"), "SECRET=\n");
writeFileSync(join(dir, "logo.png"), Buffer.from([137, 80, 78, 71, 0, 0, 1]));
writeFileSync(join(dir, "big.txt"), "x".repeat(MAX_FILE_CHARS + 10));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("findMentions", () => {
    test("paths, folders, punctuation, emails, duplicates", () => {
        expect(findMentions("@src/screens/home.tsx tell me the imports")).toEqual(["src/screens/home.tsx"]);
        expect(findMentions("compare @README.md, and @src/ (and @README.md).")).toEqual(["README.md", "src/"]);
        expect(findMentions("mail me@example.com or ask @alice")).toEqual(["alice"]);
        expect(findMentions("@./src\\screens\\home.tsx")).toEqual(["./src/screens/home.tsx"]);
    });
});

describe("resolveMentions", () => {
    test("attaches files and folder listings; the chat can spot them by path", async () => {
        const { attachments, problems } = await resolveMentions("see @src/screens/home.tsx and @src/screens and @alice", dir);
        expect(problems).toEqual([]);
        expect(attachments.map((a) => [a.kind, a.path])).toEqual([["file", "src/screens/home.tsx"], ["directory", "src/screens"]]);
        expect(attachments[0]!.text).toBe('<file path="src/screens/home.tsx">\nimport { a } from \'b\';\nexport const Home = 1;\n\n</file>');
        expect(attachments[1]!.text).toContain("home.tsx");
        expect(attachmentPath(attachments[0]!.text)).toBe("src/screens/home.tsx");
        expect(attachmentPath("hello")).toBeNull();
    });

    test("refuses secrets, binaries, missing paths and paths outside the project", async () => {
        const { attachments, problems } = await resolveMentions("@.env @.env.example @logo.png @nope/x.ts @../outside.txt", dir);
        expect(attachments.map((a) => a.path)).toEqual([".env.example"]);
        expect(problems.map((p) => p.path)).toEqual([".env", "logo.png", "nope/x.ts", "../outside.txt"]);
        expect(isSecretFile("keys/server.pem")).toBe(true);
        expect(isSecretFile("src/env.ts")).toBe(false);
    });

    test("long files are truncated and say so", async () => {
        const { attachments, problems } = await resolveMentions("@big.txt", dir);
        expect(attachments[0]!.truncated).toBe(true);
        expect(attachments[0]!.text).toContain('note="truncated');
        expect(problems[0]!.reason).toContain("only the first");
    });
});
