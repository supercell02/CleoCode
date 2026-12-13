/**
 * BYOK Phase 6.2: the provider credential must never reach the database,
 * console output or Sentry logs. This is the static half: no statement that
 * persists or logs may mention the credential. The dynamic half lives in
 * routes/chat.test.ts (console spies + db mocks during real BYOK requests).
 */
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const SRC = join(import.meta.dir, "..");
const SINKS = /\b(console\.(log|info|warn|error|debug)|Sentry\.logger\.\w+|Sentry\.capture\w+|db\.\w+\.(create|update|upsert|createMany|updateMany))\s*\(/;
const SECRET_WORDS = /\b(credential|apiKey|knownSecrets|PROVIDER_CREDENTIAL_HEADER|decoded)\b/;

function sourceFiles(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return sourceFiles(path);
        return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
    });
}

/** The statement starting at `index`: up to the matching close paren of the sink call. */
function statementAt(text: string, index: number): string {
    let depth = 0;
    for (let i = text.indexOf("(", index); i < text.length; i++) {
        if (text[i] === "(") depth++;
        else if (text[i] === ")" && --depth === 0) return text.slice(index, i + 1);
    }
    return text.slice(index);
}

function findOffenders(text: string): string[] {
    const offenders: string[] = [];
    for (const match of text.matchAll(new RegExp(SINKS.source, "g"))) {
        const statement = statementAt(text, match.index!);
        if (SECRET_WORDS.test(statement)) offenders.push(statement.slice(0, 160));
    }
    return offenders;
}

test("the detector flags planted leaks (multi-line too) and ignores safe calls", () => {
    expect(findOffenders(`console.warn("BYOK provider error", { provider, code });`)).toEqual([]);
    expect(findOffenders(`console.error("bad", target.credential);`)).toHaveLength(1);
    expect(
        findOffenders(`await db.session.update({\n  where: { id },\n  data: { key: credential.apiKey },\n});`),
    ).toHaveLength(1);
    expect(findOffenders(`Sentry.logger.info("x", { h: c.req.header(PROVIDER_CREDENTIAL_HEADER) })`)).toHaveLength(1);
});

describe("no BYOK credential in persistence or logging calls", () => {
    const files = sourceFiles(SRC);

    test("scans the server source", () => {
        expect(files.length).toBeGreaterThan(10);
    });

    for (const file of files) {
        test(file.slice(SRC.length + 1), () => {
            expect(findOffenders(readFileSync(file, "utf-8"))).toEqual([]);
        });
    }
});
