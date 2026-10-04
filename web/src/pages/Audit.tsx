/** Audit log read-only & append-only (FR-DSH-12, NFR-SEC-09). */
import React, { useCallback, useEffect, useState } from "react";
import { api, errMsg } from "../lib/api";
import { Badge, Card, EmptyState, Field, PageHeader, Pagination, Spinner } from "../components/ui";
import { fmtDateTime, todayLocal } from "../lib/format";

type AuditRow = {
  id: number; created_at: string; actor_name: string | null; actor_type: string | null;
  action: string; object_type: string | null; object_id: string | null; detail: string | null; ip: string | null;
};

const OBJECT_TYPES = [
  "employee", "device", "settings", "leave_request", "shift", "shift_assignment", "location",
  "holiday", "department", "report", "export_job", "field_assignment", "data_request",
];

function daysAgo(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function prettyDetail(detail: string | null): string {
  if (!detail) return "-";
  try {
    return JSON.stringify(JSON.parse(detail), null, 2);
  } catch {
    return detail;
  }
}

export function AuditPage() {
  const [action, setAction] = useState("");
  const [actor, setActor] = useState("");
  const [objectType, setObjectType] = useState("");
  const [from, setFrom] = useState(daysAgo(7));
  const [to, setTo] = useState(todayLocal());
  const [page, setPage] = useState(1);
  const [limit] = useState(50);
  const [items, setItems] = useState<AuditRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [expanded, setExpanded] = useState<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
      if (action) qs.set("action", action);
      if (actor) qs.set("actor", actor);
      if (objectType) qs.set("object_type", objectType);
      if (from) qs.set("from", from);
      if (to) qs.set("to", to);
      const data = await api<{ items: AuditRow[]; total: number }>(`/api/audit?${qs.toString()}`);
      setItems(data.items);
      setTotal(data.total);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [page, limit, action, actor, objectType, from, to]);

  useEffect(() => { load(); }, [load]);

  return (
    <div>
      <PageHeader title="Audit Log" subtitle="Jejak audit sistem. Catatan bersifat read-only dan append-only." />

      <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs text-amber-700">
        Audit log tidak dapat diubah atau dihapus. Gunakan filter untuk menelusuri aktivitas.
      </div>

      <Card className="card-pad mb-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <Field label="Aksi"><input className="input" placeholder="mis. employee.created" value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} /></Field>
          <Field label="Aktor"><input className="input" placeholder="Nama aktor..." value={actor} onChange={(e) => { setActor(e.target.value); setPage(1); }} /></Field>
          <Field label="Objek">
            <select className="input" value={objectType} onChange={(e) => { setObjectType(e.target.value); setPage(1); }}>
              <option value="">Semua objek</option>
              {OBJECT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </Field>
          <Field label="Dari"><input className="input" type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} /></Field>
          <Field label="Sampai"><input className="input" type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} /></Field>
        </div>
      </Card>

      {error && <div className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <Spinner label="Memuat audit log..." />
          ) : items.length === 0 ? (
            <EmptyState title="Tidak ada catatan" description="Tidak ada aktivitas pada filter ini." />
          ) : (
            <table className="w-full min-w-[900px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Waktu</th>
                  <th className="th">Aktor</th>
                  <th className="th">Aksi</th>
                  <th className="th">Objek</th>
                  <th className="th">IP</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((row) => (
                  <React.Fragment key={row.id}>
                    <tr
                      className="cursor-pointer hover:bg-slate-50/70"
                      onClick={() => setExpanded(expanded === row.id ? null : row.id)}
                    >
                      <td className="td whitespace-nowrap">{fmtDateTime(row.created_at)}</td>
                      <td className="td">
                        <div className="font-medium">{row.actor_name ?? "Sistem"}</div>
                        {row.actor_type && <Badge className="bg-slate-100 text-slate-600">{row.actor_type}</Badge>}
                      </td>
                      <td className="td font-mono text-xs">{row.action}</td>
                      <td className="td text-xs">{row.object_type ? `${row.object_type}#${row.object_id ?? "-"}` : "-"}</td>
                      <td className="td text-xs text-slate-500">{row.ip ?? "-"}</td>
                    </tr>
                    {expanded === row.id && (
                      <tr className="bg-slate-50/80">
                        <td colSpan={5} className="px-3 py-3">
                          <div className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-400">Detail</div>
                          <pre className="max-h-64 overflow-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">{prettyDetail(row.detail)}</pre>
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="px-3">
          <Pagination page={page} limit={limit} total={total} onPage={setPage} />
        </div>
      </Card>
    </div>
  );
}
