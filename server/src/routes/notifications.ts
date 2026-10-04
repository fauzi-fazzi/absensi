/** Notifikasi in-app (FR-DSH-11). */
import { Router } from "../lib/http.ts";
import { all, get, run } from "../db/index.ts";

export const notificationRoutes = new Router();

notificationRoutes.get("/api/notifications", async (ctx) => {
  const unreadOnly = ctx.query.get("unread") === "1";
  const limit = Math.min(100, Number(ctx.query.get("limit") || 30));
  const rows = all<any>(
    `SELECT * FROM notifications WHERE user_id = ? ${unreadOnly ? "AND is_read = 0" : ""} ORDER BY created_at DESC LIMIT ?`,
    ctx.user!.id, limit);
  const unread = get<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND is_read = 0", ctx.user!.id)?.n ?? 0;
  return ctx.json({ items: rows, unread });
}, { auth: "user" });

notificationRoutes.post("/api/notifications/read", async (ctx) => {
  const body = await ctx.body().catch(() => ({} as any));
  if (Array.isArray(body?.ids) && body.ids.length) {
    run(`UPDATE notifications SET is_read = 1 WHERE user_id = ? AND id IN (${body.ids.map(() => "?").join(",")})`, ctx.user!.id, ...body.ids.map(Number));
  } else {
    run("UPDATE notifications SET is_read = 1 WHERE user_id = ?", ctx.user!.id);
  }
  const unread = get<{ n: number }>("SELECT COUNT(*) n FROM notifications WHERE user_id = ? AND is_read = 0", ctx.user!.id)?.n ?? 0;
  return ctx.json({ ok: true, unread });
}, { auth: "user" });
