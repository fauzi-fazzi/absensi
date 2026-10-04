/** Manajemen perangkat kiosk: registrasi, monitoring, remote wipe (FR-DSH-10). */
import React, { useCallback, useEffect, useState } from "react";
import { api, errMsg } from "../lib/api";
import { useToast } from "../lib/router";
import { can, useAuth } from "../lib/auth";
import {
  Badge, Card, ConfirmButton, EmptyState, Field, Modal, PageHeader, Spinner, StatCard,
} from "../components/ui";
import { fmtRelative } from "../lib/format";

type Device = {
  id: number; name: string; type: string; location_id: number | null; location_name: string | null;
  status: string; app_version: string | null; last_seen_at: string | null; last_sync_at: string | null;
  pending_queue: number; camera_health: string | null; wipe_requested: boolean;
  template_version: number | null; created_at: string; online: boolean;
};
type LocationOption = { id: number; name: string; code: string };

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  pending: { label: "Menunggu", cls: "bg-amber-100 text-amber-700" },
  active: { label: "Aktif", cls: "bg-emerald-100 text-emerald-700" },
  revoked: { label: "Dicabut", cls: "bg-red-100 text-red-700" },
};

const CAMERA_BADGE: Record<string, string> = {
  ok: "bg-emerald-100 text-emerald-700",
  degraded: "bg-amber-100 text-amber-700",
  error: "bg-red-100 text-red-700",
};

export function DevicesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isHrd = can(user, "hrd");
  const isSuper = can(user, "superadmin");

  const [items, setItems] = useState<Device[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [codeInfo, setCodeInfo] = useState<{ code: string; title: string; expires: number } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api<{ items: Device[] }>("/api/devices");
      setItems(data.items);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (isSuper) api<{ items: LocationOption[] }>("/api/locations").then((d) => setLocations(d.items)).catch(() => {});
  }, [isSuper]);

  const regenerateCode = async (device: Device) => {
    try {
      const data = await api<{ code: string; expires_in_min: number }>(`/api/devices/${device.id}/code`, { method: "POST", body: {} });
      setCodeInfo({ code: data.code, title: device.name, expires: data.expires_in_min });
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  const setStatus = async (device: Device, status: "active" | "revoked") => {
    try {
      await api(`/api/devices/${device.id}`, { method: "PATCH", body: { status } });
      toast(status === "revoked" ? "Perangkat dicabut." : "Perangkat diaktifkan.", "success");
      load();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  const wipe = async (device: Device) => {
    try {
      const data = await api<{ message?: string }>(`/api/devices/${device.id}/wipe`, { method: "POST", body: {} });
      toast(data.message ?? "Permintaan wipe dikirim.", "success");
      load();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  const copyCode = async () => {
    if (!codeInfo) return;
    try {
      await navigator.clipboard.writeText(codeInfo.code);
      toast("Kode disalin.", "success");
    } catch {
      toast("Gagal menyalin. Salin manual.", "warning");
    }
  };

  if (!isHrd) {
    return (
      <div>
        <PageHeader title="Perangkat" />
        <Card className="card-pad"><EmptyState title="Akses ditolak" description="Halaman perangkat hanya untuk HRD dan Super Admin." /></Card>
      </div>
    );
  }

  const onlineCount = items.filter((d) => d.online).length;
  const queueTotal = items.reduce((a, d) => a + (d.pending_queue ?? 0), 0);

  return (
    <div>
      <PageHeader
        title="Perangkat Kiosk"
        subtitle={isSuper ? "Registrasi dan monitoring perangkat kiosk." : "Monitoring perangkat kiosk (hanya lihat)."}
        actions={isSuper ? <button className="btn-primary" onClick={() => setShowCreate(true)}>+ Perangkat Baru</button> : undefined}
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <StatCard label="Total Perangkat" value={items.length} />
        <StatCard label="Online" value={onlineCount} tone="success" hint="heartbeat < 90 detik" />
        <StatCard label="Antrean Offline" value={queueTotal} tone={queueTotal ? "warning" : "default"} hint="scan menunggu sinkron" />
      </div>

      {error && <div className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <Spinner label="Memuat perangkat..." />
          ) : items.length === 0 ? (
            <EmptyState title="Belum ada perangkat" description="Daftarkan kiosk baru untuk memulai absensi." />
          ) : (
            <table className="w-full min-w-[1000px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Nama</th>
                  <th className="th">Tipe</th>
                  <th className="th">Lokasi</th>
                  <th className="th">Status</th>
                  <th className="th">Online</th>
                  <th className="th">Terakhir Terlihat</th>
                  <th className="th">Antrean</th>
                  <th className="th">Kamera</th>
                  <th className="th">Versi</th>
                  {isSuper && <th className="th text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((d) => {
                  const sb = STATUS_BADGE[d.status] ?? { label: d.status, cls: "bg-slate-100 text-slate-600" };
                  return (
                    <tr key={d.id} className="hover:bg-slate-50/70">
                      <td className="td">
                        <div className="font-medium text-slate-800">{d.name}</div>
                        {d.wipe_requested && <Badge className="bg-red-100 text-red-700">Wipe diminta</Badge>}
                      </td>
                      <td className="td">{d.type === "mobile" ? "Mobile" : "Kiosk"}</td>
                      <td className="td">{d.location_name ?? "-"}</td>
                      <td className="td"><Badge className={sb.cls}>{sb.label}</Badge></td>
                      <td className="td">
                        <span className="inline-flex items-center gap-1.5 text-xs">
                          <span className={`inline-block h-2 w-2 rounded-full ${d.online ? "bg-emerald-500" : "bg-slate-300"}`} />
                          {d.online ? "Online" : "Offline"}
                        </span>
                      </td>
                      <td className="td text-xs">{fmtRelative(d.last_seen_at)}</td>
                      <td className="td">{d.pending_queue ?? 0}</td>
                      <td className="td">
                        {d.camera_health ? (
                          <Badge className={CAMERA_BADGE[d.camera_health] ?? "bg-slate-100 text-slate-600"}>{d.camera_health}</Badge>
                        ) : "-"}
                      </td>
                      <td className="td text-xs">{d.app_version ?? "-"}</td>
                      {isSuper && (
                        <td className="td">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            <button className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => regenerateCode(d)}>Kode Baru</button>
                            {d.status === "active" && (
                              <ConfirmButton className="btn-secondary !px-2.5 !py-1 text-xs !text-red-600" message="Cabut" onConfirm={() => setStatus(d, "revoked")}>
                                Cabut
                              </ConfirmButton>
                            )}
                            {d.status !== "active" && (
                              <button className="btn-secondary !px-2.5 !py-1 text-xs !text-emerald-600" onClick={() => setStatus(d, "active")}>Aktifkan</button>
                            )}
                            <ConfirmButton className="btn-secondary !px-2.5 !py-1 text-xs !text-red-600" message="Wipe" onConfirm={() => wipe(d)}>
                              Remote Wipe
                            </ConfirmButton>
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Perangkat Baru">
        <CreateDeviceForm
          locations={locations}
          onCancel={() => setShowCreate(false)}
          onSaved={(code, name, expires) => {
            setShowCreate(false);
            load();
            setCodeInfo({ code, title: name, expires });
          }}
        />
      </Modal>

      <Modal open={!!codeInfo} onClose={() => setCodeInfo(null)} title="Kode Registrasi Perangkat">
        <div className="space-y-3 text-center">
          <p className="text-sm text-slate-600">
            Masukkan kode berikut pada aplikasi kiosk <span className="font-medium text-slate-800">{codeInfo?.title}</span>.
          </p>
          <div className="rounded-xl border-2 border-dashed border-brand-200 bg-brand-50 py-5">
            <div className="font-mono text-3xl font-bold tracking-[0.2em] text-brand-700">{codeInfo?.code}</div>
          </div>
          <p className="text-xs text-amber-600">Kode berlaku {codeInfo?.expires ?? 15} menit dan hanya dapat digunakan sekali.</p>
          <div className="flex justify-center gap-2">
            <button className="btn-secondary" onClick={copyCode}>Salin Kode</button>
            <button className="btn-primary" onClick={() => setCodeInfo(null)}>Selesai</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function CreateDeviceForm({
  locations, onCancel, onSaved,
}: {
  locations: LocationOption[];
  onCancel: () => void;
  onSaved: (code: string, name: string, expires: number) => void;
}) {
  const { toast } = useToast();
  const [form, setForm] = useState({ name: "", location_id: "", type: "kiosk" });
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const data = await api<{ code: string; expires_in_min: number }>("/api/devices", {
        method: "POST",
        body: { name: form.name, location_id: form.location_id || null, type: form.type },
      });
      onSaved(data.code, form.name, data.expires_in_min);
    } catch (err) {
      toast(errMsg(err), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Nama Perangkat *"><input className="input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Kiosk Lobi Utama" /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Lokasi">
          <select className="input" value={form.location_id} onChange={(e) => setForm({ ...form, location_id: e.target.value })}>
            <option value="">- Tanpa lokasi -</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </Field>
        <Field label="Tipe">
          <select className="input" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            <option value="kiosk">Kiosk</option>
            <option value="mobile">Mobile</option>
          </select>
        </Field>
      </div>
      <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
        Setelah dibuat, kode registrasi 8 karakter akan ditampilkan dan berlaku 15 menit.
      </div>
      <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
        <button type="button" className="btn-secondary" onClick={onCancel}>Batal</button>
        <button className="btn-primary" disabled={saving}>{saving ? "Membuat..." : "Buat & Tampilkan Kode"}</button>
      </div>
    </form>
  );
}
