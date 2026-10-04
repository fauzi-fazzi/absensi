/** Hari libur nasional & perusahaan (FR-DSH-13). */
import React, { useCallback, useEffect, useState } from "react";
import { api, errMsg } from "../lib/api";
import { useToast } from "../lib/router";
import { can, useAuth } from "../lib/auth";
import {
  Badge, Card, ConfirmButton, EmptyState, Field, Modal, PageHeader, Spinner,
} from "../components/ui";
import { fmtDate } from "../lib/format";

type Holiday = { id: number; date: string; name: string; is_national: number };

const CURRENT_YEAR = new Date().getFullYear();
const YEARS = Array.from({ length: 7 }, (_, i) => CURRENT_YEAR - 3 + i);

export function HolidaysPage() {
  const { user } = useAuth();
  const { toast } = useToast();
  const isHrd = can(user, "hrd");

  const [year, setYear] = useState(String(CURRENT_YEAR));
  const [items, setItems] = useState<Holiday[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api<{ items: Holiday[] }>(`/api/holidays?year=${year}`);
      setItems(data.items);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setLoading(false);
    }
  }, [year]);

  useEffect(() => { load(); }, [load]);

  const remove = async (holiday: Holiday) => {
    try {
      await api(`/api/holidays/${holiday.id}`, { method: "DELETE" });
      toast("Hari libur dihapus.", "success");
      load();
    } catch (e) {
      toast(errMsg(e), "error");
    }
  };

  return (
    <div>
      <PageHeader
        title="Hari Libur"
        subtitle="Daftar hari libur nasional dan perusahaan."
        actions={isHrd ? <button className="btn-primary" onClick={() => setShowForm(true)}>+ Hari Libur</button> : undefined}
      />

      <Card className="card-pad mb-4">
        <div className="w-full sm:w-48">
          <Field label="Tahun">
            <select className="input" value={year} onChange={(e) => setYear(e.target.value)}>
              {YEARS.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </Field>
        </div>
      </Card>

      {error && <div className="mb-4 rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{error}</div>}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          {loading ? (
            <Spinner label="Memuat hari libur..." />
          ) : items.length === 0 ? (
            <EmptyState title="Tidak ada hari libur" description={`Belum ada hari libur terdaftar untuk tahun ${year}.`} />
          ) : (
            <table className="w-full min-w-[560px]">
              <thead className="border-b border-slate-100 bg-slate-50/60">
                <tr>
                  <th className="th">Tanggal</th>
                  <th className="th">Nama</th>
                  <th className="th">Jenis</th>
                  {isHrd && <th className="th text-right">Aksi</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((h) => (
                  <tr key={h.id} className="hover:bg-slate-50/70">
                    <td className="td whitespace-nowrap">{fmtDate(h.date)}</td>
                    <td className="td font-medium">{h.name}</td>
                    <td className="td">
                      <Badge className={h.is_national ? "bg-brand-50 text-brand-700" : "bg-violet-100 text-violet-700"}>
                        {h.is_national ? "Nasional" : "Perusahaan"}
                      </Badge>
                    </td>
                    {isHrd && (
                      <td className="td text-right">
                        <ConfirmButton className="btn-secondary !px-2.5 !py-1 text-xs !text-red-600" message="Hapus" onConfirm={() => remove(h)}>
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

      <Modal open={showForm} onClose={() => setShowForm(false)} title="Hari Libur Baru">
        <HolidayForm
          onCancel={() => setShowForm(false)}
          onSaved={() => { setShowForm(false); load(); toast("Hari libur ditambahkan.", "success"); }}
        />
      </Modal>
    </div>
  );
}

function HolidayForm({ onCancel, onSaved }: { onCancel: () => void; onSaved: () => void }) {
  const { toast } = useToast();
  const [form, setForm] = useState({ date: "", name: "", is_national: true });
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api("/api/holidays", { method: "POST", body: form });
      onSaved();
    } catch (err) {
      toast(errMsg(err), "error");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Tanggal *"><input className="input" type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
      <Field label="Nama *"><input className="input" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Hari Kemerdekaan RI" /></Field>
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" checked={form.is_national} onChange={(e) => setForm({ ...form, is_national: e.target.checked })} />
        Hari libur nasional
      </label>
      <div className="flex justify-end gap-2 border-t border-slate-100 pt-4">
        <button type="button" className="btn-secondary" onClick={onCancel}>Batal</button>
        <button className="btn-primary" disabled={saving}>{saving ? "Menyimpan..." : "Simpan"}</button>
      </div>
    </form>
  );
}
