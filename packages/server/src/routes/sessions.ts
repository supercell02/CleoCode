import { Hono } from 'hono';
// import { HTTPException } from 'hono/http-exception';
import { zValidator } from '@hono/zod-validator';
import * as Sentry from "@sentry/hono/bun";
import { z } from 'zod';
import { db } from "@CleoCode/database";

import type { AuthenticatedEnv } from '../middleware/require-auth';
import { requireCreditsBalance } from '../middleware/require-credits-balance';
import { getSessionUsage, type UsageMessageLike } from '../lib/credits';
import { getCatalogIndex } from '../lib/catalog';

function toUsageMessages(messages: unknown): UsageMessageLike[] {
    if (!Array.isArray(messages)) return [];
    return messages as unknown as UsageMessageLike[];
}

// `withUsage=true` scans each session's messages JSON, so it is opt-in and
// paged (default 20, max 100). Without it, `limit` is optional and the list is
// unbounded as before.
const DEFAULT_USAGE_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 100;

const listSessionsQuerySchema = z.object({
    withUsage: z.enum(["true", "false"]).optional(),
    limit: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).optional(),
});

const listSessionsValidator = zValidator("query", listSessionsQuerySchema, (result, c) => {
    if (!result.success) {
        return c.json({ error: "Invalid query parameters" }, 400);
    }
});

const createSessionSchema = z.object({
    title:z.string(),
});

const createSessionValidator = zValidator(
    "json",
    createSessionSchema,(result,c) =>{
        if(!result.success){
            Sentry.logger.warn("Session creation validation failed",{
                path: c.req.path,
                errors: result.error.issues.length,
            });
            return c.json({error:"Invalid request body"},400);
        }
    })

const app = new Hono<AuthenticatedEnv>()
    .get("/", listSessionsValidator, async (c) => {
        const userId = c.get("userId");
        const query = c.req.valid("query");
        const withUsage = query.withUsage === "true";

        if (!withUsage) {
            const sessions = await db.session.findMany({
                where:{userId},
                orderBy: { createdAt: "desc" },
                ...(query.limit ? { take: query.limit } : {}),
                select: {
                    id: true,
                    title: true,
                    createdAt: true,
                }
            });

            Sentry.logger.info("Listed sessions",{
                count: sessions.length,
            });

            return c.json(sessions);
        }

        const sessions = await db.session.findMany({
            where:{userId},
            orderBy: { createdAt: "desc" },
            take: query.limit ?? DEFAULT_USAGE_PAGE_SIZE,
            select: {
                id: true,
                title: true,
                createdAt: true,
                messages: true,
            }
        });

        // Totals only: the per-message breakdown is served by `GET /:id`.
        const withTotals = sessions.map(({ messages, ...rest }) => {
            const { perMessage: _perMessage, ...usage } = getSessionUsage(toUsageMessages(messages), getCatalogIndex());
            return { ...rest, usage };
        });

        Sentry.logger.info("Listed sessions with usage",{
            count: withTotals.length,
        });

        return c.json(withTotals);
    })
    .get("/:id",async (c) => {
        // await new Promise((r) => setTimeout(r, 5000));

        // throw new HTTPException(
        //     500, 
        //     {message:"Mock error: session loading failed"}
        // );

        const id = c.req.param("id");
        const userId = c.get("userId");
        const session = await db.session.findUnique({
            where: {id , userId},
        });
        if (!session) {
            Sentry.logger.warn("Session not found",{
                sessionid: id,
                userId: userId,
            });
            return c.json({ error: "Session not found" }, 404);
        }

        Sentry.logger.info("Loaded session",
            {
                sessionid: session.id,
                userId: userId,
            });
        const usage = getSessionUsage(toUsageMessages(session.messages), getCatalogIndex());
        return c.json({ ...session, usage });
    })
    .post("/", requireCreditsBalance, createSessionValidator, async (c) => {
        //  await new Promise((r) => setTimeout(r, 5000));

        // throw new HTTPException(
        //     500, 
        //     {message:"Mock error: session loading failed"}
        //  );
        const userId = c.get("userId");
        const data = c.req.valid("json");

        const session = await db.session.create({
            data: {
                ...data,
                userId,
            },
        })
    Sentry.logger.info("Created new session",{
        sessionid: session.id,
        title: session.title,
        userId: session.userId,
    })
        return c.json(session, 201);
    })

export default app;