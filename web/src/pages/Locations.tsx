/** Lokasi kerja & geofence + penugasan tugas luar (FR-GEO-01/05). */
import React, { useCallback, useEffect, useState } from "react";
import { api, errMsg, type Employee } from "../lib/api";
import { useToast } from "../lib/router";
import { can, useAuth } from "../lib/auth";
import {
  Badge, Card, ConfirmButton, EmptyState, Field, Modal, PageHeader, Spinner,
} from "../components/ui";
import { fmtDateTime } from "../lib/format";
import { getPosition } from "../lib/geo";

type Location = {
  id: number; code: string; name: string; address: string | null; lat: number; lng: number;
  radius_m: number; policy: string; timezone: string; is_active: boolean;
  employee_count?: number; maps_url: string;
};
type FieldAssignment = {
  id: number; employee_id: number; employee_name: string; nip: string; label: string | null;
  location_name: string | null; lat: number | null; lng: number | null; radius_m: number;
  start_at: string; end_at: string;
};

const EMPTY_LOCATION = {
  code: "", name: "", address: "", lat: "", lng: "", radius_m: 100,
  policy: "strict", timezone: "Asia/Jakarta",
};

export function LocationsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isHrd = can(user, "hrd");
  const isManager = can(user, "manager");

  const [items, setItems] = useState<Location[]>([]);
  const [assignments, setAssignments] = useState<FieldAssignment[]>([]);
  const [fieldRequests, setFieldRequests] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Location | null>(null);
  const [manage, setManage] = useState<Location | null>(null);
  const [showAssign, setShowAssign] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [locs, fields, reqs] = await Promise.all([
        api<{ items: Location[] }>("/api/locations"),
        api<{ items: FieldAssignment[] }>("/api/field-assignments"),
        api<{ items: any[] }>("/api/field-assignment-requests?status=pending").catch(() => ({ items: [] as any[] })),
      ]);
      setItems(locs.items);
      setAssignments(fields.items);
      setFieldRequests(reqs.items);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const decideFieldRequest = async (id: number, decision: "approve" | "reject") => {
    try {
      await api(`/api/field-assignment-requests/${id}/decide`, { body: { decision } });
      toast(decision === "approve" ? "Pengajuan tugas luar disetujui." : "Pengajuan tugas luar ditolak.", decision === "approve" ? "success" : "info");
      load();
    } catch (e) { toast(errMsg(e), "error"); }
  };

  const syncOffice = async () => {
    try {
      const pos = await getPosition();
      if (!window.confirm(`Gunakan lokasi Anda saat ini (${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}, akurasi ±${Math.round(pos.accuracy)} m) sebagai lokasi kantor?`)) return;
      const res = await api<any>("/api/locations/sync", { body: { lat: pos.lat, lng: pos.lng, radius_m: 300, code: "TLG" } });
      toast(`Lokasi kantor disinkronkan: ${res.name} (${res.assigned} karyawan ditugaskan).`, "success");
      load();
    } catch (e) { toast(errMsg(e), "error"); }
  };

  const toggleActive = async (loc: Location) => {
    try {
      await api(`/api/locations/${loc.id}`, {
        method: "PUT",
        body: {
          name: loc.name, address: loc.address, lat: loc.lat, lng: loc.lng,
          radius_m: loc.radius_m, policy: loc.policy, timezone: loc.timezone, is_active: !loc.is_active,
        },
      });
      toast(loc.is_active ? "Lokasi dinonaktifkan." : "Lokasi diaktifkan.", "success");
      load();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  const removeAssignment = async (id: number) => {
    try {
      await api(`/api/field-assignments/${id}`, { method: "DELETE" });
      toast("Penugasan tugas luar dihapus.", "success");
      load();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  return (
    <div>
      <PageHeader
        title="Lokasi Kerja"
        subtitle="Kelola lokasi, geofence, dan penugasan tugas luar."
        actions={isHrd ? (
          <div className="flex flex-wrap gap-2">
            <button className="btn-secondary" onClick={syncOffice}>Sinkronkan Lokasi Sekarang</button>
            <button className="btn-primary" onClick={() => { setEditing(null); setShowForm(true); }}>+ Lokasi Baru</button>
          </div>
        ) : undefined}
      />

      {error && <div className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <Spinner label="Memuat lokasi..." />
          ) : items.length === 0 ? (
            <EmptyState title="Belum ada lokasi" description="Tambahkan lokasi kerja untuk mengaktifkan geofence." />
          ) : (
            <table className="w-full min-w-[980px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Kode</th>
                  <th className="th">Nama</th>
                  <th className="th">Alamat</th>
                  <th className="th">Radius</th>
                  <th className="th">Kebijakan</th>
                  <th className="th">Karyawan</th>
                  <th className="th">Status</th>
                  {isHrd && <th className="th text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((loc) => (
                  <tr key={loc.id} className="hover:bg-slate-50/70">
                    <td className="td font-mono text-xs">{loc.code}</td>
                    <td className="td">
                      <div className="font-medium text-slate-800">{loc.name}</div>
                      <a className="link text-xs" href={loc.maps_url} target="_blank" rel="noopener noreferrer">Peta</a>
                    </td>
                    <td className="td max-w-[260px] truncate text-xs text-slate-500" title={loc.address ?? ""}>{loc.address ?? "-"}</td>
                    <td className="td">{loc.radius_m} m</td>
                    <td className="td">
                      <Badge className={loc.policy === "strict" ? "bg-red-100 text-red-700" : "bg-emerald-100 text-emerald-700"}>
                        {loc.policy === "strict" ? "Strict" : "Fleksibel"}
                      </Badge>
                    </td>
                    <td className="td">{loc.employee_count ?? 0}</td>
                    <td className="td">
                      <Badge className={loc.is_active ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-600"}>
                        {loc.is_active ? "Aktif" : "Nonaktif"}
                      </Badge>
                    </td>
                    {isHrd && (
                      <td className="td">
                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <button className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => { setEditing(loc); setShowForm(true); }}>Edit</button>
                          <button className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => setManage(loc)}>Karyawan</button>
                          <button className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => toggleActive(loc)}>
                            {loc.is_active ? "Nonaktifkan" : "Aktifkan"}
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      {fieldRequests.length > 0 && (
        <Card className="mb-4 overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
            <div className="font-semibold text-slate-800">Pengajuan Tugas Luar Menunggu Persetujuan</div>
            <span className="badge bg-amber-100 text-amber-700">{fieldRequests.length}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Karyawan</th>
                  <th className="th">Label</th>
                  <th className="th">Periode</th>
                  <th className="th">Radius</th>
                  <th className="th">Alasan</th>
                  <th className="th text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {fieldRequests.map((r) => (
                  <tr key={r.id}>
                    <td className="td">
                      <div className="font-medium">{r.employee_name}</div>
                      <div className="font-mono text-xs text-slate-400">{r.nip}</div>
                    </td>
                    <td className="td">{r.label ?? "Tugas Luar"}</td>
                    <td className="td whitespace-nowrap text-xs">{fmtDateTime(r.start_at)} – {fmtDateTime(r.end_at)}</td>
                    <td className="td">{r.radius_m} m</td>
                    <td className="td max-w-[260px] text-xs text-slate-600">{r.reason}</td>
                    <td className="td text-right whitespace-nowrap">
                      <div className="flex justify-end gap-1.5">
                        <ConfirmButton className="btn-secondary !px-2.5 !py-1 text-xs" message="setujui pengajuan tugas luar ini?" onConfirm={() => decideFieldRequest(r.id, "approve")}>Setujui</ConfirmButton>
                        <ConfirmButton className="btn-danger !px-2.5 !py-1 text-xs" message="tolak pengajuan tugas luar ini?" onConfirm={() => decideFieldRequest(r.id, "reject")}>Tolak</ConfirmButton>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <div className="mb-3 mt-6 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold text-slate-800">Tugas Luar</h2>
          <p className="text-xs text-slate-500">Penugasan sementara di luar lokasi kerja (geofence khusus).</p>
        </div>
        {isManager && <button className="btn-primary" onClick={() => setShowAssign(true)}>+ Tugas Luar</button>}
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          {assignments.length === 0 ? (
            <EmptyState title="Belum ada tugas luar" description="Buat penugasan untuk karyawan yang bekerja di lapangan." />
          ) : (
            <table className="w-full min-w-[860px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Karyawan</th>
                  <th className="th">Label</th>
                  <th className="th">Koordinat</th>
                  <th className="th">Radius</th>
                  <th className="th">Periode</th>
                  {isManager && <th className="th text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {assignments.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70">
                    <td className="td">
                      <div className="font-medium">{a.employee_name}</div>
                      <div className="font-mono text-xs text-slate-400">{a.nip}</div>
                    </td>
                    <td className="td">{a.label ?? "Tugas Luar"}</td>
                    <td className="td text-xs">
                      {a.lat != null && a.lng != null ? (
                        <a className="link" href={`https://www.openstreetmap.org/?mlat=${a.lat}&mlon=${a.lng}#map=17/${a.lat}/${a.lng}`} target="_blank" rel="noopener noreferrer">
                          {Number(a.lat).toFixed(5)}, {Number(a.lng).toFixed(5)}
                        </a>
                      ) : (a.location_name ?? "-")}
                    </td>
                    <td className="td">{a.radius_m} m</td>
                    <td className="td whitespace-nowrap text-xs">{fmtDateTime(a.start_at)} – {fmtDateTime(a.end_at)}</td>
                    {isManager && (
                      <td className="td text-right">
                        <ConfirmButton className="btn-secondary !px-2.5 !py-1 text-xs !text-red-600" message="Hapus" onConfirm={() => removeAssignment(a.id)}>
                          Hapus
                        </ConfirmButton>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Card>

      <Modal open={showForm} onClose={() => setShowForm(false)} title={editing ? "Edit Lokasi" : "Lokasi Baru"} wide>
        <LocationForm
          location={editing}
          onCancel={() => setShowForm(false)}
          onSaved={() => { setShowForm(false); load(); toast("Lokasi disimpan.", "success"); }}
        />
      </Modal>

      <Modal open={!!manage} onClose={() => setManage(null)} title={`Karyawan di ${manage?.name ?? ""}`} wide>
        {manage && <ManageEmployees location={manage} onClose={() => setManage(null)} onSaved={() => { setManage(null); load(); toast("Daftar karyawan lokasi disimpan.", "success"); }} />}
      </Modal>

      <Modal open={showAssign} onClose={() => setShowAssign(false)} title="Tugas Luar Baru">
        <FieldAssignmentForm onCancel={() => setShowAssign(false)} onSaved={() => { setShowAssign(false); load(); toast("Tugas luar dibuat.", "success"); }} />
      </Modal>
    </div>
  );
}

function useMyLocation(onFound: (lat: number, lng: number) => void) {
  const { toast } = useToast();
  return () => {
    if (!navigator.geolocation) {
      toast("Geolocation tidak didukung browser ini.", "warning");
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => onFound(pos.coords.latitude, pos.coords.longitude),
      () => toast("Gagal mengambil lokasi. Pastikan izin lokasi aktif.", "error"),
    );
  };
}

function LocationForm({ location, onCancel, onSaved }: { location: Location | null; onCancel: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const [form, setForm] = useState(location ? {
    code: location.code, name: location.name, address: location.address ?? "",
    lat: String(location.lat), lng: String(location.lng), radius_m: location.radius_m,
    policy: location.policy, timezone: location.timezone,
  } : { ...EMPTY_LOCATION });
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const locate = useMyLocation((lat, lng) => {
    set({ lat: lat.toFixed(6), lng: lng.toFixed(6) });
    toast("Koordinat diisi dari lokasi Anda.", "success");
  });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body: any = {
        code: form.code, name: form.name, address: form.address || null,
        lat: Number(form.lat), lng: Number(form.lng), radius_m: Number(form.radius_m),
        policy: form.policy, timezone: form.timezone,
      };
      if (location) await api(`/api/locations/${location.id}`, { method: "PUT", body });
      else await api("/api/locations", { method: "POST", body });
      onSaved();
    } catch (err) {
      toast(errMsg(err), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Kode *"><input className="input" required value={form.code} onChange={(e) => set({ code: e.target.value })} placeholder="HQ" /></Field>
        <Field label="Nama *"><input className="input" required value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Kantor Pusat" /></Field>
      </div>
      <Field label="Alamat"><textarea className="input" rows={2} value={form.address} onChange={(e) => set({ address: e.target.value })} /></Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Latitude *"><input className="input" required value={form.lat} onChange={(e) => set({ lat: e.target.value })} placeholder="-6.200000" /></Field>
        <Field label="Longitude *"><input className="input" required value={form.lng} onChange={(e) => set({ lng: e.target.value })} placeholder="106.816666" /></Field>
        <Field label="Radius (meter)"><input className="input" type="number" min={10} value={form.radius_m} onChange={(e) => set({ radius_m: Number(e.target.value) })} /></Field>
      </div>
      <div>
        <button type="button" className="btn-secondary" onClick={locate}>Gunakan lokasi saya</button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Kebijakan Geofence">
          <select className="input" value={form.policy} onChange={(e) => set({ policy: e.target.value })}>
            <option value="strict">Strict (wajib di dalam area)</option>
            <option value="flexible">Fleksibel (di luar area ditandai)</option>
          </select>
        </Field>
        <Field label="Timezone"><input className="input" value={form.timezone} onChange={(e) => set({ timezone: e.target.value })} /></Field>
      </div>
      <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
        <button type="button" className="btn-secondary" onClick={onCancel}>Batal</button>
        <button className="btn-primary" disabled={saving}>{saving ? "Menyimpan..." : "Simpan"}</button>
      </div>
    </form>
  );
}

function ManageEmployees({ location, onClose, onSaved }: { location: Location; onClose: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    Promise.all([
      api<{ items: Employee[] }>("/api/employees?limit=500"),
      api<{ items: { id: number }[] }>(`/api/locations/${location.id}/employees`),
    ])
      .then(([all, current]) => {
        setEmployees(all.items);
        setSelected(current.items.map((e) => e.id));
      })
      .catch((e) => toast(errMsg(e), "error"))
      .finally(() => setLoading(false));
  }, [location.id, toast]);

  const filtered = employees.filter((e) =>
    !search || e.name.toLowerCase().includes(search.toLowerCase()) || e.nip.includes(search),
  );
  const toggle = (id: number) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const submit = async () => {
    setSaving(true);
    try {
      await api(`/api/locations/${location.id}/employees`, {
        method: "POST",
        body: { employee_ids: selected, mode: "replace" },
      });
      onSaved();
    } catch (e) {
      toast(errMsg(e), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-sm text-slate-500">
        Centang karyawan yang ditugaskan ke <span className="font-medium text-slate-700">{location.name}</span>. Menyimpan akan mengganti daftar saat ini.
      </p>
      <input className="input" placeholder="Cari karyawan..." value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button type="button" className="btn-secondary !px-2.5 !py-1 text-xs"
          onClick={() => setSelected((s) => [...new Set([...s, ...filtered.map((e) => e.id)])])}>
          Pilih semua hasil
        </button>
        <button type="button" className="btn-secondary !px-2.5 !py-1 text-xs"
          onClick={() => setSelected((s) => s.filter((id) => !filtered.some((e) => e.id === id)))}>
          Kosongkan hasil
        </button>
        <span className="text-slate-400">{filtered.length} karyawan ditampilkan</span>
      </div>
      <div className="max-h-72 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
        {loading ? (
          <Spinner label="Memuat karyawan..." />
        ) : filtered.length === 0 ? (
          <div className="py-4 text-center text-sm text-slate-400">Tidak ada karyawan.</div>
        ) : (
          filtered.map((emp) => (
            <label key={emp.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-slate-50">
              <input type="checkbox" checked={selected.includes(emp.id)} onChange={() => toggle(emp.id)} />
              <span className="font-medium text-slate-700">{emp.name}</span>
              <span className="font-mono text-xs text-slate-400">{emp.nip}</span>
              <span className="ml-auto text-xs text-slate-400">{emp.department_name ?? ""}</span>
            </label>
          ))
        )}
      </div>
      <div className="flex items-center justify-between border-t border-slate-100 pt-3">
        <span className="text-xs text-slate-500">{selected.length} karyawan dipilih</span>
        <div className="flex gap-2">
          <button className="btn-secondary" onClick={onClose}>Batal</button>
          <button className="btn-primary" disabled={saving} onClick={submit}>{saving ? "Menyimpan..." : "Simpan"}</button>
        </div>
      </div>
    </div>
  );
}

function FieldAssignmentForm({ onCancel, onSaved }: { onCancel: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [form, setForm] = useState({
    employee_id: "", label: "Tugas Luar", lat: "", lng: "", radius_m: 200,
    start_at: "", end_at: "",
  });
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const locate = useMyLocation((lat, lng) => {
    set({ lat: lat.toFixed(6), lng: lng.toFixed(6) });
    toast("Koordinat diisi dari lokasi Anda.", "success");
  });

  useEffect(() => {
    api<{ items: Employee[] }>("/api/employees?limit=500&status=active")
      .then((d) => setEmployees(d.items))
      .catch((e) => toast(errMsg(e), "error"));
  }, [toast]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api("/api/field-assignments", {
        method: "POST",
        body: {
          employee_id: Number(form.employee_id), label: form.label || "Tugas Luar",
          lat: Number(form.lat), lng: Number(form.lng), radius_m: Number(form.radius_m),
          start_at: form.start_at, end_at: form.end_at,
        },
      });
      onSaved();
    } catch (err) {
      toast(errMsg(err), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Karyawan *">
        <select className="input" required value={form.employee_id} onChange={(e) => set({ employee_id: e.target.value })}>
          <option value="">Pilih karyawan...</option>
          {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.name} ({emp.nip})</option>)}
        </select>
      </Field>
      <Field label="Label"><input className="input" value={form.label} onChange={(e) => set({ label: e.target.value })} placeholder="Kunjungan klien" /></Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Latitude *"><input className="input" required value={form.lat} onChange={(e) => set({ lat: e.target.value })} /></Field>
        <Field label="Longitude *"><input className="input" required value={form.lng} onChange={(e) => set({ lng: e.target.value })} /></Field>
        <Field label="Radius (meter)"><input className="input" type="number" min={10} value={form.radius_m} onChange={(e) => set({ radius_m: Number(e.target.value) })} /></Field>
      </div>
      <div>
        <button type="button" className="btn-secondary" onClick={locate}>Gunakan lokasi saya</button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Mulai *"><input className="input" type="datetime-local" required value={form.start_at} onChange={(e) => set({ start_at: e.target.value })} /></Field>
        <Field label="Selesai *"><input className="input" type="datetime-local" required value={form.end_at} onChange={(e) => set({ end_at: e.target.value })} /></Field>
      </div>
      <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
        <button type="button" className="btn-secondary" onClick={onCancel}>Batal</button>
        <button className="btn-primary" disabled={saving}>{saving ? "Menyimpan..." : "Simpan"}</button>
      </div>
    </form>
  );
}
