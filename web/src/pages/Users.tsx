/** Super Admin: kelola akun pengguna & atur hak akses per peran. */
import React, { useCallback, useEffect, useState } from "react";
import { api, errMsg, ROLE_LABEL } from "../lib/api";
import { navigate, useToast } from "../lib/router";
import { Avatar, Badge, Card, ConfirmButton, EmptyState, Field, Modal, PageHeader, Pagination, Spinner, Tabs } from "../components/ui";
import { fmtRelative } from "../lib/format";

type UserRow = {
  id: number; email: string; username?: string | null; role: string; is_active: boolean; mfa_enabled: boolean;
  last_login_at: string | null; employee_id: number | null; employee_name: string | null;
  nip: string | null; position?: string | null; department_name?: string | null; photo_url: string | null;
};
type PermItem = { key: string; module: string; description: string; roles: string[] };
type PermData = { roles: string[]; items: PermItem[]; matrix: Record<string, string[]>; defaults: PermItem[] };
type Tab = "users" | "roles";

const ROLE_BADGE: Record<string, string> = {
  superadmin: "bg-brand-100 text-brand-700", hrd: "bg-violet-100 text-violet-700",
  manager: "bg-sky-100 text-sky-700", security: "bg-amber-100 text-amber-800", employee: "bg-slate-100 text-slate-600",
};

const ROLE_DESC: Record<string, string> = {
  superadmin: "Akses penuh: pengguna, hak akses, pengaturan, keamanan, dan audit.",
  hrd: "Kelola SDM, persetujuan final, surat digital, dan laporan.",
  manager: "Melihat absensi tim dan menyetujui pengajuan tahap atasan.",
  security: "Gate/verifikasi izin, persetujuan Security, plus absensi pribadi.",
  employee: "Absensi, riwayat, dan pengajuan pribadi.",
};

/** Fitur yang selalu hanya untuk Super Admin (tidak dapat diberikan ke peran lain). */
const SUPER_ONLY = ["anomalies", "audit", "devices", "enrollment", "enrollment_review", "users", "permissions", "settings"];

/** Pengelompokan fitur agar tidak menumpuk dan mudah dicari. */
const PERM_GROUPS: { title: string; keys: string[] }[] = [
  { title: "Absensi Pribadi", keys: ["attend", "my_history", "my_dashboard", "my_leave", "enrollment_self"] },
  { title: "Persetujuan & Gate", keys: ["leaves_approval", "gate"] },
  { title: "Tim & Monitoring", keys: ["dashboard", "anomalies", "override", "audit"] },
  { title: "SDM & Jadwal", keys: ["employees", "shifts", "locations", "field_requests", "holidays"] },
  { title: "Wajah & Kiosk", keys: ["enrollment", "enrollment_review", "devices"] },
  { title: "Laporan & Sistem", keys: ["reports", "payroll_lock", "users", "permissions", "settings", "notifications"] },
];

export function UsersPage({ initialTab = "users" }: { initialTab?: Tab }) {
  const { toast } = useToast();
  const [tab, setTab] = useState<Tab>(initialTab);
  const [items, setItems] = useState<UserRow[]>([]);
  const [perms, setPerms] = useState<PermData>({ roles: [], items: [], matrix: {}, defaults: [] });
  const [activeRole, setActiveRole] = useState("hrd");
  const [savingPerms, setSavingPerms] = useState(false);
  const [permSearch, setPermSearch] = useState("");
  const [permDirty, setPermDirty] = useState(false);
  const [permsLoading, setPermsLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const limit = 25;

  const [editUser, setEditUser] = useState<UserRow | null>(null);
  const [newRole, setNewRole] = useState("employee");
  const [editEmailUser, setEditEmailUser] = useState<UserRow | null>(null);
  const [emailValue, setEmailValue] = useState("");
  const [emailBusy, setEmailBusy] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [employees, setEmployees] = useState<any[]>([]);
  const [form, setForm] = useState({ employee_id: "", email: "", role: "employee", password: "" });
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => { setTab(initialTab); }, [initialTab]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams({ page: String(page), limit: String(limit) });
      if (search) qs.set("search", search);
      if (roleFilter) qs.set("role", roleFilter);
      const data = await api<{ items: UserRow[]; total: number }>(`/api/admin/users?${qs}`);
      setItems(data.items);
      setTotal(data.total);
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setLoading(false); }
  }, [page, search, roleFilter]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    setPermsLoading(true);
    api<PermData>("/api/admin/permissions")
      .then((d) => {
        setPerms(d);
        if (d.roles.length && !d.roles.includes(activeRole)) setActiveRole(d.roles.includes("hrd") ? "hrd" : d.roles[0]);
        setPermDirty(false);
      })
      .catch(() => {})
      .finally(() => setPermsLoading(false));
  }, []);

  const changeTab = (k: string) => {
    const next = k as Tab;
    setTab(next);
    navigate(next === "roles" ? "/permissions" : "/users");
  };

  const togglePerm = (role: string, key: string) => {
    if (SUPER_ONLY.includes(key)) return; // hanya Super Admin, selalu aktif
    setPermDirty(true);
    setPerms((prev) => {
      const current = prev.matrix[role] ?? [];
      const next = current.includes(key) ? current.filter((k) => k !== key) : [...current, key];
      return { ...prev, matrix: { ...prev.matrix, [role]: next } };
    });
  };

  const setAllForRole = (role: string, checked: boolean) => {
    setPermDirty(true);
    setPerms((prev) => {
      const keys = prev.items.map((p) => p.key).filter((k) => role === "superadmin" || !SUPER_ONLY.includes(k));
      const current = prev.matrix[role] ?? [];
      const next = checked
        ? [...new Set([...current, ...keys])]
        : (role === "superadmin" ? SUPER_ONLY : []);
      return { ...prev, matrix: { ...prev.matrix, [role]: next } };
    });
  };

  const resetPerms = () => {
    if (!window.confirm("Kembalikan semua izin ke nilai bawaan sistem?")) return;
    const matrix: Record<string, string[]> = {};
    for (const r of perms.roles) {
      matrix[r] = perms.defaults.filter((p) => p.roles.includes(r)).map((p) => p.key);
    }
    setPerms((prev) => ({ ...prev, matrix }));
    setPermDirty(true);
  };

  const savePerms = async () => {
    setSavingPerms(true);
    try {
      const res = await api<{ matrix: Record<string, string[]> }>("/api/admin/permissions", {
        method: "PUT", body: perms.matrix,
      });
      setPerms((prev) => ({ ...prev, matrix: res.matrix }));
      setPermDirty(false);
      toast("Hak akses peran disimpan.", "success");
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setSavingPerms(false); }
  };

  const visiblePerms = perms.items.filter((p) => {
    const q = permSearch.trim().toLowerCase();
    return !q || p.module.toLowerCase().includes(q) || p.description.toLowerCase().includes(q);
  });

  const openCreate = async () => {
    setCreateOpen(true);
    setForm({ employee_id: "", email: "", role: "employee", password: "" });
    if (!employees.length) {
      api<{ items: any[] }>("/api/employees?limit=500&status=active").then((d) => setEmployees(d.items)).catch(() => {});
    }
  };

  const pickEmployee = (id: string) => {
    const emp = employees.find((e) => String(e.id) === id);
    setForm((f) => ({ ...f, employee_id: id, email: f.email || emp?.email || "" }));
  };

  const createAccount = async () => {
    setBusy(true);
    try {
      const data = await api<{ temp_password: string }>("/api/admin/users", {
        body: {
          employee_id: form.employee_id ? Number(form.employee_id) : null,
          email: form.email, role: form.role, password: form.password || undefined,
        },
      });
      setCreateOpen(false);
      setTempPassword(data.temp_password);
      load();
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setBusy(false); }
  };

  const saveRole = async () => {
    if (!editUser) return;
    setBusy(true);
    try {
      await api(`/api/admin/users/${editUser.id}`, { method: "PATCH", body: { role: newRole } });
      toast(`Peran ${editUser.employee_name ?? editUser.email} diubah ke ${ROLE_LABEL[newRole] ?? newRole}`, "success");
      setEditUser(null);
      load();
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setBusy(false); }
  };

  const saveEmail = async () => {
    if (!editEmailUser) return;
    const email = emailValue.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { toast("Format email tidak valid.", "error"); return; }
    setEmailBusy(true);
    try {
      await api(`/api/admin/users/${editEmailUser.id}`, { method: "PATCH", body: { email } });
      toast(`Email akun diubah ke ${email}.`, "success");
      setEditEmailUser(null);
      load();
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setEmailBusy(false); }
  };

  const toggleActive = async (u: UserRow) => {
    try {
      await api(`/api/admin/users/${u.id}`, { method: "PATCH", body: { is_active: !u.is_active } });
      toast(u.is_active ? "Akun dinonaktifkan" : "Akun diaktifkan", "success");
      load();
    } catch (e) { toast(errMsg(e), "error"); }
  };

  const resetPassword = async (u: UserRow) => {
    try {
      const data = await api<{ temp_password: string }>(`/api/admin/users/${u.id}/reset-password`, { body: {} });
      setTempPassword(data.temp_password);
      load();
    } catch (e) { toast(errMsg(e), "error"); }
  };

  const roleMatrix = perms.matrix[activeRole] ?? [];
  const roleCount = roleMatrix.length;
  const groupItems = (keys: string[]) => visiblePerms.filter((p) => keys.includes(p.key));

  return (
    <div>
      <PageHeader
        title={tab === "roles" ? "Role & Hak Akses" : "Pengguna"}
        subtitle={tab === "roles"
          ? "Atur fitur yang bisa diakses tiap peran. Perubahan berlaku pada menu dan API."
          : "Kelola akun login, peran, status, dan reset password."}
        actions={tab === "users" ? <button className="btn-primary" onClick={openCreate}>+ Tambah Akun</button> : undefined}
      />

      <div className="mb-4">
        <Tabs
          tabs={[
            { key: "users", label: "Akun Pengguna", count: total },
            { key: "roles", label: "Role & Hak Akses", count: perms.items.length },
          ]}
          active={tab}
          onChange={changeTab}
        />
      </div>

      {tab === "users" ? (
        <div>
          <Card className="card-pad mb-3">
            <div className="flex flex-wrap items-center gap-2">
              <input className="input max-w-xs" placeholder="Cari nama, NIP, atau email..." value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
              <select className="input !w-auto" value={roleFilter} onChange={(e) => { setRoleFilter(e.target.value); setPage(1); }}>
                <option value="">Semua peran</option>
                {Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <span className="text-xs text-slate-400">{total} akun</span>
            </div>
          </Card>

          {loading ? <Spinner /> : !items.length ? (
            <Card><EmptyState title="Tidak ada akun" description="Tambahkan akun login untuk karyawan." /></Card>
          ) : (
            <Card className="overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1080px]">
                  <thead className="border-b border-slate-100 bg-slate-50/60">
                    <tr>
                      <th className="th">Pengguna</th>
                      <th className="th">Username</th>
                      <th className="th">Jabatan</th>
                      <th className="th">Peran</th>
                      <th className="th">Status</th>
                      <th className="th">Login Terakhir</th>
                      <th className="th text-right">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {items.map((u) => (
                      <tr key={u.id}>
                        <td className="td">
                          <div className="flex items-center gap-2.5">
                            <Avatar name={u.employee_name ?? u.email} src={u.photo_url} size={32} />
                            <div>
                              <div className="font-medium text-slate-800">{u.employee_name ?? "-"}</div>
                              <div className="text-xs text-slate-500">{u.nip ?? "tanpa NIP"}</div>
                            </div>
                          </div>
                        </td>
                        <td className="td font-mono text-xs">{u.username ?? u.nip ?? "-"}</td>
                        <td className="td">
                          <div className="text-sm text-slate-700">{u.position ?? "-"}</div>
                          <div className="text-xs text-slate-400">{u.department_name ?? ""}</div>
                        </td>
                        <td className="td"><Badge className={ROLE_BADGE[u.role] ?? "bg-slate-100 text-slate-600"}>{ROLE_LABEL[u.role] ?? u.role}</Badge></td>
                        <td className="td">
                          <Badge className={u.is_active ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}>
                            {u.is_active ? "Aktif" : "Nonaktif"}
                          </Badge>
                        </td>
                        <td className="td text-xs text-slate-500">{u.last_login_at ? fmtRelative(u.last_login_at) : "belum pernah"}</td>
                        <td className="td">
                          <div className="flex justify-end gap-1.5">
                            <button className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => { setEditUser(u); setNewRole(u.role); }}>Ubah Peran</button>
                            <button className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => { setEditEmailUser(u); setEmailValue(u.email); }}>Ubah Email</button>
                            <button className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => resetPassword(u)}>Reset Password</button>
                            {u.is_active
                              ? <ConfirmButton className="btn-danger !px-2.5 !py-1 text-xs" message="nonaktifkan akun?" onConfirm={() => toggleActive(u)}>Nonaktifkan</ConfirmButton>
                              : <button className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => toggleActive(u)}>Aktifkan</button>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <Pagination page={page} limit={limit} total={total} onPage={setPage} />
            </Card>
          )}
        </div>
      ) : permsLoading ? (
        <Card className="card-pad"><Spinner label="Memuat hak akses..." /></Card>
      ) : (
        <Card className="overflow-hidden">
          <div className="grid lg:grid-cols-[250px_1fr]">
            {/* Daftar peran */}
            <aside className="border-b border-slate-100 p-3 lg:border-b-0 lg:border-r">
              <div className="px-1 pb-2 text-[10px] font-semibold uppercase tracking-wider text-slate-400">Pilih peran</div>
              <div className="flex gap-1 overflow-x-auto lg:flex-col lg:overflow-visible">
                {perms.roles.map((r) => {
                  const count = (perms.matrix[r] ?? []).length;
                  const active = r === activeRole;
                  return (
                    <button key={r} onClick={() => setActiveRole(r)}
                      className={`flex min-w-[150px] items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition lg:min-w-0 lg:w-full ${active ? "bg-brand-600 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100"}`}>
                      <span className="truncate font-medium">{ROLE_LABEL[r] ?? r}</span>
                      <span className={`flex-none rounded-full px-1.5 text-[10px] ${active ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500"}`}>{count}</span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-3 rounded-lg bg-slate-50 p-2.5 text-[11px] leading-relaxed text-slate-500">
                Fitur bertanda <b>Super Admin</b> tidak dapat diberikan ke peran lain dan selalu aktif untuk Super Admin.
              </div>
            </aside>

            {/* Detail peran */}
            <div className="min-w-0">
              <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 p-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-semibold text-slate-900">{ROLE_LABEL[activeRole] ?? activeRole}</h2>
                    <Badge className="bg-slate-100 text-slate-600">{roleCount} fitur</Badge>
                    {permDirty && <Badge className="bg-amber-100 text-amber-700">Belum disimpan</Badge>}
                  </div>
                  <p className="mt-0.5 text-xs text-slate-500">{ROLE_DESC[activeRole] ?? ""}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button className="btn-secondary !py-1.5 !text-xs" onClick={resetPerms}>Kembalikan Default</button>
                  <button className="btn-primary !py-1.5 !text-xs" disabled={savingPerms || !permDirty} onClick={savePerms}>
                    {savingPerms ? "Menyimpan..." : "Simpan"}
                  </button>
                </div>
              </div>

              <div className="p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <input className="input max-w-xs" placeholder="Cari fitur, mis. laporan, cuti, enrollment..."
                    value={permSearch} onChange={(e) => setPermSearch(e.target.value)} />
                  <button className="btn-secondary !py-1 !text-xs" onClick={() => setAllForRole(activeRole, true)}>Pilih semua</button>
                  <button className="btn-secondary !py-1 !text-xs" onClick={() => setAllForRole(activeRole, false)}>Kosongkan</button>
                  <span className="text-xs text-slate-400">{visiblePerms.length} dari {perms.items.length} fitur</span>
                </div>

                <div className="mt-4 space-y-5">
                  {PERM_GROUPS.map((group) => {
                    const list = groupItems(group.keys);
                    if (!list.length) return null;
                    const granted = list.filter((p) => roleMatrix.includes(p.key)).length;
                    return (
                      <section key={group.title}>
                        <div className="mb-2 flex items-center justify-between">
                          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">{group.title}</h3>
                          <span className="text-[11px] text-slate-400">{granted}/{list.length}</span>
                        </div>
                        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                          {list.map((p) => {
                            const superOnly = SUPER_ONLY.includes(p.key);
                            const checked = superOnly ? activeRole === "superadmin" : roleMatrix.includes(p.key);
                            return (
                              <label key={p.key}
                                className={`flex items-start gap-2.5 rounded-lg border p-2.5 transition ${checked ? "border-brand-200 bg-brand-50/40" : "border-slate-200 bg-white"} ${superOnly ? "cursor-not-allowed" : "cursor-pointer hover:border-brand-200"}`}>
                                <input
                                  type="checkbox"
                                  className="mt-0.5 h-4 w-4 flex-none accent-brand-600 disabled:opacity-40"
                                  checked={checked}
                                  disabled={superOnly}
                                  onChange={() => togglePerm(activeRole, p.key)}
                                  aria-label={`${p.module} untuk ${ROLE_LABEL[activeRole] ?? activeRole}`}
                                />
                                <span className="min-w-0">
                                  <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-slate-800">
                                    {p.module}
                                    {superOnly && <span className="rounded-full bg-brand-100 px-1.5 text-[10px] font-semibold text-brand-700">Super Admin</span>}
                                  </span>
                                  <span className="mt-0.5 block text-xs leading-snug text-slate-500">{p.description}</span>
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </section>
                    );
                  })}
                  {!visiblePerms.length && (
                    <div className="py-10 text-center text-sm text-slate-400">Fitur tidak ditemukan.</div>
                  )}
                </div>

                <p className="mt-4 text-[11px] text-slate-400">
                  Pengguna, Hak Akses, dan Pengaturan selalu aktif untuk Super Admin. Setelah disimpan, pengguna lain perlu login ulang agar menu mereka diperbarui.
                </p>
              </div>
            </div>
          </div>
        </Card>
      )}

      {/* Simpan cepat: selalu terlihat tanpa perlu scroll ke atas */}
      {tab === "roles" && permDirty && (
        <div className="fixed bottom-4 right-4 z-30 flex items-center gap-3 rounded-xl border border-amber-200 bg-white p-2 pl-3 shadow-lg">
          <span className="text-xs font-medium text-amber-700">Perubahan belum disimpan</span>
          <button className="btn-primary !py-1.5 !text-xs" disabled={savingPerms} onClick={savePerms}>
            {savingPerms ? "Menyimpan..." : "Simpan"}
          </button>
        </div>
      )}

      {/* Modal tambah akun */}
      <Modal open={createOpen} onClose={() => setCreateOpen(false)} title="Tambah Akun Login" footer={
        <>
          <button className="btn-secondary" onClick={() => setCreateOpen(false)}>Batal</button>
          <button className="btn-primary" disabled={busy || !form.email || !form.role} onClick={createAccount}>
            {busy ? "Menyimpan..." : "Buat Akun"}
          </button>
        </>
      }>
        <div className="space-y-4">
          <Field label="Karyawan" hint="Kosongkan bila akun tidak terhubung karyawan (mis. admin IT).">
            <select className="input" value={form.employee_id} onChange={(e) => pickEmployee(e.target.value)}>
              <option value="">- Tanpa karyawan -</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.name} ({e.nip})</option>)}
            </select>
          </Field>
          <Field label="Email *">
            <input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Peran *">
              <select className="input" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                {Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            <Field label="Password (opsional)" hint="Kosongkan untuk generate otomatis.">
              <input className="input" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} placeholder="Otomatis" />
            </Field>
          </div>
        </div>
      </Modal>

      {/* Modal ubah peran */}
      <Modal open={!!editUser} onClose={() => setEditUser(null)} title={`Ubah Peran — ${editUser?.employee_name ?? editUser?.email ?? ""}`} footer={
        <>
          <button className="btn-secondary" onClick={() => setEditUser(null)}>Batal</button>
          <button className="btn-primary" disabled={busy || newRole === editUser?.role} onClick={saveRole}>{busy ? "Menyimpan..." : "Simpan Peran"}</button>
        </>
      }>
        <div className="space-y-4">
          <Field label="Peran Baru">
            <select className="input" value={newRole} onChange={(e) => setNewRole(e.target.value)}>
              {Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-500">
            Perubahan peran berlaku langsung pada permintaan berikutnya. Sistem mencegah penghapusan Super Admin terakhir
            dan mencegah Anda mengubah peran akun sendiri.
          </div>
        </div>
      </Modal>

      {/* Modal ubah email */}
      <Modal
        open={!!editEmailUser}
        onClose={() => setEditEmailUser(null)}
        title={`Ubah Email — ${editEmailUser?.employee_name ?? editEmailUser?.email ?? ""}`}
        footer={
          <>
            <button className="btn-secondary" onClick={() => setEditEmailUser(null)}>Batal</button>
            <button className="btn-primary" disabled={emailBusy || !emailValue.trim() || emailValue.trim().toLowerCase() === (editEmailUser?.email ?? "")} onClick={saveEmail}>
              {emailBusy ? "Menyimpan..." : "Simpan Email"}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Email Login">
            <input className="input" type="email" value={emailValue} onChange={(e) => setEmailValue(e.target.value)} placeholder="nama@perusahaan.co.id" />
          </Field>
          <div className="rounded-lg bg-slate-50 p-3 text-xs text-slate-500">
            Email ini dipakai untuk login dan otomatis disinkronkan ke data karyawan.
            Setelah diubah, pengguna perlu login ulang dengan email baru pada sesi berikutnya.
          </div>
        </div>
      </Modal>

      {/* Modal password sementara */}
      <Modal open={!!tempPassword} onClose={() => setTempPassword(null)} title="Password Sementara" footer={
        <button className="btn-primary" onClick={() => setTempPassword(null)}>Selesai</button>
      }>
        <div className="space-y-3">
          <div className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            Sampaikan password ini kepada pengguna melalui saluran aman. Password hanya ditampilkan sekali dan semua sesi lama pengguna tersebut telah diputus.
          </div>
          <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <code className="flex-1 font-mono text-sm font-semibold text-slate-800">{tempPassword}</code>
            <button className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => { navigator.clipboard?.writeText(tempPassword ?? ""); toast("Disalin", "success"); }}>Salin</button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
