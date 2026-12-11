/** Manajemen izin/cuti: daftar pengajuan & persetujuan multi-level (FR-LVE). */
import { useCallback, useEffect, useState } from "react";
import { api, downloadApiFile, errMsg, type Employee, type LeaveRequest } from "../lib/api";
import { useToast } from "../lib/router";
import { can, useAuth } from "../lib/auth";
import {
  Avatar, Badge, Card, EmptyState, Field, Modal, PageHeader, Pagination, Spinner, Tabs,
} from "../components/ui";
import { fmtDate, fmtDateTime } from "../lib/format";

type LeaveItem = LeaveRequest & { manager_id?: number | null };
type Approval = {
  id: number; level: number; approver_name: string | null; action: string; comment: string | null; acted_at: string;
};

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  pending_l1: { label: "Menunggu Atasan", cls: "bg-amber-100 text-amber-700" },
  pending_security: { label: "Menunggu Security", cls: "bg-indigo-100 text-indigo-700" },
  pending_hrd: { label: "Menunggu HRD", cls: "bg-sky-100 text-sky-700" },
  approved: { label: "Disetujui", cls: "bg-emerald-100 text-emerald-700" },
  rejected: { label: "Ditolak", cls: "bg-red-100 text-red-700" },
  cancelled: { label: "Dibatalkan", cls: "bg-slate-100 text-slate-600" },
};

const ACTION_BADGE: Record<string, { label: string; cls: string }> = {
  approved: { label: "Disetujui", cls: "bg-emerald-100 text-emerald-700" },
  rejected: { label: "Ditolak", cls: "bg-red-100 text-red-700" },
  forwarded: { label: "Diteruskan", cls: "bg-sky-100 text-sky-700" },
  cancelled: { label: "Dibatalkan", cls: "bg-slate-100 text-slate-600" },
};

const TABS = [
  { key: "pending", label: "Menunggu" },
  { key: "pending_l1", label: "Atasan" },
  { key: "pending_security", label: "Security" },
  { key: "pending_hrd", label: "HRD" },
  { key: "approved", label: "Disetujui" },
  { key: "rejected", label: "Ditolak" },
  { key: "cancelled", label: "Dibatalkan" },
  { key: "all", label: "Semua" },
];

export function LeavesPage() {
  const { user } = useAuth();
  const { toast } = useToast();

  const [tab, setTab] = useState("pending");
  const [type, setType] = useState("");
  const [page, setPage] = useState(1);
  const [limit] = useState(25);
  const [items, setItems] = useState<LeaveItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [detail, setDetail] = useState<{ item: LeaveItem; approvals: Approval[] } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [managerId, setManagerId] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [deciding, setDeciding] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
      if (tab === "pending") qs.set("status", "pending_l1,pending_security,pending_hrd");
      else if (tab !== "all") qs.set("status", tab);
      if (type) qs.set("type", type);
      const data = await api<{ items: LeaveItem[]; total: number }>(`/api/leaves?${qs.toString()}`);
      setItems(data.items);
      setTotal(data.total);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [page, limit, tab, type]);

  useEffect(() => { load(); }, [load]);

  const openDetail = async (leaveId: number) => {
    setDetailLoading(true);
    setDetail(null);
    setComment("");
    setManagerId(null);
    try {
      const data = await api<{ item: LeaveItem; approvals: Approval[] }>(`/api/leaves/${leaveId}`);
      setDetail(data);
      if (user?.role === "manager" && data.item.current_level === 1) {
        try {
          const emp = await api<{ employee: Employee }>(`/api/employees/${data.item.employee_id}`);
          setManagerId(emp.employee.manager_id ?? null);
        } catch {
          setManagerId(null);
        }
      }
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setDetailLoading(false);
    }
  };

  const isSelfRequest = !!detail && user?.employee_id != null && detail.item.employee_id === user.employee_id;
  const canDecide = !!detail && ["pending_l1", "pending_security", "pending_hrd"].includes(detail.item.status) &&
    !(isSelfRequest && user?.role !== "superadmin") &&
    (
      (detail.item.current_level === 1 && managerId != null && user?.employee_id === managerId) ||
      (detail.item.current_level === 2 && user?.role === "security" && detail.item.type !== "koreksi") ||
      can(user, "hrd")
    );

  const decide = async (action: "approve" | "reject") => {
    if (!detail) return;
    setDeciding(true);
    try {
      const data = await api<{ status: string; forwarded: string | null }>(`/api/leaves/${detail.item.id}/decide`, {
        method: "POST",
        body: { action, comment: comment || undefined },
      });
      toast(
        data.forwarded === "security" ? "Pengajuan diteruskan ke Security."
          : data.forwarded === "hrd" ? "Pengajuan diteruskan ke HRD."
            : action === "approve" ? "Pengajuan disetujui." : "Pengajuan ditolak.",
        action === "approve" ? "success" : "info",
      );
      setDetail(null);
      load();
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setDeciding(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Izin & Cuti"
        subtitle="Kelola pengajuan izin, tidak berangkat, cuti, sakit, dan koreksi absen."
        actions={can(user, "hrd") ? <a className="btn-secondary" href="#/permits">Surat Digital</a> : undefined}
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <Tabs tabs={TABS} active={tab} onChange={(k) => { setTab(k); setPage(1); }} />
        <select className="input !w-auto" value={type} onChange={(e) => { setType(e.target.value); setPage(1); }}>
          <option value="">Semua jenis</option>
          <option value="izin">Izin</option>
          <option value="tidak_berangkat">Tidak Berangkat</option>
          <option value="cuti">Cuti</option>
          <option value="sakit">Sakit</option>
          <option value="koreksi">Koreksi Absen</option>
        </select>
      </div>

      {error && <div className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <Spinner label="Memuat pengajuan..." />
          ) : items.length === 0 ? (
            <EmptyState title="Tidak ada pengajuan" description="Tidak ada pengajuan pada filter ini." />
          ) : (
            <table className="w-full min-w-[900px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Karyawan</th>
                  <th className="th">Jenis</th>
                  <th className="th">Tanggal</th>
                  <th className="th">Durasi</th>
                  <th className="th">Status</th>
                  <th className="th">Diajukan</th>
                  <th className="th text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((l) => {
                  const b = STATUS_BADGE[l.status] ?? { label: l.status, cls: "bg-slate-100 text-slate-600" };
                  return (
                    <tr key={l.id} className="hover:bg-slate-50/70">
                      <td className="td">
                        <div className="flex items-center gap-2.5">
                          <Avatar name={l.employee_name} src={l.photo_url} size={32} />
                          <div>
                            <div className="font-medium text-slate-800">{l.employee_name}</div>
                            <div className="font-mono text-xs text-slate-400">{l.nip}</div>
                          </div>
                        </div>
                      </td>
                      <td className="td">{l.type_label}</td>
                      <td className="td whitespace-nowrap">{fmtDate(l.start_date)} – {fmtDate(l.end_date)}</td>
                      <td className="td">{l.duration_label ?? `${l.days} hari`}</td>
                      <td className="td"><Badge className={b.cls}>{b.label}</Badge></td>
                      <td className="td text-xs text-slate-500">{fmtDateTime(l.created_at)}</td>
                      <td className="td text-right">
                        <button className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => openDetail(l.id)}>Detail</button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
        <div className="px-3">
          <Pagination page={page} limit={limit} total={total} onPage={setPage} />
        </div>
      </Card>

      <Modal
        open={detailLoading || !!detail}
        onClose={() => setDetail(null)}
        title="Detail Pengajuan"
        wide
      >
        {detailLoading || !detail ? (
          <Spinner label="Memuat detail..." />
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-slate-900">{detail.item.employee_name}</h3>
              <Badge className={(STATUS_BADGE[detail.item.status] ?? { cls: "bg-slate-100 text-slate-600" }).cls}>
                {(STATUS_BADGE[detail.item.status] ?? { label: detail.item.status }).label}
              </Badge>
            </div>

            <div className="grid gap-3 text-sm sm:grid-cols-2">
              <div><div className="text-xs text-slate-500">Jenis</div><div className="font-medium">{detail.item.type_label}</div></div>
              <div><div className="text-xs text-slate-500">Durasi</div><div className="font-medium">{detail.item.duration_label ?? `${detail.item.days} hari`}</div></div>
              <div><div className="text-xs text-slate-500">Mulai</div><div className="font-medium">{fmtDate(detail.item.start_date)}</div></div>
              <div><div className="text-xs text-slate-500">Selesai</div><div className="font-medium">{fmtDate(detail.item.end_date)}</div></div>
            </div>

            <div>
              <div className="text-xs text-slate-500">Alasan</div>
              <div className="mt-1 rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-700">{detail.item.reason}</div>
            </div>

            {detail.item.attachment_url && (
              <a href={detail.item.attachment_url} target="_blank" rel="noopener noreferrer" className="link text-sm">
                Lihat lampiran
              </a>
            )}

            {(detail.item as any).permit_code && (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                <div className="text-xs font-medium uppercase tracking-wide text-emerald-700">Surat Digital</div>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-emerald-900">{(detail.item as any).permit_code}</span>
                  <a className="btn-secondary !px-2.5 !py-1 text-xs" href={`#/verify/${encodeURIComponent((detail.item as any).permit_token ?? (detail.item as any).permit_code)}`} target="_blank" rel="noopener noreferrer">Buka</a>
                  <button
                    className="btn-secondary !px-2.5 !py-1 text-xs"
                    onClick={() => downloadApiFile(`/api/permits/${encodeURIComponent((detail.item as any).permit_code)}/letter.pdf`, `surat-${String((detail.item as any).permit_code).replace(/[^A-Za-z0-9]+/g, "-")}.pdf`)}
                  >
                    Unduh PDF
                  </button>
                </div>
              </div>
            )}

            <div>
              <div className="mb-2 text-xs font-medium uppercase tracking-wide text-slate-500">Riwayat Persetujuan</div>
              {detail.approvals.length === 0 ? (
                <div className="text-sm text-slate-400">Belum ada aksi persetujuan.</div>
              ) : (
                <ol className="space-y-2">
                  {detail.approvals.map((a) => {
                    const ab = ACTION_BADGE[a.action] ?? { label: a.action, cls: "bg-slate-100 text-slate-600" };
                    return (
                      <li key={a.id} className="rounded-lg border border-slate-200 px-3 py-2 text-sm">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge className="bg-slate-100 text-slate-600">Level {a.level}</Badge>
                          <Badge className={ab.cls}>{ab.label}</Badge>
                          <span className="font-medium text-slate-700">{a.approver_name ?? "Sistem"}</span>
                          <span className="text-xs text-slate-400">{fmtDateTime(a.acted_at)}</span>
                        </div>
                        {a.comment && <div className="mt-1 text-xs text-slate-500">{a.comment}</div>}
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>

            {canDecide && (
              <div className="rounded-lg border border-brand-100 bg-brand-50/60 p-3">
                <Field label="Komentar (opsional)">
                  <textarea className="input" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Tambahkan catatan persetujuan..." />
                </Field>
                <div className="mt-3 flex justify-end gap-2">
                  <button className="btn-danger" disabled={deciding} onClick={() => decide("reject")}>Tolak</button>
                  <button className="btn-primary" disabled={deciding} onClick={() => decide("approve")}>
                    {detail.item.type === "koreksi"
                      ? "Setujui"
                      : detail.item.current_level === 1
                        ? "Setujui & Teruskan ke Security"
                        : detail.item.current_level === 2
                          ? "Setujui (Security) & Teruskan ke HRD"
                          : "Setujui Final"}
                  </button>
                </div>
              </div>
            )}

            {!canDecide && ["pending_l1", "pending_security", "pending_hrd"].includes(detail.item.status) && (
              <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
                {isSelfRequest && user?.role !== "superadmin"
                  ? "Pemisahan tugas: Anda tidak dapat menyetujui pengajuan sendiri. Persetujuan dilanjutkan oleh atasan, Security, dan Super Admin."
                  : "Anda tidak memiliki wewenang untuk memutuskan pengajuan ini pada level saat ini."}
              </div>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}
