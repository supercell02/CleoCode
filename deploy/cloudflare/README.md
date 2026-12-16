# Deploy the server on Cloudflare Containers

The server is a Bun + Hono API. Cloudflare Workers can't run Bun, so a small
Worker (`src/index.ts`) forwards every request to one container running the
server (`Dockerfile`). Needs the Workers Paid plan.

## Before you start

- The PostgreSQL database must accept connections from the internet. A
  private address, such as `*.railway.internal`, won't work.
- Either run Docker on your machine, or let Cloudflare build from GitHub.

## Secrets

Create `deploy/cloudflare/.env.production.local` (ignored by git and by the
image) with the production values:

```
DATABASE_URL=
CLERK_SECRET_KEY=
CLERK_PUBLISHABLE_KEY=
POLAR_ACCESS_TOKEN=
POLAR_PRODUCT_ID=
POLAR_CREDITS_METER_ID=
POLAR_SERVER=production
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
XAI_API_KEY=
GOOGLE_GENERATIVE_AI_API_KEY=
CLEOCODE_FREE_NVIDIA_API_KEY=
```

The database, Clerk and Polar values are required; the server does not start
without them. A new variable must also be added to `FORWARDED` in
`src/index.ts`.

## Option A: deploy from your machine (Docker running)

```bash
cd deploy/cloudflare
npm install
npx wrangler login
npx wrangler deploy --secrets-file .env.production.local
```

## Option B: let Cloudflare build from GitHub (no Docker)

In the dashboard, under Workers & Pages, import the repository with:

| Setting | Value |
|---|---|
| Worker name | `cleocode-server` |
| Root directory | `deploy/cloudflare` |
| Build command | `npm ci` |
| Deploy command | `npx wrangler deploy` |

After the first deploy, add the values above as secrets in the Worker's
settings. Every push to the production branch then deploys.

## After deploying

1. Open `https://<worker url>/auth/callback`. "Missing authorization code or
   state" means the server is running. The first deploy can take several
   minutes to become ready; `npm run logs` shows Worker errors.
2. In Clerk, allow the redirect URL `https://<worker url>/auth/callback`.
3. Run the CLI with `API_URL=https://<worker url>`, log in and send a chat.
4. Set `PROD_API_URL` in `packages/cli/src/lib/config.ts` and rebuild the CLI.

## Behaviour to know about

- The container sleeps after an idle hour. The next request waits for it to start.
- Only one instance runs, because rate limits are kept in memory.
