/**
 * Penyimpanan lokal kiosk: cache template terenkripsi + antrean absensi offline (FR-OFF-01/03/10).
 * Kunci enkripsi diturunkan dari signing secret perangkat (PBKDF2 -> AES-256-GCM).
 * Catatan: di kiosk Android native, signing secret dibungkus Android Keystore; di browser
 * (PWA) ini adalah lapisan enkripsi at-rest terbaik yang tersedia.
 */
export type TemplatePayload = {
  employee_id: number; name: string; department_name?: string | null; photo_url?: string | null;
  model_version?: string; embedding: string; // base64 float32
};
export type QueueItem = {
  idempotency_key: string;
  employee_id: number;
  employee_name?: string;
  type: "in" | "out";
  event_time: string;
  match_score?: number | null;
  liveness_score?: number | null;
  liveness_mode?: string | null;
  lat?: number | null;
  lng?: number | null;
  gps_accuracy?: number | null;
  monotonic_offset?: number | null;
  created_at: string;
  attempts: number;
  last_error?: string | null;
};

const DB_NAME = "faceattend-kiosk";
const DB_VERSION = 1;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("kv")) db.createObjectStore("kv");
      if (!db.objectStoreNames.contains("templates")) db.createObjectStore("templates", { keyPath: "employee_id" });
      if (!db.objectStoreNames.contains("queue")) db.createObjectStore("queue", { keyPath: "idempotency_key" });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function withStore<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest | null): Promise<T | null> {
  const db = await openDb();
  try {
    return await new Promise<T | null>((resolve, reject) => {
      const tx = db.transaction(store, mode);
      const s = tx.objectStore(store);
      const request = fn(s);
      tx.oncomplete = () => resolve(null);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
      if (request) {
        request.onsuccess = () => { /* hasil via tx */ };
      }
    });
  } finally {
    db.close();
  }
}

/* --------------------------------- KV ------------------------------------ */

export async function kvSet(key: string, value: any): Promise<void> { await withStore("kv", "readwrite", (s) => s.put(value, key)); }
export async function kvGet<T = any>(key: string): Promise<T | null> {
  const db = await openDb();
  try { return await reqToPromise(db.transaction("kv").objectStore("kv").get(key)) ?? null; }
  finally { db.close(); }
}
export async function kvDel(key: string): Promise<void> { await withStore("kv", "readwrite", (s) => s.delete(key)); }

/* ------------------------------- Crypto ---------------------------------- */

const keyCache = new Map<string, CryptoKey>();

async function deriveKey(secret: string): Promise<CryptoKey> {
  let key = keyCache.get(secret);
  if (key) return key;
  const enc = new TextEncoder();
  const base = await crypto.subtle.importKey("raw", enc.encode(secret), "PBKDF2", false, ["deriveKey"]);
  key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: enc.encode("faceattend-kiosk-v1"), iterations: 120_000, hash: "SHA-256" },
    base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"],
  );
  keyCache.set(secret, key);
  return key;
}

export async function encryptBytes(secret: string, data: Uint8Array): Promise<ArrayBuffer> {
  const key = await deriveKey(secret);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data as unknown as BufferSource);
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv, 0);
  out.set(new Uint8Array(ct), 12);
  return out.buffer;
}

export async function decryptBytes(secret: string, data: ArrayBuffer): Promise<Uint8Array> {
  const key = await deriveKey(secret);
  const bytes = new Uint8Array(data);
  const iv = bytes.slice(0, 12);
  const ct = bytes.slice(12);
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ct as unknown as BufferSource);
  return new Uint8Array(pt);
}

export async function signHmac(secret: string, payload: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/* ------------------------------ Templates -------------------------------- */

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export async function saveTemplateCache(secret: string, templates: TemplatePayload[]): Promise<number> {
  const db = await openDb();
  try {
    const tx = db.transaction("templates", "readwrite");
    const store = tx.objectStore("templates");
    for (const t of templates) {
      if (!t.embedding) continue;
      const encrypted = await encryptBytes(secret, b64ToBytes(t.embedding));
      store.put({
        employee_id: t.employee_id, name: t.name, department_name: t.department_name ?? null,
        photo_url: t.photo_url ?? null, model_version: t.model_version ?? null, data: encrypted,
      });
    }
    await new Promise<void>((resolve, reject) => { tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); });
    return templates.length;
  } finally { db.close(); }
}

export async function loadTemplateCache(secret: string): Promise<{ employee_id: number; name: string; department_name: string | null; photo_url: string | null; embedding: Float32Array }[]> {
  const db = await openDb();
  try {
    const rows: any[] = await reqToPromise(db.transaction("templates").objectStore("templates").getAll());
    const out = [];
    for (const r of rows) {
      try {
        const bytes = await decryptBytes(secret, r.data);
        out.push({
          employee_id: r.employee_id, name: r.name, department_name: r.department_name, photo_url: r.photo_url,
          embedding: new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.byteLength / 4)),
        });
      } catch { /* template korup -> abaikan */ }
    }
    return out;
  } finally { db.close(); }
}

export async function removeTemplates(ids: number[]): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction("templates", "readwrite");
    const s = tx.objectStore("templates");
    for (const id of ids) s.delete(id);
    await new Promise<void>((resolve) => { tx.oncomplete = () => resolve(); });
  } finally { db.close(); }
}

export async function clearTemplates(): Promise<void> { await withStore("templates", "readwrite", (s) => s.clear()); }

/* -------------------------------- Queue ---------------------------------- */

export async function enqueue(item: QueueItem): Promise<void> {
  await withStore("queue", "readwrite", (s) => s.put(item));
}
export async function listQueue(): Promise<QueueItem[]> {
  const db = await openDb();
  try {
    const rows: QueueItem[] = await reqToPromise(db.transaction("queue").objectStore("queue").getAll());
    return rows.sort((a, b) => a.event_time.localeCompare(b.event_time));
  } finally { db.close(); }
}
export async function queueCount(): Promise<number> {
  const db = await openDb();
  try { return await reqToPromise(db.transaction("queue").objectStore("queue").count()); }
  finally { db.close(); }
}
export async function removeQueue(keys: string[]): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction("queue", "readwrite");
    const s = tx.objectStore("queue");
    for (const k of keys) s.delete(k);
    await new Promise<void>((resolve) => { tx.oncomplete = () => resolve(); });
  } finally { db.close(); }
}
export async function updateQueueItem(item: QueueItem): Promise<void> { await enqueue(item); }

export async function wipeAll(): Promise<void> {
  const db = await openDb();
  try {
    const tx = db.transaction(["kv", "templates", "queue"], "readwrite");
    tx.objectStore("kv").clear();
    tx.objectStore("templates").clear();
    tx.objectStore("queue").clear();
    await new Promise<void>((resolve) => { tx.oncomplete = () => resolve(); });
  } finally { db.close(); }
}

/* ------------------------------ Sinkronisasi ------------------------------ */

export async function syncPending(
  deviceToken: string,
  secret: string,
  opts: { batchSize?: number; serverTime?: string } = {},
): Promise<{ sent: number; accepted: number; rejected: number; remaining: number; results: any[] }> {
  const queue = await listQueue();
  if (!queue.length) return { sent: 0, accepted: 0, rejected: 0, remaining: 0, results: [] };
  const batch = queue.slice(0, opts.batchSize ?? 100);
  const body = {
    batch_id: `batch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    sent_at: new Date().toISOString(),
    logs: batch.map((q) => ({
      idempotency_key: q.idempotency_key, employee_id: q.employee_id, type: q.type,
      event_time: q.event_time, match_score: q.match_score ?? null, liveness_score: q.liveness_score ?? null,
      liveness_mode: q.liveness_mode ?? null, lat: q.lat ?? null, lng: q.lng ?? null,
      gps_accuracy: q.gps_accuracy ?? null, monotonic_offset: q.monotonic_offset ?? null,
    })),
  };
  const payload = JSON.stringify(body);
  const signature = await signHmac(secret, payload);
  const res = await fetch("/api/sync/attendance", {
    method: "POST",
    headers: { "content-type": "application/json", "x-device-token": deviceToken, "x-signature": signature },
    body: payload,
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Sinkronisasi gagal (${res.status}): ${text.slice(0, 200)}`);
  }
  const data = await res.json();
  const results: any[] = data.results ?? [];
  const removable = results.filter((r) => r.ok || !["network"].includes(r.reason)).map((r) => r.idempotency_key);
  await removeQueue(removable);
  const remaining = (await listQueue()).length;
  return { sent: batch.length, accepted: results.filter((r) => r.ok).length, rejected: results.filter((r) => !r.ok).length, remaining, results };
}
