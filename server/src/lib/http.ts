/** Router HTTP minimalis + error handling + helper request/response. */
export type Role = "employee" | "security" | "manager" | "hrd" | "superadmin";

export type AuthUser = { id: number; email: string; role: Role; employeeId: number | null; name: string; mfaPending?: boolean };
export type DeviceAuth = { deviceId: number; name: string; locationId: number | null; type: string };

export class HttpError extends Error {
  status: number;
  code: string;
  extra?: any;
  constructor(status: number, message: string, code = "error", extra?: any) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export type Ctx = {
  req: Request;
  url: URL;
  method: string;
  params: Record<string, string>;
  query: URLSearchParams;
  headers: Headers;
  ip: string;
  user: AuthUser | null;
  device: DeviceAuth | null;
  body: <T = any>() => Promise<T>;
  raw: () => Promise<string>;
  json: (data: unknown, status?: number, headers?: Record<string, string>) => Response;
  error: (status: number, message: string, code?: string, extra?: any) => Response;
  state: Record<string, any>;
};

export type RouteOpts = {
  auth?: "none" | "user" | "device" | "user-or-device";
  roles?: Role[];
  rate?: number;
};

type Handler = (ctx: Ctx) => Promise<Response | unknown> | Response | unknown;
type Route = { method: string; segments: string[]; handler: Handler; opts: RouteOpts };

export class Router {
  routes: Route[] = [];

  add(method: string, path: string, handler: Handler, opts: RouteOpts = {}) {
    this.routes.push({ method, segments: path.split("/").filter(Boolean), handler, opts });
    return this;
  }
  get(p: string, h: Handler, o?: RouteOpts) { return this.add("GET", p, h, o); }
  post(p: string, h: Handler, o?: RouteOpts) { return this.add("POST", p, h, o); }
  put(p: string, h: Handler, o?: RouteOpts) { return this.add("PUT", p, h, o); }
  patch(p: string, h: Handler, o?: RouteOpts) { return this.add("PATCH", p, h, o); }
  delete(p: string, h: Handler, o?: RouteOpts) { return this.add("DELETE", p, h, o); }

  match(method: string, pathname: string): { route: Route; params: Record<string, string> } | null {
    const segs = pathname.split("/").filter(Boolean);
    let methodMismatch = false;
    for (const route of this.routes) {
      if (route.segments.length !== segs.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < segs.length; i++) {
        const pat = route.segments[i];
        if (pat.startsWith(":")) params[pat.slice(1)] = decodeURIComponent(segs[i]);
        else if (pat !== segs[i]) { ok = false; break; }
      }
      if (!ok) continue;
      if (route.method !== method) { methodMismatch = true; continue; }
      return { route, params };
    }
    return methodMismatch ? { route: { method, segments: [], handler: () => { throw new HttpError(405, "Method tidak diizinkan", "method_not_allowed"); }, opts: {} }, params: {} } : null;
  }
}

export function json(data: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });
}

export function requireFields<T extends Record<string, any>>(body: T, fields: string[]) {
  const missing = fields.filter((f) => body?.[f] === undefined || body[f] === null || body[f] === "");
  if (missing.length) throw new HttpError(422, `Field wajib: ${missing.join(", ")}`, "validation_error", { missing });
}

export function intParam(v: string | null | undefined, fallback?: number): number {
  if (v === null || v === undefined || v === "") {
    if (fallback !== undefined) return fallback;
    throw new HttpError(422, "Parameter angka tidak valid", "validation_error");
  }
  const n = Number(v);
  if (!Number.isFinite(n)) throw new HttpError(422, "Parameter angka tidak valid", "validation_error");
  return n;
}

export function paginate(query: URLSearchParams, defaults = { page: 1, limit: 25, max: 200 }) {
  const page = Math.max(1, intParam(query.get("page"), defaults.page));
  const limit = Math.min(defaults.max, Math.max(1, intParam(query.get("limit"), defaults.limit)));
  return { page, limit, offset: (page - 1) * limit };
}

export function clientIp(req: Request, server?: any): string {
  // Hanya percayai X-Forwarded-For bila memang berjalan di belakang reverse proxy.
  if (process.env.TRUST_PROXY === "1") {
    const fwd = req.headers.get("x-forwarded-for");
    if (fwd) return fwd.split(",")[0].trim();
  }
  try { return server?.requestIP?.(req)?.address ?? "127.0.0.1"; } catch { return "127.0.0.1"; }
}
