/**
 * FaceAttend API server.
 * - Menyajikan REST API + static dashboard/kiosk/mobile (web/dist)
 * - Auth JWT (user) & device token (kiosk)
 * - Rate limiting, CORS, audit, SSE
 */
import { config, UPLOAD_DIR, WEB_DIST } from "./config.ts";
import { get, migrate, update } from "./db/index.ts";
import { Router, HttpError, clientIp, json, type AuthUser, type Ctx, type DeviceAuth } from "./lib/http.ts";
import { sha256, verifyJwt } from "./lib/crypto.ts";
import { rateLimit } from "./lib/ratelimit.ts";
import { resolveUser } from "./routes/auth.ts";
import { authRoutes } from "./routes/auth.ts";
import { employeeRoutes } from "./routes/employees.ts";
import { enrollmentRoutes } from "./routes/enrollment.ts";
import { attendanceRoutes } from "./routes/attendance.ts";
import { kioskRoutes } from "./routes/kiosk.ts";
import { syncRoutes } from "./routes/sync.ts";
import { deviceRoutes } from "./routes/devices.ts";
import { shiftRoutes } from "./routes/shifts.ts";
import { locationRoutes } from "./routes/locations.ts";
import { leaveRoutes } from "./routes/leaves.ts";
import { dashboardRoutes } from "./routes/dashboard.ts";
import { reportRoutes } from "./routes/reports.ts";
import { adminRoutes } from "./routes/admin.ts";
import { notificationRoutes } from "./routes/notifications.ts";
import { holidayRoutes } from "./routes/holidays.ts";
import { privacyRoutes } from "./routes/privacy.ts";
import { userRoutes } from "./routes/users.ts";
import { seed } from "./db/seed.ts";
import { startRetentionJob } from "./jobs/retention.ts";
import { existsSync, statSync } from "node:fs";
import { join, resolve, extname, normalize } from "node:path";

migrate();
if (!get("SELECT id FROM users LIMIT 1")) {
  console.log("[faceattend] database kosong - menjalankan seed data demo...");
  await seed();
}
startRetentionJob();

const router = new Router();
for (const r of [
  authRoutes, employeeRoutes, enrollmentRoutes, attendanceRoutes, kioskRoutes, syncRoutes,
  deviceRoutes, shiftRoutes, locationRoutes, leaveRoutes, dashboardRoutes, reportRoutes,
  adminRoutes, notificationRoutes, holidayRoutes, privacyRoutes, userRoutes,
]) {
  router.routes.push(...r.routes);
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
  "access-control-allow-headers": "content-type, authorization, x-device-token, x-signature",
  "access-control-max-age": "86400",
};

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png",
  ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon",
  ".woff2": "font/woff2", ".woff": "font/woff", ".map": "application/json", ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm", ".csv": "text/csv; charset=utf-8", ".pdf": "application/pdf",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", ".zip": "application/zip",
};

function safeJoin(root: string, target: string): string | null {
  const p = resolve(root, "." + normalize("/" + target));
  if (!p.startsWith(resolve(root))) return null;
  return p;
}

function serveStatic(root: string, pathname: string, cache = false): Response | null {
  const filePath = safeJoin(root, decodeURIComponent(pathname));
  if (!filePath || !existsSync(filePath)) return null;
  const st = statSync(filePath);
  if (st.isDirectory()) return null;
  const ext = extname(filePath).toLowerCase();
  return new Response(Bun.file(filePath), {
    headers: {
      "content-type": MIME[ext] ?? "application/octet-stream",
      "cache-control": cache ? "public, max-age=31536000, immutable" : "no-cache",
      "content-length": String(st.size),
    },
  });
}

async function resolveAuth(req: Request): Promise<{ user: AuthUser | null; device: DeviceAuth | null }> {
  let user: AuthUser | null = null;
  let device: DeviceAuth | null = null;
  const auth = req.headers.get("authorization");
  if (auth?.startsWith("Bearer ")) {
    const payload = verifyJwt(auth.slice(7));
    if (payload && payload.typ === "access") {
      const u = resolveUser(payload.sub);
      if (u) user = { id: u.id, email: u.email, role: u.role, employeeId: u.employee_id ?? null, name: u.employee_name ?? u.email };
    }
  }
  const dt = req.headers.get("x-device-token");
  if (dt) {
    const row = get<any>("SELECT * FROM devices WHERE token_hash = ? AND status = 'active'", sha256(dt));
    if (row) {
      device = { deviceId: row.id, name: row.name, locationId: row.location_id ?? null, type: row.type };
      try { update("devices", row.id, { last_seen_at: new Date().toISOString() }); } catch { /* abaikan */ }
    }
  }
  return { user, device };
}

export const server = Bun.serve({
  port: config.port,
  hostname: config.host,
  idleTimeout: 120,
  async fetch(req, srv) {
    const url = new URL(req.url);
    const pathname = url.pathname;

    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });

    // Static uploads
    if (pathname.startsWith("/uploads/")) {
      const res = serveStatic(UPLOAD_DIR, pathname.slice("/uploads".length));
      return res ?? json({ error: "File tidak ditemukan" }, 404, CORS);
    }

    // SPA / aset dashboard, kiosk, mobile
    if (!pathname.startsWith("/api/")) {
      const isAsset = pathname.startsWith("/assets/") || pathname.startsWith("/vendor/") || pathname.startsWith("/models/");
      const res = serveStatic(WEB_DIST, pathname === "/" ? "/index.html" : pathname, isAsset);
      if (res) return res;
      const index = serveStatic(WEB_DIST, "/index.html");
      return index ?? json({ error: "Dashboard belum di-build. Jalankan: bun run build" }, 503, CORS);
    }

    const started = Date.now();
    const matched = router.match(req.method, pathname);
    if (!matched) {
      return json({ error: "Endpoint tidak ditemukan", code: "not_found" }, 404, CORS);
    }
    const { route, params } = matched;
    const opts = route.opts;
    const ip = clientIp(req, srv);

    try {
      // Rate limit
      if (!config.rateLimitDisabled) {
        const limit = opts.rate ?? 300;
        const key = `${ip}:${pathname.startsWith("/api/auth") ? "auth" : pathname.split("/").slice(0, 4).join("/")}`;
        const rl = rateLimit(key, limit);
        if (!rl.ok) throw new HttpError(429, `Terlalu banyak permintaan. Coba lagi dalam ${rl.retryAfterSec} detik.`, "rate_limited");
      }

      const { user, device } = await resolveAuth(req);
      const authMode = opts.auth ?? "user";
      if (authMode === "user" && !user) throw new HttpError(401, "Autentikasi diperlukan (Bearer token).", "unauthorized");
      if (authMode === "device" && !device) throw new HttpError(401, "Device token kiosk tidak valid.", "unauthorized");
      if (authMode === "user-or-device" && !user && !device) throw new HttpError(401, "Autentikasi diperlukan.", "unauthorized");
      if (opts.roles?.length && user && !opts.roles.includes(user.role)) throw new HttpError(403, "Anda tidak memiliki akses untuk aksi ini.", "forbidden");

      let rawCache: string | null = null;
      let bodyCache: any = null;
      const ctx: Ctx = {
        req, url, method: req.method, params,
        query: url.searchParams, headers: req.headers, ip,
        user, device,
        raw: async () => {
          if (rawCache === null) rawCache = await req.text();
          return rawCache;
        },
        body: async <T = any>() => {
          if (bodyCache !== null) return bodyCache as T;
          if (rawCache === null) rawCache = await req.text();
          if (!rawCache) { bodyCache = {}; return bodyCache as T; }
          try { bodyCache = JSON.parse(rawCache); } catch { throw new HttpError(400, "Body JSON tidak valid.", "invalid_json"); }
          return bodyCache as T;
        },
        json: (data: unknown, status = 200, headers: Record<string, string> = {}) => json(data, status, { ...CORS, ...headers }),
        error: (status: number, message: string, code = "error", extra?: any) => json({ error: message, code, ...(extra ?? {}) }, status, CORS),
        state: {},
      };
      const result = await route.handler(ctx);
      const response = result instanceof Response ? result : json(result, 200, CORS);
      if (pathname !== "/api/events") {
        console.log(`${req.method} ${pathname} ${response.status} ${Date.now() - started}ms`);
      }
      return response;
    } catch (err: any) {
      if (err instanceof HttpError) {
        return json({ error: err.message, code: err.code, ...(err.extra ?? {}) }, err.status, CORS);
      }
      console.error(`[error] ${req.method} ${pathname}:`, err);
      return json({ error: "Terjadi kesalahan internal. Hubungi administrator.", code: "internal_error" }, 500, CORS);
    }
  },
});

console.log(`
  ███████╗ █████╗  ██████╗███████╗ █████╗ ████████╗████████╗███████╗███╗   ██╗██████╗
  ██╔════╝██╔══██╗██╔════╝██╔════╝██╔══██╗╚══██╔══╝╚══██╔══╝██╔════╝████╗  ██║██╔══██╗
  █████╗  ███████║██║     █████╗  ███████║   ██║      ██║   █████╗  ██╔██╗ ██║██║  ██║
  ██╔══╝  ██╔══██║██║     ██╔══╝  ██╔══██║   ██║      ██║   ██╔══╝  ██║╚██╗██║██║  ██║
  ██║     ██║  ██║╚██████╗███████╗██║  ██║   ██║      ██║   ███████╗██║ ╚████║██████╔╝
  ╚═╝     ╚═╝  ╚═╝ ╚═════╝╚══════╝╚═╝  ╚═╝   ╚═╝      ╚═╝   ╚══════╝╚═╝  ╚═══╝╚═════╝
  FaceAttend server berjalan di http://localhost:${config.port}
  Dashboard  : http://localhost:${config.port}/
  Kiosk      : http://localhost:${config.port}/#/kiosk
  Absen saya : http://localhost:${config.port}/#/attend
  Akun demo  : superadmin@demo.local / demo1234 (lihat README untuk daftar lengkap)
`);
