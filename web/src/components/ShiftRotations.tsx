/** Rotasi shift bergantian: pola berulang (mis. Pagi 7 hari → Siang 7 hari → Malam 7 hari). */
import React, { useCallback, useEffect, useState } from "react";
import { api, errMsg } from "../lib/api";
import { useToast } from "../lib/router";
import { can, useAuth } from "../lib/auth";
import { Badge, Card, ConfirmButton, EmptyState, Field, Modal, Spinner } from "./ui";
import { fmtDate, todayLocal } from "../lib/format";

type Shift = { id: number; name: string; start_time: string; end_time: string };
type Step = { shift_id: number; days: number };
type Rotation = {
  id: number; name: string; steps: { shift_id: number; days: number; shift_name: string; start_time: string; end_time: string }[];
  cycle_days: number;
};
type RotationAssignment = {
  id: number; employee_id: number; employee_name: string; nip: string;
  rotation_id: number; rotation_name: string; start_date: string; end_date: string | null;
};

export function ShiftRotations({ shifts }: { shifts: Shift[] }) {
  const { user } = useAuth();
  const { toast } = useToast();
  const isHrd = can(user, "hrd");

  const [rotations, setRotations] = useState<Rotation[]>([]);
  const [assignments, setAssignments] = useState<RotationAssignment[]>([]);
  const [employees, setEmployees] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [form, setForm] = useState<{ name: string; steps: Step[] }>({ name: "", steps: [{ shift_id: 0, days: 7 }, { shift_id: 0, days: 7 }] });
  const [assignForm, setAssignForm] = useState({ rotation_id: "", start_date: todayLocal(), end_date: "" });
  const [selected, setSelected] = useState<number[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [r, a] = await Promise.all([
        api<{ items: Rotation[] }>("/api/shift-rotations"),
        api<{ items: RotationAssignment[] }>("/api/rotation-assignments"),
      ]);
      setRotations(r.items);
      setAssignments(a.items);
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (isHrd && !employees.length) {
      api<{ items: any[] }>("/api/employees?limit=500&status=active").then((d) => setEmployees(d.items)).catch(() => {});
    }
  }, [isHrd, employees.length]);

  const openForm = () => {
    setForm({ name: "", steps: [{ shift_id: shifts[0]?.id ?? 0, days: 7 }, { shift_id: shifts[1]?.id ?? shifts[0]?.id ?? 0, days: 7 }] });
    setFormOpen(true);
  };

  const saveRotation = async () => {
    setBusy(true);
    try {
      await api("/api/shift-rotations", { body: { name: form.name, pattern: form.steps } });
      toast("Pola rotasi dibuat.", "success");
      setFormOpen(false);
      load();
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setBusy(false); }
  };

  const removeRotation = async (id: number) => {
    try {
      await api(`/api/shift-rotations/${id}`, { method: "DELETE" });
      toast("Rotasi dihapus.", "success");
      load();
    } catch (e) { toast(errMsg(e), "error"); }
  };

  const openAssign = () => {
    setAssignForm({ rotation_id: String(rotations[0]?.id ?? ""), start_date: todayLocal(), end_date: "" });
    setSelected([]);
    setAssignOpen(true);
  };

  const saveAssign = async () => {
    setBusy(true);
    try {
      await api("/api/rotation-assignments", {
        body: {
          rotation_id: Number(assignForm.rotation_id),
          employee_ids: selected,
          start_date: assignForm.start_date,
          end_date: assignForm.end_date || null,
        },
      });
      toast(`Rotasi ditugaskan ke ${selected.length} karyawan.`, "success");
      setAssignOpen(false);
      load();
    } catch (e) { toast(errMsg(e), "error"); }
    finally { setBusy(false); }
  };

  const removeAssign = async (id: number) => {
    try {
      await api(`/api/rotation-assignments/${id}`, { method: "DELETE" });
      toast("Penugasan rotasi dihapus.", "success");
      load();
    } catch (e) { toast(errMsg(e), "error"); }
  };

  const cycleTotal = form.steps.reduce((a, s) => a + (Number(s.days) || 0), 0);
  const preview = (r: Rotation) => r.steps.map((s) => `${s.shift_name} ${s.days}hr`).join(" → ");

  return (
    <div className="mt-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold text-slate-800">Rotasi Shift Bergantian</h2>
          <p className="text-xs text-slate-500">
            Pola berulang untuk karyawan dengan shift bergiliran (mis. Pagi 7 hari → Siang 7 hari → Malam 7 hari).
            Rotasi berlaku otomatis mulai tanggal yang ditentukan dan <b>diprioritaskan</b> di atas penugasan shift biasa.
          </p>
        </div>
        {isHrd && (
          <div className="flex gap-2">
            <button className="btn-secondary" onClick={openForm} disabled={shifts.length < 2}>+ Pola Rotasi</button>
            <button className="btn-primary" onClick={openAssign} disabled={!rotations.length}>Tugaskan Rotasi</button>
          </div>
        )}
      </div>

      {loading ? <Card className="card-pad"><Spinner label="Memuat rotasi..." /></Card> : (
        <>
          {!rotations.length ? (
            <Card><EmptyState title="Belum ada pola rotasi" description="Buat pola rotasi untuk menangani jadwal shift bergantian tanpa input manual setiap periode." /></Card>
          ) : (
            <div className="grid gap-3 lg:grid-cols-2">
              {rotations.map((r) => (
                <Card key={r.id} className="card-pad">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-slate-800">{r.name}</div>
                      <div className="mt-1 text-xs text-slate-500">{preview(r)}</div>
                    </div>
                    <Badge className="bg-brand-50 text-brand-700">{r.cycle_days} hari/putaran</Badge>
                  </div>
                  <div className="mt-3 flex items-center justify-between">
                    <div className="text-xs text-slate-400">{assignments.filter((a) => a.rotation_id === r.id).length} karyawan ditugaskan</div>
                    {isHrd && <ConfirmButton className="btn-danger !px-2.5 !py-1 text-xs" message="hapus pola?" onConfirm={() => removeRotation(r.id)}>Hapus</ConfirmButton>}
                  </div>
                </Card>
              ))}
            </div>
          )}

          {assignments.length > 0 && (
            <Card className="mt-3 overflow-hidden">
              <div className="border-b border-slate-100 px-4 py-2.5 text-sm font-semibold text-slate-700">Penugasan Rotasi</div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px]">
                  <thead className="border-b border-slate-100 bg-slate-50/60">
                    <tr>
                      <th className="th">Karyawan</th>
                      <th className="th">Rotasi</th>
                      <th className="th">Mulai</th>
                      <th className="th">Selesai</th>
                      {isHrd && <th className="th text-right">Aksi</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-50">
                    {assignments.map((a) => (
                      <tr key={a.id}>
                        <td className="td"><span className="font-medium">{a.employee_name}</span> <span className="font-mono text-xs text-slate-400">{a.nip}</span></td>
                        <td className="td">{a.rotation_name}</td>
                        <td className="td">{fmtDate(a.start_date)}</td>
                        <td className="td">{a.end_date ? fmtDate(a.end_date) : <span className="text-xs text-slate-400">berlanjut</span>}</td>
                        {isHrd && (
                          <td className="td text-right">
                            <ConfirmButton className="btn-danger !px-2.5 !py-1 text-xs" message="hapus penugasan?" onConfirm={() => removeAssign(a.id)}>Hapus</ConfirmButton>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </>
      )}

      {/* Modal pola rotasi */}
      <Modal open={formOpen} onClose={() => setFormOpen(false)} title="Pola Rotasi Baru" wide footer={
        <>
          <button className="btn-secondary" onClick={() => setFormOpen(false)}>Batal</button>
          <button className="btn-primary" disabled={busy || !form.name || cycleTotal < 1} onClick={saveRotation}>{busy ? "Menyimpan..." : "Simpan Pola"}</button>
        </>
      }>
        <div className="space-y-4">
          <Field label="Nama Pola" hint="cth: Rotasi 3 Shift Mingguan">
            <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Rotasi 3 Shift" />
          </Field>
          <div>
            <div className="label">Urutan Shift</div>
            <div className="space-y-2">
              {form.steps.map((s, i) => (
                <div key={i} className="flex items-center gap-2">
                  <span className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-100 text-xs font-bold text-slate-500">{i + 1}</span>
                  <select className="input flex-1" value={s.shift_id} onChange={(e) => {
                    const steps = [...form.steps]; steps[i] = { ...steps[i], shift_id: Number(e.target.value) }; setForm({ ...form, steps });
                  }}>
                    <option value={0}>- Pilih shift -</option>
                    {shifts.map((sh) => <option key={sh.id} value={sh.id}>{sh.name} ({sh.start_time}–{sh.end_time})</option>)}
                  </select>
                  <input type="number" min={1} className="input !w-24" value={s.days} onChange={(e) => {
                    const steps = [...form.steps]; steps[i] = { ...steps[i], days: Number(e.target.value) }; setForm({ ...form, steps });
                  }} />
                  <span className="text-xs text-slate-500">hari</span>
                  <button type="button" className="btn-ghost !px-2" disabled={form.steps.length <= 2}
                    onClick={() => setForm({ ...form, steps: form.steps.filter((_, x) => x !== i) })}>✕</button>
                </div>
              ))}
            </div>
            <button type="button" className="btn-secondary mt-2 !py-1.5 text-xs"
              onClick={() => setForm({ ...form, steps: [...form.steps, { shift_id: shifts[0]?.id ?? 0, days: 7 }] })}>
              + Tambah Langkah
            </button>
            <div className="mt-2 text-xs text-slate-500">Total putaran: <b>{cycleTotal} hari</b> — pola berulang otomatis setiap putaran.</div>
          </div>
        </div>
      </Modal>

      {/* Modal penugasan rotasi */}
      <Modal open={assignOpen} onClose={() => setAssignOpen(false)} title="Tugaskan Rotasi ke Karyawan" wide footer={
        <>
          <button className="btn-secondary" onClick={() => setAssignOpen(false)}>Batal</button>
          <button className="btn-primary" disabled={busy || !selected.length || !assignForm.rotation_id} onClick={saveAssign}>
            {busy ? "Menyimpan..." : `Tugaskan (${selected.length})`}
          </button>
        </>
      }>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Pola Rotasi">
              <select className="input" value={assignForm.rotation_id} onChange={(e) => setAssignForm({ ...assignForm, rotation_id: e.target.value })}>
                <option value="">- Pilih rotasi -</option>
                {rotations.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </Field>
            <Field label="Mulai Berlaku">
              <input type="date" className="input" value={assignForm.start_date} onChange={(e) => setAssignForm({ ...assignForm, start_date: e.target.value })} />
            </Field>
            <Field label="Selesai (opsional)">
              <input type="date" className="input" value={assignForm.end_date} onChange={(e) => setAssignForm({ ...assignForm, end_date: e.target.value })} />
            </Field>
          </div>
          <div>
            <div className="label !mb-0">Karyawan ({selected.length} dipilih)</div>
            <div className="mt-1 max-h-60 overflow-y-auto rounded-lg border border-slate-200 p-2">
              {employees.map((emp) => (
                <label key={emp.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-slate-50">
                  <input type="checkbox" checked={selected.includes(emp.id)}
                    onChange={() => setSelected((prev) => prev.includes(emp.id) ? prev.filter((x) => x !== emp.id) : [...prev, emp.id])} />
                  <span className="font-medium text-slate-700">{emp.name}</span>
                  <span className="font-mono text-xs text-slate-400">{emp.nip}</span>
                  <span className="ml-auto text-xs text-slate-400">{emp.department_name ?? ""}</span>
                </label>
              ))}
            </div>
          </div>
        </div>
      </Modal>
    </div>
  );
}
