import { createMiddleware } from "hono/factory";
import type { AuthenticatedEnv } from "./require-auth";
import { getAvailableCreditsBalance } from "../lib/polar";

/**
 * Returns an error response when the user can't spend credits, else null.
 * Used directly by routes that only gate some requests (BYOK chat skips it).
 */
export async function checkCreditsBalance(userId: string): Promise<{ error: string; status: 402 | 503 } | null> {
  try {
    const creditsBalance = await getAvailableCreditsBalance(userId);
    if (creditsBalance <= 0) {
      return { error: "No credits remaining, Run /upgrade to add more credits.", status: 402 };
    }
    return null;
  } catch {
    return { error: "Unable to verify credits balance right now.", status: 503 };
  }
}

export const requireCreditsBalance = createMiddleware<AuthenticatedEnv>(async (c, next) => {
  try{
    const userId = c.get("userId");
    const creditsBalance = await getAvailableCreditsBalance(userId);

    if (creditsBalance <= 0) {
        return c.json({ error: "No credits remaining, Run /upgrade to add more credits." }, 402);
    }
    await next();
  } catch{
    return c.json({ error: "Unable to verify credits balance right now."},503);
  }  
})