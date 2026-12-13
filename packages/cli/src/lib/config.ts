import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** Server used when running from source (`bun run dev:cli`). */
export const DEV_API_URL = "http://localhost:3000";

/** Server used by the production bundle (`bun run build:cli`). */
export const PROD_API_URL = "https://cleocodeserver-production.up.railway.app";

/**
 * True only in the bundle built by `bun run build:cli`, which inlines
 * `process.env.NODE_ENV` as "production" at build time (see the cli build script).
 */
export function isProductionBuild(): boolean {
  return process.env.NODE_ENV === "production";
}

export const DEFAULT_API_URL = isProductionBuild() ? PROD_API_URL : DEV_API_URL;

/** Toast once when the running session cost crosses this many USD. */
export const SESSION_COST_WARNING_USD = 0.5;

/** Number of recent sessions shown in the `/usage` dialog. */
export const USAGE_HISTORY_LIMIT = 20;

const CONFIG_DIR = join(homedir(), ".cleocode");
const CONFIG_FILE = join(CONFIG_DIR, "config.json");

type UserConfig = {
  apiUrl?: unknown;
  api_url?: unknown;
  API_URL?: unknown;
};

function readUserConfigFile(): UserConfig | null {
  try {
    if (!existsSync(CONFIG_FILE)) return null;
    const raw = readFileSync(CONFIG_FILE, "utf-8");
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as UserConfig;
    }
    return null;
  } catch {
    return null;
  }
}

function pickUserApiUrl(config: UserConfig | null): string {
  if (!config) return "";
  const candidates = [config.apiUrl, config.api_url, config.API_URL];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim();
    }
  }
  return "";
}

/** Normalize to `origin + pathname` without trailing slash, or "" if invalid. */
export function normalizeApiUrl(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    const pathname = url.pathname.replace(/\/+$/, "");
    return `${url.origin}${pathname === "/" ? "" : pathname}`;
  } catch {
    return "";
  }
}

/** Return the URL origin (`scheme://host:port`), or "" if invalid. */
export function getApiOrigin(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  try {
    return new URL(trimmed).origin;
  } catch {
    return "";
  }
}

/**
 * Resolve the API URL from trusted sources only.
 * Precedence: explicit process env (includes repo install .env loaded by the
 * launcher) > user-level ~/.cleocode/config.json > default (localhost:3000 in
 * dev, PROD_API_URL in the production build).
 * Launch-directory `.env` files are never consulted here.
 */
export function resolveApiUrl(): string {
  const fromEnv = (process.env.API_URL ?? "").trim();
  if (fromEnv) return normalizeApiUrl(fromEnv) || fromEnv;

  const fromUserConfig = pickUserApiUrl(readUserConfigFile());
  if (fromUserConfig) return normalizeApiUrl(fromUserConfig) || fromUserConfig;

  return DEFAULT_API_URL;
}

/** Origin bound to saved credentials for the current configuration. */
export function resolveApiOrigin(): string {
  return getApiOrigin(resolveApiUrl());
}

/**
 * BYOK Phase 6.3 (F-08): provider keys travel in a request header, so they
 * are only sent over HTTPS. Plain http is allowed for this machine only
 * (dev server on localhost:3000).
 */
export function isSecureApiUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "https:") return true;
    if (parsed.protocol !== "http:") return false;
    return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(parsed.hostname);
  } catch {
    return false;
  }
}
