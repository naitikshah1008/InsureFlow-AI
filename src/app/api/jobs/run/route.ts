import { runJobs } from "@/server/worker";

/**
 * Runs due jobs when nobody is using the site. Call it on a schedule with
 * `Authorization: Bearer $CRON_SECRET` (Vercel Cron sends that header itself).
 */
export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  return Response.json({ ran: await runJobs({ limit: 20 }) });
}
