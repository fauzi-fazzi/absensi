/** Manajemen shift & penugasan karyawan (FR-DSH-02). */
import React, { useCallback, useEffect, useState } from "react";
import { api, errMsg, type Employee } from "../lib/api";
import { useToast } from "../lib/router";
import { can, useAuth } from "../lib/auth";
import {
  Badge, Card, ConfirmButton, EmptyState, Field, Modal, PageHeader, Spinner,
} from "../components/ui";
import { fmtDate, todayLocal } from "../lib/format";
import { ShiftRotations } from "../components/ShiftRotations";

type Shift = {
  id: number; name: string; start_time: string; end_time: string; tolerance_min: number;
  break_min: number; crosses_midnight: number; timezone: string; is_active?: number;
};
type Assignment = {
  id: number; employee_id: number; employee_name: string; nip: string; shift_id: number;
  shift_name: string; start_time: string; end_time: string; effective_from: string; effective_to: string | null;
};

const EMPTY_FORM = {
  name: "", start_time: "08:00", end_time: "17:00", tolerance_min: 15, break_min: 60,
  crosses_midnight: false, timezone: "Asia/Jakarta",
};

export function ShiftsPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isHrd = can(user, "hrd");

  const [shifts, setShifts] = useState<Shift[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Shift | null>(null);
  const [showAssign, setShowAssign] = useState(false);
  const [quick, setQuick] = useState({
    name: "Reguler", start_time: "09:00", end_time: "17:00", tolerance_min: 15, break_min: 60,
  });
  const [savingQuick, setSavingQuick] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [s, a] = await Promise.all([
        api<{ items: Shift[] }>("/api/shifts"),
        api<{ items: Assignment[] }>("/api/shift-assignments"),
      ]);
      setShifts(s.items);
      setAssignments(a.items);
      const reguler = s.items.find((x) => x.name === "Reguler") ?? s.items[0];
      if (reguler) setQuick({
        name: reguler.name, start_time: reguler.start_time, end_time: reguler.end_time,
        tolerance_min: reguler.tolerance_min, break_min: reguler.break_min,
      });
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const removeShift = async (shift: Shift) => {
    try {
      await api(`/api/shifts/${shift.id}`, { method: "DELETE" });
      toast("Shift dihapus.", "success");
      load();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  const applyQuick = async () => {
    if (!window.confirm("Terapkan jam kerja ini ke semua karyawan aktif? Penugasan lama akan ditutup hari ini.")) return;
    setSavingQuick(true);
    try {
      const res = await api<{ assigned: number }>("/api/shifts/apply-default", {
        body: { ...quick, apply_to_all: true, timezone: "Asia/Jakarta" },
      });
      toast(`Jam kerja disimpan dan diterapkan ke ${res.assigned} karyawan.`, "success");
      load();
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setSavingQuick(false); }
  };

  const removeAssignment = async (assignmentId: number) => {
    try {
      await api(`/api/shift-assignments/${assignmentId}`, { method: "DELETE" });
      toast("Penugasan dihapus.", "success");
      load();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  return (
    <div>
      <PageHeader
        title="Shift Kerja"
        subtitle="Atur jam shift dan penugasan karyawan."
        actions={isHrd ? <button className="btn-primary" onClick={() => { setEditing(null); setShowForm(true); }}>+ Shift Baru</button> : undefined}
      />

      {error && <div className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      {isHrd && (
        <Card className="card-pad mb-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 className="font-semibold text-slate-900">Setup Cepat Jam Kerja</h2>
              <p className="mt-0.5 text-xs text-slate-500">Atur jam masuk/pulang sekali klik, lalu terapkan ke seluruh karyawan aktif.</p>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <Field label="Nama Shift"><input className="input !w-32" value={quick.name} onChange={(e) => setQuick({ ...quick, name: e.target.value })} /></Field>
              <Field label="Masuk"><input className="input !w-24" type="time" value={quick.start_time} onChange={(e) => setQuick({ ...quick, start_time: e.target.value })} /></Field>
              <Field label="Pulang"><input className="input !w-24" type="time" value={quick.end_time} onChange={(e) => setQuick({ ...quick, end_time: e.target.value })} /></Field>
              <Field label="Toleransi"><input className="input !w-20" type="number" min={0} value={quick.tolerance_min} onChange={(e) => setQuick({ ...quick, tolerance_min: Number(e.target.value) })} /></Field>
              <button className="btn-primary" disabled={savingQuick} onClick={applyQuick}>{savingQuick ? "Menyimpan..." : "Simpan & Terapkan ke Semua"}</button>
            </div>
          </div>
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <Spinner label="Memuat shift..." />
          ) : shifts.length === 0 ? (
            <EmptyState title="Belum ada shift" description="Tambahkan shift kerja terlebih dahulu." />
          ) : (
            <table className="w-full min-w-[760px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Nama</th>
                  <th className="th">Jam</th>
                  <th className="th">Toleransi</th>
                  <th className="th">Istirahat</th>
                  <th className="th">Lintas Hari</th>
                  <th className="th">Timezone</th>
                  <th className="th">Status</th>
                  {isHrd && <th className="th text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {shifts.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="td font-medium">{s.name}</td>
                    <td className="td">{s.start_time} – {s.end_time}</td>
                    <td className="td">{s.tolerance_min} menit</td>
                    <td className="td">{s.break_min} menit</td>
                    <td className="td">{s.crosses_midnight ? <Badge className="bg-violet-100 text-violet-700">Ya</Badge> : "Tidak"}</td>
                    <td className="td text-xs">{s.timezone}</td>
                    <td className="td">
                      <Badge className={(s.is_active ?? 1) ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-600"}>
                        {(s.is_active ?? 1) ? "Aktif" : "Nonaktif"}
                      </Badge>
                    </td>
                    {isHrd && (
                      <td className="td">
                        <div className="flex items-center justify-end gap-1.5">
                          <button className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => { setEditing(s); setShowForm(true); }}>Edit</button>
                          <ConfirmButton className="btn-secondary !px-2.5 !py-1 text-xs !text-red-600" message="Hapus" onConfirm={() => removeShift(s)}>
                            Hapus
                          </ConfirmButton>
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

      <div className="mb-3 mt-6 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-slate-800">Penugasan Shift</h2>
        {isHrd && <button className="btn-primary" onClick={() => setShowAssign(true)}>+ Tugaskan</button>}
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          {assignments.length === 0 ? (
            <EmptyState title="Belum ada penugasan" description="Tugaskan shift ke karyawan agar jadwal kerja terhitung." />
          ) : (
            <table className="w-full min-w-[720px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Karyawan</th>
                  <th className="th">Shift</th>
                  <th className="th">Jam</th>
                  <th className="th">Berlaku Dari</th>
                  <th className="th">Berlaku Sampai</th>
                  {isHrd && <th className="th text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {assignments.map((a) => (
                  <tr key={a.id} className="hover:bg-slate-50/70">
                    <td className="td">
                      <div className="font-medium">{a.employee_name}</div>
                      <div className="font-mono text-xs text-slate-400">{a.nip}</div>
                    </td>
                    <td className="td">{a.shift_name}</td>
                    <td className="td">{a.start_time} – {a.end_time}</td>
                    <td className="td">{fmtDate(a.effective_from)}</td>
                    <td className="td">{a.effective_to ? fmtDate(a.effective_to) : "Sekarang"}</td>
                    {isHrd && (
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

      <ShiftRotations shifts={shifts} />

      <Modal open={showForm} onClose={() => setShowForm(false)} title={editing ? "Edit Shift" : "Shift Baru"}>
        <ShiftForm
          shift={editing}
          onCancel={() => setShowForm(false)}
          onSaved={() => { setShowForm(false); load(); toast("Shift disimpan.", "success"); }}
        />
      </Modal>

      <Modal open={showAssign} onClose={() => setShowAssign(false)} title="Tugaskan Shift" wide>
        <AssignForm
          shifts={shifts}
          onCancel={() => setShowAssign(false)}
          onSaved={() => { setShowAssign(false); load(); toast("Shift ditugaskan.", "success"); }}
        />
      </Modal>
    </div>
  );
}

function ShiftForm({ shift, onCancel, onSaved }: { shift: Shift | null; onCancel: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const [form, setForm] = useState(shift ? {
    name: shift.name, start_time: shift.start_time, end_time: shift.end_time,
    tolerance_min: shift.tolerance_min, break_min: shift.break_min,
    crosses_midnight: !!shift.crosses_midnight, timezone: shift.timezone,
  } : { ...EMPTY_FORM });
  const [saving, setSaving] = useState(false);
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const body = { ...form, tolerance_min: Number(form.tolerance_min), break_min: Number(form.break_min) };
      if (shift) await api(`/api/shifts/${shift.id}`, { method: "PUT", body });
      else await api("/api/shifts", { method: "POST", body });
      onSaved();
    } catch (err) {
      toast(errMsg(err), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Nama Shift *"><input className="input" required value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Shift Pagi" /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Jam Mulai *"><input className="input" type="time" required value={form.start_time} onChange={(e) => set({ start_time: e.target.value })} /></Field>
        <Field label="Jam Selesai *"><input className="input" type="time" required value={form.end_time} onChange={(e) => set({ end_time: e.target.value })} /></Field>
        <Field label="Toleransi (menit)"><input className="input" type="number" min={0} value={form.tolerance_min} onChange={(e) => set({ tolerance_min: Number(e.target.value) })} /></Field>
        <Field label="Istirahat (menit)"><input className="input" type="number" min={0} value={form.break_min} onChange={(e) => set({ break_min: Number(e.target.value) })} /></Field>
      </div>
      <Field label="Timezone"><input className="input" value={form.timezone} onChange={(e) => set({ timezone: e.target.value })} placeholder="Asia/Jakarta" /></Field>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={form.crosses_midnight} onChange={(e) => set({ crosses_midnight: e.target.checked })} />
        Shift lintas tengah malam
      </label>
      <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
        <button type="button" className="btn-secondary" onClick={onCancel}>Batal</button>
        <button className="btn-primary" disabled={saving}>{saving ? "Menyimpan..." : "Simpan"}</button>
      </div>
    </form>
  );
}

function AssignForm({ shifts, onCancel, onSaved }: { shifts: Shift[]; onCancel: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [selected, setSelected] = useState<number[]>([]);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState({ shift_id: shifts[0] ? String(shifts[0].id) : "", effective_from: todayLocal(), effective_to: "" });
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<{ items: Employee[] }>("/api/employees?limit=500&status=active")
      .then((d) => setEmployees(d.items))
      .catch((e) => toast(errMsg(e), "error"))
      .finally(() => setLoading(false));
  }, [toast]);

  const filtered = employees.filter((e) =>
    !search || e.name.toLowerCase().includes(search.toLowerCase()) || e.nip.includes(search),
  );

  const toggle = (id: number) =>
    setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api("/api/shift-assignments", {
        method: "POST",
        body: {
          employee_ids: selected, shift_id: Number(form.shift_id),
          effective_from: form.effective_from, effective_to: form.effective_to || null,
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
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Shift *">
          <select className="input" required value={form.shift_id} onChange={(e) => setForm({ ...form, shift_id: e.target.value })}>
            <option value="">Pilih shift...</option>
            {shifts.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.start_time}–{s.end_time})</option>)}
          </select>
        </Field>
        <Field label="Berlaku Dari *"><input className="input" type="date" required value={form.effective_from} onChange={(e) => setForm({ ...form, effective_from: e.target.value })} /></Field>
        <Field label="Berlaku Sampai"><input className="input" type="date" value={form.effective_to} onChange={(e) => setForm({ ...form, effective_to: e.target.value })} /></Field>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between">
          <div className="label !mb-0">Karyawan ({selected.length} dipilih)</div>
          <button type="button" className="text-xs text-brand-600 hover:underline" onClick={() => setSelected(filtered.map((e) => e.id))}>Pilih semua</button>
        </div>
        <input className="input mb-2" placeholder="Cari karyawan..." value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="max-h-64 space-y-1 overflow-y-auto rounded-lg border border-slate-200 p-2">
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
      </div>

      <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
        <button type="button" className="btn-secondary" onClick={onCancel}>Batal</button>
        <button className="btn-primary" disabled={saving || !selected.length || !form.shift_id}>
          {saving ? "Menyimpan..." : `Tugaskan (${selected.length})`}
        </button>
      </div>
    </form>
  );
}
