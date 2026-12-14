import { mkdir, readFile, readdir, stat, writeFile } from "fs/promises";
import { scrubbedEnv } from "./child-env";
import { isSecretFile } from "./file-mentions";
import { formatSkillContent, listSkills, loadSkill, resolveSkillFile } from "./skills";
import { dirname, isAbsolute, join, relative, resolve } from "path";
import { toolInputSchemas, getModeDefinition, isToolAllowed, type ModeType } from "@CleoCode/shared";

const MAX_FILE_SIZE = 10_000;
const MAX_RESULTS = 200;
const MAX_MATCHES = 50;
const MAX_OUTPUT = 20_000;
const DEFAULT_TIMEOUT = 30_000;

function resolveInsideCwd(path: string) {
  const cwd = process.cwd();
  const resolved = resolve(cwd, path);
  const rel = relative(cwd, resolved);

  if (rel.startsWith("..") || isAbsolute(rel)) {
    throw new Error(`Path ${path} is outside of the current working directory`);
  }

  return { cwd, resolved };
}

/**
 * git options that write files, run external programs or read outside the
 * repository. Review mode's git tool must only read the project.
 */
const BLOCKED_GIT_ARGS = ["--output", "--ext-diff", "--textconv", "--no-index", "--exec", "--upload-pack"];

export function checkGitArgs(args: string[]) {
  for (const arg of args) {
    const lower = arg.toLowerCase();
    if (BLOCKED_GIT_ARGS.some((blocked) => lower === blocked || lower.startsWith(`${blocked}=`))) {
      throw new Error(`git argument ${arg} is not allowed in review mode`);
    }
  }
}

function truncate(value: string, limit: number) {
  return value.length > limit
    ? `${value.slice(0, limit)}\n... (truncated, ${value.length} total chars)`
    : value;
}

export async function executeLocalTool(
  toolName: string,
  input: unknown,
  mode: ModeType,
) {
  if (!isToolAllowed(mode, toolName)) {
    throw new Error(
      `Tool ${toolName} is not allowed in ${getModeDefinition(mode).label} mode`,
    );
  }

  switch (toolName) {
    case "readFile": {
      const { path } = toolInputSchemas.readFile.parse(input);
      // Inside the project, or a supporting file of a skill (absolute path
      // from useSkill), which may live in the home folder.
      const skillFile = await resolveSkillFile(path);
      if (skillFile && isSecretFile(skillFile)) throw new Error(`${path} looks like a secrets file`);
      const resolved = skillFile ?? resolveInsideCwd(path).resolved;
      const content = await readFile(resolved, "utf8");

      return content.length > MAX_FILE_SIZE
        ? {
            content: content.slice(0, MAX_FILE_SIZE),
            truncated: true,
            totalLength: content.length,
          }
        : { content };
    }
    case "listDirectory": {
      const { path } = toolInputSchemas.listDirectory.parse(input);
      const { cwd, resolved } = resolveInsideCwd(path);
      const entries = await readdir(resolved);
      const results: { name: string; type: "file" | "directory" }[] = [];
      for (const entry of entries) {
        if (entry.startsWith(".") || entry === "node_modules") continue;
        const info = await stat(join(resolved, entry));
        results.push({
          name: entry,
          type: info.isDirectory() ? "directory" : "file",
        });
      }
      results.sort((a, b) =>
        a.type !== b.type
          ? a.type === "directory"
            ? -1
            : 1
          : a.name.localeCompare(b.name),
      );
      return { path: relative(cwd, resolved) || ".", entries: results };
    }
    case "glob": {
      const { pattern, path } = toolInputSchemas.glob.parse(input);
      const { cwd, resolved } = resolveInsideCwd(path);
      const glob = new Bun.Glob(pattern);

      const files: string[] = [];
      let truncated = false;

      for await (const match of glob.scan({
        cwd: resolved,
        dot: false,
        onlyFiles: true,
      })) {
        if (match.includes("node_modules")) continue;
        if (files.length >= MAX_RESULTS) {
          truncated = true;
          break;
        }
        files.push(relative(cwd, resolve(resolved, match)));
      }
      files.sort();
      return { files, ...(truncated ? { truncated: true } : {}) };
    }
    case "grep": {
      const { pattern, path, include } = toolInputSchemas.grep.parse(input);
      const { cwd, resolved } = resolveInsideCwd(path);

      const args = [
        "-rn",
        "--color=never",
        "--exclude-dir=node_modules",
        "--exclude-dir=.git",
        "--E",
      ];
      if (include) args.push(`--include=${include}`);
      args.push(pattern, resolved);

      const proc = Bun.spawn(["grep", ...args], {
        stdout: "pipe",
        stderr: "pipe",
        env: scrubbedEnv(),
      });
      const [stdout, stderr] = await Promise.all([
        new Response(proc.stdout).text(),
        new Response(proc.stderr).text(),
      ]);
      const exitCode = await proc.exited;

      if (exitCode !== 0 && exitCode !== 1)
        throw new Error(
          `grep failed with exit code ${exitCode}: ${stderr.trim}`,
        );
      if (!stdout.trim()) return { matches: [], message: "No matches found" };

      const lines = stdout.trim().split("\n");
      const matches: { file: string; line: number; content: string }[] = [];
      let truncated = false;

      for (const line of lines) {
        if (matches.length >= MAX_MATCHES) {
          truncated = true;
          break;
        }
        const match = line.match(/^(.*?):(\d+):(.*)$/);
        if (match) {
          matches.push({
            file: relative(cwd, match[1]!),
            line: Number(match[2]),
            content: match[3]!,
          });
        }
      }

      return {
        matches,
        ...(truncated ? { truncated: true, totalMatches: lines.length } : {}),
      };
    }
    case "writeFile": {
        const { path, content } = toolInputSchemas.writeFile.parse(input);
        const { cwd, resolved } = resolveInsideCwd(path);
        await mkdir(dirname(resolved), { recursive: true });
        await writeFile(resolved, content, "utf8");
        return { 
            success: true as const,
            path: relative(cwd, resolved) ,
            bytesWritten: Buffer.byteLength(content, "utf8")
        };
    }
    case "editFile": {
        const { path, oldString, newString } = toolInputSchemas.editFile.parse(input);
        const { cwd, resolved } = resolveInsideCwd(path);
        const content = await readFile(resolved, "utf8");
        const occurrences = content.split(oldString).length - 1;

        if (occurrences === 0) throw new Error(`oldString "${oldString}" not found in file ${path} `);
        if (occurrences > 1) throw new Error(`oldString is ambiguous: found ${occurrences} matches.`);

        await writeFile(resolved, content.replace(oldString, newString), "utf8");
        return { success: true as const, path: relative(cwd, resolved) };
    }
    case "skill": {
        const { name } = toolInputSchemas.skill.parse(input);
        const skill = await loadSkill(name);
        if (!skill) {
          const known = (await listSkills()).map((s) => s.name);
          throw new Error(
            `Unable to load skill "${name}". Available: ${known.length ? known.join(", ") : "none"}`,
          );
        }
        return formatSkillContent(skill);
    }
    case "git": {
        const { subcommand, args } = toolInputSchemas.git.parse(input);
        checkGitArgs(args);
        const proc = Bun.spawn(["git", "--no-pager", subcommand, ...args], {
            cwd: resolveInsideCwd(".").resolved,
            stdout: "pipe",
            stderr: "pipe",
            env: scrubbedEnv(process.env, { TERM: "dumb", GIT_PAGER: "cat" }),
        });
        const timer = setTimeout(() => proc.kill(), DEFAULT_TIMEOUT);
        const [stdout, stderr] = await Promise.all([
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text(),
        ]);
        const exitCode = await proc.exited;
        clearTimeout(timer);
        return {
            stdout: truncate(stdout, MAX_OUTPUT),
            stderr: truncate(stderr, MAX_OUTPUT),
            exitCode,
        };
    }
    case "bash": {
        const { command, timeout= DEFAULT_TIMEOUT } = toolInputSchemas.bash.parse(input);
        const proc = Bun.spawn(["bash", "-c", command], {
            cwd: resolveInsideCwd(".").resolved,
            stdout: "pipe",
            stderr: "pipe",
            env: scrubbedEnv(process.env, { TERM: "dumb" }),

        });

        const timer = setTimeout(() => proc.kill(), timeout);
        const [stdout, stderr] = await Promise.all([
            new Response(proc.stdout).text(),
            new Response(proc.stderr).text()
        ]);
        const exitCode = await proc.exited;
        clearTimeout(timer);
        return {
            stdout: truncate(stdout, MAX_OUTPUT),
            stderr: truncate(stderr, MAX_OUTPUT),
            exitCode,
        };
    }
    default:
        throw new Error(`Unknown tool: ${toolName}`);
  }
}
