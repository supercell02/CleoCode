import { DurableObject } from "cloudflare:workers";

const PORT = 3000;
// Stopping clears the in-memory rate limits; after an idle hour the hourly
// windows have expired anyway.
const IDLE_TIMEOUT_MS = 60 * 60 * 1000;
// Loading the model catalog on a small CPU can take a while.
const START_TIMEOUT_MS = 90_000;

/** Worker secrets handed to the server process. Unset ones are skipped. */
const FORWARDED = [
  "DATABASE_URL",
  "CLERK_SECRET_KEY",
  "CLERK_PUBLISHABLE_KEY",
  "POLAR_ACCESS_TOKEN",
  "POLAR_PRODUCT_ID",
  "POLAR_SERVER",
  "POLAR_CREDITS_METER_ID",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "XAI_API_KEY",
  "GOOGLE_GENERATIVE_AI_API_KEY",
  "CLEOCODE_FREE_NVIDIA_API_KEY",
  "BYOK_RATE_LIMIT_PER_MINUTE",
  "BYOK_RATE_LIMIT_PER_HOUR",
  "FREE_RATE_LIMIT_PER_MINUTE",
  "FREE_RATE_LIMIT_PER_HOUR",
  "CATALOG_REFRESH",
];

function serverEnv(env: Env): Record<string, string> {
  const source = env as unknown as Record<string, unknown>;
  const result: Record<string, string> = {};
  for (const name of FORWARDED) {
    const value = source[name];
    if (typeof value === "string" && value) result[name] = value;
  }
  return result;
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Owns the one container that runs the Bun server. */
export class CleoCodeServer extends DurableObject<Env> {
  /** Shared by concurrent requests; cleared when starting fails or the server exits. */
  private ready: Promise<void> | undefined;

  override async fetch(request: Request): Promise<Response> {
    this.ready ??= this.ensureRunning().catch((error) => {
      this.ready = undefined;
      throw error;
    });
    try {
      await this.ready;
    } catch (error) {
      console.error("Server did not start", error);
      return Response.json({ error: "Server is starting or unavailable. Try again." }, { status: 503 });
    }
    const url = new URL(request.url);
    url.protocol = "http:";
    return this.container.getTcpPort(PORT).fetch(new Request(url, request));
  }

  private get container(): Container {
    if (!this.ctx.container) throw new Error("No container is configured");
    return this.ctx.container;
  }

  private async ensureRunning(): Promise<void> {
    const { container } = this;
    const image = container.images.base;
    if (!image) throw new Error("Image `base` is missing from wrangler.jsonc");
    const env = serverEnv(this.env);
    const config = await sha256(JSON.stringify(env));

    if (container.running) {
      // Cloudflare doesn't replace a running container on deploy, so restart it
      // here when the image or a secret changed.
      const info = await container.inspect();
      if (info && (info.image !== image || info.labels.config !== config)) {
        await container.destroy();
      }
    }
    if (!container.running) {
      container.start({ image, instance: "basic", enableInternet: true, env, labels: { config } });
    }

    let exited = false;
    const onExit = (error?: unknown) => {
      exited = true;
      this.ready = undefined;
      console.warn("Server container exited", error ?? "");
    };
    this.ctx.waitUntil(container.monitor().then(() => onExit(), onExit));
    await container.setInactivityTimeout(IDLE_TIMEOUT_MS);

    const deadline = Date.now() + START_TIMEOUT_MS;
    while (!exited && Date.now() < deadline) {
      try {
        // Any response means the server is listening.
        const response = await container
          .getTcpPort(PORT)
          .fetch("http://container/auth/callback", { signal: AbortSignal.timeout(5_000) });
        await response.body?.cancel();
        return;
      } catch {
        await scheduler.wait(300);
      }
    }
    throw new Error(exited ? "Server exited while starting; check its secrets" : "Server start timed out");
  }
}

export default {
  fetch(request, env) {
    // Always the same instance: rate limits are kept in memory.
    return env.SERVER.getByName("main").fetch(request);
  },
} satisfies ExportedHandler<Env>;
