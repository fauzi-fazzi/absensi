/** Audit log append-only (FR-DSH-12, NFR-SEC-09). */
import { insert } from "../db/index.ts";

export function audit(params: {
  actorUserId?: number | null;
  actorName?: string | null;
  actorType?: "user" | "device" | "system";
  action: string;
  objectType?: string;
  objectId?: string | number | null;
  detail?: unknown;
  ip?: string;
  userAgent?: string;
}) {
  try {
    insert("audit_logs", {
      actor_user_id: params.actorUserId ?? null,
      actor_name: params.actorName ?? params.actorType ?? "system",
      actor_type: params.actorType ?? "user",
      action: params.action,
      object_type: params.objectType ?? null,
      object_id: params.objectId != null ? String(params.objectId) : null,
      detail: params.detail != null ? (typeof params.detail === "string" ? params.detail : JSON.stringify(params.detail)) : null,
      ip: params.ip ?? null,
      user_agent: params.userAgent ?? null,
    });
  } catch (e) {
    console.error("[audit] gagal menulis audit log:", e);
  }
}
