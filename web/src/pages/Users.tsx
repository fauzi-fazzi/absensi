/** Pengguna & Role Permission (khusus Super Admin): kelola akun, peran, dan lihat matriks izin. */
import React, { useCallback, useEffect, useState } from "react";
import { api, errMsg, ROLE_LABEL } from "../lib/api";
import { useToast } from "../lib/router";
import { Avatar, Badge, Card, ConfirmButton, EmptyState, Field, Modal, PageHeader, Pagination, Spinner } from "../components/ui";
import { fmtDateTime, fmtRelative } from "../lib/format";

type UserRow = {
  id: number; email: string; role: string; is_active: boolean; mfa_enabled: boolean;
  last_login_at: string | null; employee_id: number | null; employee_name: string | null;
  nip: string | null; photo_url: string | null;
};
type PermItem = { module: string; description: string; roles: string[] };

const ROLE_BADGE: Record<string, string> = {
  superadmin: "bg-brand-100 text-brand-700", hrd: "bg-violet-100 text-violet-700",
  manager: "bg-sky-100 text-sky-700", employee: "bg-slate-100 text-slate-600",
};

export function UsersPage() {
  const { toast } = useToast();
  const [items, setItems] = useState<UserRow[]>([]);
  const [perms, setPerms] = useState<{ roles: string[]; items: PermItem[] }>({ roles: [], items: [] });
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const limit = 25;

  const [editUser, setEditUser] = useState<UserRow | null>(null);
  const [newRole, setNewRole] = useState("employee");
  const [createOpen, setCreateOpen] = useState(false);
  const [employees, setEmployees] = useState<any[]>([]);
  const [form, setForm] = useState({ employee_id: "", email: "", role: "employee", password: "" });
  const [tempPassword, setTempPassword] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    api<{ roles: string[]; items: PermItem[] }>("/api/admin/permissions").then(setPerms).catch(() => {});
  }, []);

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

  return (
    <div>
      <PageHeader
        title="Pengguna & Role Permission"
        subtitle="Kelola akun login, ubah peran, dan lihat matriks hak akses per peran."
        actions={<button className="btn-primary" onClick={openCreate}>+ Tambah Akun</button>}
      />

      <Card className="card-pad">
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

      <div className="mt-3">
        {loading ? <Spinner /> : !items.length ? (
          <Card><EmptyState title="Tidak ada akun" description="Tambahkan akun login untuk karyawan." /></Card>
        ) : (
          <Card className="overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px]">
                <thead className="border-b border-slate-100 bg-slate-50/60">
                  <tr>
                    <th className="th">Pengguna</th>
                    <th className="th">Email</th>
                    <th className="th">Peran</th>
                    <th className="th">MFA</th>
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
                      <td className="td text-sm">{u.email}</td>
                      <td className="td"><Badge className={ROLE_BADGE[u.role] ?? "bg-slate-100 text-slate-600"}>{ROLE_LABEL[u.role] ?? u.role}</Badge></td>
                      <td className="td">{u.mfa_enabled ? <Badge className="bg-emerald-100 text-emerald-700">Aktif</Badge> : <span className="text-xs text-slate-400">-</span>}</td>
                      <td className="td">
                        <Badge className={u.is_active ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}>
                          {u.is_active ? "Aktif" : "Nonaktif"}
                        </Badge>
                      </td>
                      <td className="td text-xs text-slate-500">{u.last_login_at ? fmtRelative(u.last_login_at) : "belum pernah"}</td>
                      <td className="td">
                        <div className="flex justify-end gap-1.5">
                          <button className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => { setEditUser(u); setNewRole(u.role); }}>Ubah Peran</button>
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

      {/* Matriks izin */}
      <Card className="card-pad mt-4">
        <h2 className="font-semibold text-slate-800">Matriks Hak Akses per Peran</h2>
        <p className="mt-0.5 text-xs text-slate-500">
          Ringkasan izin bawaan sistem. Peran ditentukan per akun; Super Admin memiliki seluruh akses.
        </p>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[640px]">
            <thead className="border-b border-slate-100">
              <tr>
                <th className="th">Modul / Aksi</th>
                {perms.roles.map((r) => <th key={r} className="th text-center">{ROLE_LABEL[r] ?? r}</th>)}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {perms.items.map((p) => (
                <tr key={p.module}>
                  <td className="td">
                    <div className="font-medium text-slate-700">{p.module}</div>
                    <div className="text-xs text-slate-400">{p.description}</div>
                  </td>
                  {perms.roles.map((r) => (
                    <td key={r} className="td text-center">
                      {p.roles.includes(r)
                        ? <span className="text-emerald-600">✓</span>
                        : <span className="text-slate-300">–</span>}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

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
