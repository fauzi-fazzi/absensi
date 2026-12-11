/** Daftar & manajemen karyawan (FR-DSH-03). */
import React, { useCallback, useEffect, useState } from "react";
import { api, errMsg, type Employee } from "../lib/api";
import { Link, useToast } from "../lib/router";
import { can, useAuth } from "../lib/auth";
import {
  Avatar, Badge, Card, ConfirmButton, EmptyState, Field, Modal, PageHeader, Pagination, Spinner,
} from "../components/ui";

type Department = { id: number; code: string; name: string; default_location_id?: number | null; default_location_name?: string | null; employee_count?: number };
type LocationOption = { id: number; code: string; name: string; is_active?: boolean };

const ENROLL_BADGE: Record<string, { label: string; cls: string }> = {
  not_enrolled: { label: "Belum", cls: "bg-slate-100 text-slate-600" },
  pending_review: { label: "Review", cls: "bg-amber-100 text-amber-700" },
  enrolled: { label: "Terdaftar", cls: "bg-emerald-100 text-emerald-700" },
};

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  active: { label: "Aktif", cls: "bg-emerald-100 text-emerald-700" },
  inactive: { label: "Nonaktif", cls: "bg-slate-100 text-slate-600" },
  resigned: { label: "Resign", cls: "bg-red-100 text-red-700" },
};

const EMPTY_FORM = {
  nip: "", name: "", email: "", phone: "", position: "", department_id: "", manager_id: "",
  join_date: "", location_ids: [] as number[], create_account: false, role: "employee", password: "",
};

export function EmployeesPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isHrd = can(user, "hrd");

  const [items, setItems] = useState<Employee[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [limit] = useState(25);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [departmentId, setDepartmentId] = useState("");
  const [status, setStatus] = useState("");
  const [enroll, setEnroll] = useState("");

  const [departments, setDepartments] = useState<Department[]>([]);
  const [locations, setLocations] = useState<LocationOption[]>([]);
  const [managers, setManagers] = useState<Employee[]>([]);

  const [showForm, setShowForm] = useState(false);
  const [showDivisions, setShowDivisions] = useState(false);
  const [savingDept, setSavingDept] = useState<number | null>(null);
  const [account, setAccount] = useState<{ email: string; temp_password: string } | null>(null);

  const saveDeptLocation = async (dept: Department, locationId: string) => {
    setSavingDept(dept.id);
    try {
      await api(`/api/departments/${dept.id}`, { method: "PUT", body: { default_location_id: locationId ? Number(locationId) : null } });
      setDepartments((prev) => prev.map((d) => d.id === dept.id
        ? { ...d, default_location_id: locationId ? Number(locationId) : null, default_location_name: locations.find((l) => l.id === Number(locationId))?.name ?? null }
        : d));
      toast(`Lokasi default divisi ${dept.name} disimpan.`, "success");
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setSavingDept(null); }
  };

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
      if (search) qs.set("search", search);
      if (departmentId) qs.set("department_id", departmentId);
      if (status) qs.set("status", status);
      if (enroll) qs.set("enrollment_status", enroll);
      const data = await api<{ items: Employee[]; total: number }>(`/api/employees?${qs.toString()}`);
      setItems(data.items);
      setTotal(data.total);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [page, limit, search, departmentId, status, enroll]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    const t = setTimeout(() => { setSearch(searchInput); setPage(1); }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    api<{ items: Department[] }>("/api/departments").then((d) => setDepartments(d.items)).catch(() => {});
    api<{ items: LocationOption[] }>("/api/locations").then((d) => setLocations(d.items)).catch(() => {});
    api<{ items: Employee[] }>("/api/employees?limit=500&status=active").then((d) => setManagers(d.items)).catch(() => {});
  }, []);

  const resetFace = async (emp: Employee) => {
    try {
      await api(`/api/enrollment/templates/${emp.id}?mode=delete`, { method: "DELETE" });
      toast(`Template wajah ${emp.name} dihapus.`, "success");
      load();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  const copyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast("Disalin ke clipboard.", "success");
    } catch {
      toast("Gagal menyalin. Salin manual.", "warning");
    }
  };

  return (
    <div>
      <PageHeader
        title="Karyawan"
        subtitle="Kelola data karyawan, status, dan pendaftaran wajah."
        actions={isHrd ? (
          <div className="flex flex-wrap gap-2">
            <button className="btn-secondary" onClick={() => setShowDivisions(true)}>Kelola Divisi</button>
            <button className="btn-primary" onClick={() => setShowForm(true)}>+ Karyawan Baru</button>
          </div>
        ) : undefined}
      />

      <Card className="card-pad mb-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Cari">
            <input className="input" placeholder="Nama, NIP, atau email..." value={searchInput} onChange={(e) => setSearchInput(e.target.value)} />
          </Field>
          <Field label="Departemen">
            <select className="input" value={departmentId} onChange={(e) => { setDepartmentId(e.target.value); setPage(1); }}>
              <option value="">Semua departemen</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </Field>
          <Field label="Status">
            <select className="input" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
              <option value="">Semua status</option>
              <option value="active">Aktif</option>
              <option value="inactive">Nonaktif</option>
              <option value="resigned">Resign</option>
            </select>
          </Field>
          <Field label="Enrollment Wajah">
            <select className="input" value={enroll} onChange={(e) => { setEnroll(e.target.value); setPage(1); }}>
              <option value="">Semua</option>
              <option value="not_enrolled">Belum terdaftar</option>
              <option value="pending_review">Perlu review</option>
              <option value="enrolled">Terdaftar</option>
            </select>
          </Field>
        </div>
      </Card>

      {error && <div className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <Spinner label="Memuat karyawan..." />
          ) : items.length === 0 ? (
            <EmptyState title="Tidak ada karyawan" description="Ubah filter pencarian atau tambahkan karyawan baru." />
          ) : (
            <table className="w-full min-w-[900px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Karyawan</th>
                  <th className="th">NIP</th>
                  <th className="th">Departemen</th>
                  <th className="th">Jabatan</th>
                  <th className="th">Status</th>
                  <th className="th">Wajah</th>
                  <th className="th">Lokasi</th>
                  <th className="th text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((emp) => {
                  const st = STATUS_BADGE[emp.status] ?? { label: emp.status, cls: "bg-slate-100 text-slate-600" };
                  const en = ENROLL_BADGE[emp.enrollment_status] ?? { label: emp.enrollment_status, cls: "bg-slate-100 text-slate-600" };
                  return (
                    <tr key={emp.id} className="hover:bg-slate-50/70">
                      <td className="td">
                        <div className="flex items-center gap-2.5">
                          <Avatar name={emp.name} src={emp.photo_url} size={34} />
                          <div>
                            <Link to={`/employees/${emp.id}`} className="font-medium text-slate-800 hover:text-brand-600">{emp.name}</Link>
                            {emp.email && <div className="text-xs text-slate-400">{emp.email}</div>}
                          </div>
                        </div>
                      </td>
                      <td className="td font-mono text-xs">{emp.nip}</td>
                      <td className="td">{emp.department_name ?? "-"}</td>
                      <td className="td">{emp.position ?? "-"}</td>
                      <td className="td"><Badge className={st.cls}>{st.label}</Badge></td>
                      <td className="td"><Badge className={en.cls}>{en.label}</Badge></td>
                      <td className="td text-xs text-slate-500">{emp.locations ?? "-"}</td>
                      <td className="td">
                        <div className="flex items-center justify-end gap-1.5">
                          <Link to={`/employees/${emp.id}`} className="btn-secondary !px-2.5 !py-1 text-xs">Detail</Link>
                          {isHrd && (
                            <ConfirmButton
                              className="btn-secondary !px-2.5 !py-1 text-xs !text-red-600"
                              message="Hapus wajah"
                              onConfirm={() => resetFace(emp)}
                            >
                              Reset Wajah
                            </ConfirmButton>
                          )}
                        </div>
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

      <Modal open={showDivisions} onClose={() => setShowDivisions(false)} title="Divisi & Lokasi Kerja" wide>
        <p className="text-sm text-slate-500">
          Tetapkan lokasi kerja default tiap divisi. Karyawan baru pada divisi tersebut otomatis mendapat
          lokasi ini sehingga <b>langsung bisa absen</b> tanpa harus dipilih satu per satu.
        </p>
        <div className="mt-4 space-y-2">
          {departments.length === 0 && <div className="text-sm text-slate-400">Belum ada divisi.</div>}
          {departments.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 p-3">
              <div className="min-w-0 flex-1">
                <div className="font-medium text-slate-800">{d.name}</div>
                <div className="text-xs text-slate-400">{d.code} · {d.employee_count ?? 0} karyawan aktif</div>
              </div>
              <select
                className="input !w-full sm:!w-64"
                value={d.default_location_id ?? ""}
                disabled={savingDept === d.id}
                onChange={(e) => saveDeptLocation(d, e.target.value)}
              >
                <option value="">- Tanpa lokasi default -</option>
                {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </div>
          ))}
        </div>
        <div className="mt-4 flex justify-end">
          <button className="btn-primary" onClick={() => setShowDivisions(false)}>Selesai</button>
        </div>
      </Modal>

      <Modal open={showForm} onClose={() => setShowForm(false)} title="Karyawan Baru" wide>
        <EmployeeForm
          departments={departments}
          locations={locations}
          managers={managers}
          onCancel={() => setShowForm(false)}
          onSaved={(acc) => {
            setShowForm(false);
            load();
            if (acc) setAccount(acc);
            toast("Karyawan berhasil dibuat.", "success");
          }}
        />
      </Modal>

      <Modal open={!!account} onClose={() => setAccount(null)} title="Akun Login Dibuat">
        <div className="space-y-3">
          <p className="text-sm text-slate-600">Sampaikan kredensial sementara berikut kepada karyawan. Password tidak akan ditampilkan lagi.</p>
          <div className="rounded-lg bg-slate-50 p-3 text-sm">
            <div className="text-xs text-slate-500">Email</div>
            <div className="font-medium text-slate-800">{account?.email}</div>
            <div className="mt-2 text-xs text-slate-500">Password sementara</div>
            <div className="flex items-center gap-2">
              <code className="rounded bg-white px-2 py-1 font-mono text-brand-700 ring-1 ring-slate-200">{account?.temp_password}</code>
              <button className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => account && copyText(account.temp_password)}>Salin</button>
            </div>
          </div>
          <div className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
            Minta karyawan mengganti password setelah login pertama.
          </div>
        </div>
        <div className="mt-4 flex justify-end">
          <button className="btn-primary" onClick={() => setAccount(null)}>Selesai</button>
        </div>
      </Modal>
    </div>
  );
}

function EmployeeForm({
  departments, locations, managers, onCancel, onSaved,
}: {
  departments: Department[];
  locations: LocationOption[];
  managers: Employee[];
  onCancel: () => void;
  onSaved: (account: { email: string; temp_password: string } | null) => void;
}) {
  const { toast } = useToast();
  const { user } = useAuth();
  const [form, setForm] = useState({ ...EMPTY_FORM });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [localDepartments, setLocalDepartments] = useState<Department[]>(departments);
  const [positions, setPositions] = useState<string[]>([]);
  const [newDeptOpen, setNewDeptOpen] = useState(false);
  const [newDept, setNewDept] = useState({ code: "", name: "", default_location_id: "" });

  useEffect(() => {
    api<{ items: string[] }>("/api/positions").then((d) => setPositions(d.items)).catch(() => {});
  }, []);

  const addDepartment = async () => {
    if (!newDept.code.trim() || !newDept.name.trim()) { toast("Kode dan nama departemen wajib diisi", "error"); return; }
    try {
      const data = await api<{ id: number }>("/api/departments", {
        body: { code: newDept.code.trim(), name: newDept.name.trim(), default_location_id: newDept.default_location_id ? Number(newDept.default_location_id) : null },
      });
      const locId = newDept.default_location_id ? Number(newDept.default_location_id) : null;
      setLocalDepartments((prev) => [...prev, {
        id: data.id, code: newDept.code.trim().toUpperCase(), name: newDept.name.trim(),
        default_location_id: locId, default_location_name: locations.find((l) => l.id === locId)?.name ?? null,
      }]);
      set({ department_id: String(data.id), ...(locId && !form.location_ids.length ? { location_ids: [locId] } : {}) });
      setNewDeptOpen(false);
      setNewDept({ code: "", name: "", default_location_id: "" });
      toast("Departemen ditambahkan" + (locId ? " dengan lokasi kerja default." : "."), "success");
    } catch (e) { toast(errMsg(e), "error"); }
  };

  const set = (patch: Partial<typeof EMPTY_FORM>) => setForm((f) => ({ ...f, ...patch }));
  const toggleLocation = (id: number) =>
    set({ location_ids: form.location_ids.includes(id) ? form.location_ids.filter((x) => x !== id) : [...form.location_ids, id] });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError("");
    try {
      const body: any = {
        nip: form.nip, name: form.name, email: form.email || null, phone: form.phone || null,
        position: form.position || null, department_id: form.department_id || null,
        manager_id: form.manager_id || null, join_date: form.join_date || null,
        location_ids: form.location_ids, create_account: form.create_account, role: form.role,
      };
      if (form.create_account && form.password) body.password = form.password;
      const data = await api<{ account: { email: string; temp_password: string } | null }>("/api/employees", { method: "POST", body });
      onSaved(data.account ?? null);
    } catch (err) {
      setError(errMsg(err));
      toast(errMsg(err), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
    <form onSubmit={submit} className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="NIP *"><input className="input" required value={form.nip} onChange={(e) => set({ nip: e.target.value })} /></Field>
        <Field label="Nama Lengkap *"><input className="input" required value={form.name} onChange={(e) => set({ name: e.target.value })} /></Field>
        <Field label="Email"><input className="input" type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} /></Field>
        <Field label="Telepon"><input className="input" value={form.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
        <Field label="Jabatan" hint="Ketik jabatan baru atau pilih dari daftar">
          <input className="input" list="positions-list" value={form.position} onChange={(e) => set({ position: e.target.value })} placeholder="cth: Operator Produksi" />
          <datalist id="positions-list">
            {positions.map((p) => <option key={p} value={p} />)}
          </datalist>
        </Field>
        <Field label="Tanggal Masuk"><input className="input" type="date" value={form.join_date} onChange={(e) => set({ join_date: e.target.value })} /></Field>
        <Field label="Departemen">
          <div className="flex gap-2">
            <select className="input" value={form.department_id} onChange={(e) => {
              const dept = localDepartments.find((d) => d.id === Number(e.target.value));
              const autoLoc = dept?.default_location_id;
              set({ department_id: e.target.value, ...(autoLoc && !form.location_ids.length ? { location_ids: [autoLoc] } : {}) });
            }}>
              <option value="">- Tanpa departemen -</option>
              {localDepartments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
            <button type="button" className="btn-secondary !px-3" title="Tambah departemen baru" onClick={() => setNewDeptOpen(true)}>+</button>
          </div>
        </Field>
        <Field label="Atasan Langsung">
          <select className="input" value={form.manager_id} onChange={(e) => set({ manager_id: e.target.value })}>
            <option value="">- Tanpa atasan -</option>
            {managers.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.nip})</option>)}
          </select>
        </Field>
      </div>

      <div>
        <div className="label">Lokasi Kerja</div>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {locations.map((l) => (
            <label key={l.id} className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm">
              <input type="checkbox" checked={form.location_ids.includes(l.id)} onChange={() => toggleLocation(l.id)} />
              <span>{l.name}</span>
              <span className="text-xs text-slate-400">{l.code}</span>
            </label>
          ))}
          {locations.length === 0 && <div className="text-sm text-slate-400">Belum ada lokasi terdaftar.</div>}
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 p-3">
        <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
          <input type="checkbox" checked={form.create_account} onChange={(e) => set({ create_account: e.target.checked })} />
          Buat akun login
        </label>
        {form.create_account && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2">
            <Field label="Peran">
              <select className="input" value={form.role} onChange={(e) => set({ role: e.target.value })}>
                <option value="employee">Karyawan</option>
                <option value="manager">Manager</option>
                {user?.role === "superadmin" && <option value="security">Security / Gate</option>}
              </select>
            </Field>
            <Field label="Password (opsional)" hint="Kosongkan untuk generate otomatis.">
              <input className="input" type="text" value={form.password} onChange={(e) => set({ password: e.target.value })} placeholder="Otomatis" />
            </Field>
          </div>
        )}
        {form.create_account && !form.email && <div className="mt-2 text-xs text-amber-600">Email wajib diisi agar akun dapat dibuat.</div>}
      </div>

      {error && <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</div>}

      <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
        <button type="button" className="btn-secondary" onClick={onCancel}>Batal</button>
        <button className="btn-primary" disabled={saving || (form.create_account && !form.email)}>{saving ? "Menyimpan..." : "Simpan"}</button>
      </div>
    </form>

      <Modal
        open={newDeptOpen}
        onClose={() => setNewDeptOpen(false)}
        title="Tambah Departemen Baru"
        footer={
          <>
            <button className="btn-secondary" onClick={() => setNewDeptOpen(false)}>Batal</button>
            <button className="btn-primary" onClick={addDepartment}>Simpan Departemen</button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Kode" hint="Singkatan unik, cth: MKT, PRD, FIN">
            <input className="input uppercase" value={newDept.code} onChange={(e) => setNewDept({ ...newDept, code: e.target.value })} placeholder="FIN" />
          </Field>
          <Field label="Nama Departemen">
            <input className="input" value={newDept.name} onChange={(e) => setNewDept({ ...newDept, name: e.target.value })} placeholder="Finance" />
          </Field>
          <Field label="Lokasi Kerja Default" hint="Karyawan baru di divisi ini otomatis bisa absen di lokasi tersebut.">
            <select className="input" value={newDept.default_location_id} onChange={(e) => setNewDept({ ...newDept, default_location_id: e.target.value })}>
              <option value="">- Tanpa lokasi default -</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </Field>
        </div>
      </Modal>
    </>
  );
}
