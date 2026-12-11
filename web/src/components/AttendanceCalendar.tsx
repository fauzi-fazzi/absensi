/** Komponen kalender kehadiran bulanan untuk visualisasi status absensi. */
import React from "react";
import { todayLocal } from "../lib/format";
import { STATUS_COLOR, STATUS_LABEL, type AttendanceLog } from "../lib/api";

export function AttendanceCalendar({ logs, month }: { logs: AttendanceLog[]; month: string }) {
  const [year, m] = month.split("-").map(Number);
  const daysInMonth = new Date(year, m, 0).getDate();
  const firstDay = new Date(year, m - 1, 1).getDay(); // 0 (Min) - 6 (Sab)
  const today = todayLocal();

  // Peta log per tanggal
  const dayLogs = logs.reduce<Record<number, AttendanceLog[]>>((acc, l) => {
    const d = parseInt(l.work_date.split("-")[2], 10);
    if (!Number.isNaN(d)) (acc[d] ??= []).push(l);
    return acc;
  }, {});

  const statusOf = (d: number) => {
    const items = dayLogs[d];
    if (!items || !items.length) return { status: "absent", label: "Alpa/Belum" };
    if (items.some((i) => i.status === "pending_review")) return { status: "pending_review", label: "Perlu Review" };
    if (items.some((i) => i.status === "late")) return { status: "late", label: "Terlambat" };
    if (items.some((i) => i.status === "early_leave")) return { status: "early_leave", label: "Pulang Cepat" };
    if (items.some((i) => i.status === "leave")) return { status: "leave", label: "Izin/Cuti" };
    if (items.some((i) => i.status === "holiday")) return { status: "holiday", label: "Libur" };
    if (items.some((i) => i.status === "overtime")) return { status: "overtime", label: "Lembur" };
    if (items.some((i) => i.status === "on_time")) return { status: "on_time", label: "Tepat Waktu" };
    const s = items[0].status;
    return { status: s, label: STATUS_LABEL[s] ?? s };
  };

  const days = Array.from({ length: daysInMonth }, (_, i) => i + 1);
  const blanks = Array.from({ length: firstDay === 0 ? 6 : firstDay - 1 });

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4">
      <div className="mb-2 grid grid-cols-7 gap-1 text-center text-xs font-semibold text-slate-500">
        {["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"].map((d) => <div key={d}>{d}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {blanks.map((_, i) => <div key={`b-${i}`} className="h-14" />)}
        {days.map((d) => {
          const dateStr = `${month}-${String(d).padStart(2, "0")}`;
          const future = dateStr > today;
          const isToday = dateStr === today;
          const { status, label } = statusOf(d);
          return (
            <div
              key={d}
              className={`relative h-14 rounded-md border p-1 ${isToday ? "border-brand-500 bg-brand-50" : "border-slate-100 bg-slate-50"}`}
              title={`${dateStr}${future ? "" : ` · ${label}`}`}
            >
              <div className="text-[10px] font-bold text-slate-700">{d}</div>
              {future ? (
                <div className="mt-1 text-center text-[10px] text-slate-300">—</div>
              ) : (
                <div className={`mt-1 truncate rounded px-1 text-[9px] ${STATUS_COLOR[status] ?? "bg-slate-200 text-slate-600"}`}>{label}</div>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-500">
        {[
          ["on_time", "Tepat Waktu"], ["late", "Terlambat"], ["early_leave", "Pulang Cepat"],
          ["overtime", "Lembur"], ["pending_review", "Perlu Review"], ["leave", "Izin/Cuti"], ["absent", "Alpa/Belum"],
        ].map(([s, l]) => (
          <span key={s} className="inline-flex items-center gap-1">
            <span className={`inline-block h-2.5 w-2.5 rounded-sm ${STATUS_COLOR[s] ?? "bg-slate-200"}`} />
            {l}
          </span>
        ))}
      </div>
    </div>
  );
}
