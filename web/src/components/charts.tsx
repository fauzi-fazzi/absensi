/** Grafik ringan berbasis SVG (tanpa dependensi). */
import React from "react";

export function TrendChart({ items, height = 220 }: { items: { date: string; present: number; late: number; absent: number; leave: number }[]; height?: number }) {
  const width = 720;
  const pad = { l: 34, r: 12, t: 14, b: 26 };
  const max = Math.max(1, ...items.map((i) => Math.max(i.present + i.late, i.absent + i.leave)));
  const innerW = width - pad.l - pad.r;
  const innerH = height - pad.t - pad.b;
  const step = innerW / Math.max(1, items.length - 1);
  const x = (i: number) => pad.l + i * step;
  const y = (v: number) => pad.t + innerH - (v / max) * innerH;

  const line = (key: "present" | "late" | "absent" | "leave") =>
    items.map((d, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(d[key])}`).join(" ");

  const gridLines = 4;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="w-full">
      {Array.from({ length: gridLines + 1 }, (_, i) => {
        const v = (max / gridLines) * i;
        return (
          <g key={i}>
            <line x1={pad.l} x2={width - pad.r} y1={y(v)} y2={y(v)} stroke="#e2e8f0" strokeWidth="1" />
            <text x={pad.l - 6} y={y(v) + 3} textAnchor="end" fontSize="10" fill="#94a3b8">{Math.round(v)}</text>
          </g>
        );
      })}
      {items.map((d, i) => (
        (i % Math.ceil(items.length / 7) === 0 || i === items.length - 1) && (
          <text key={d.date} x={x(i)} y={height - 8} textAnchor="middle" fontSize="10" fill="#94a3b8">{d.date.slice(8)}/{d.date.slice(5, 7)}</text>
        )
      ))}
      <path d={line("present")} fill="none" stroke="#10b981" strokeWidth="2.5" strokeLinejoin="round" />
      <path d={line("late")} fill="none" stroke="#f59e0b" strokeWidth="2" strokeDasharray="4 3" />
      <path d={line("absent")} fill="none" stroke="#ef4444" strokeWidth="2" />
      <path d={line("leave")} fill="none" stroke="#8b5cf6" strokeWidth="1.5" strokeDasharray="2 3" />
      {items.map((d, i) => (
        <circle key={d.date} cx={x(i)} cy={y(d.present)} r="3" fill="#10b981" />
      ))}
    </svg>
  );
}

export function BarChart({ data, height = 180, color = "#3b6df6" }: { data: { label: string; value: number; sub?: number }[]; height?: number; color?: string }) {
  const max = Math.max(1, ...data.map((d) => d.value + (d.sub ?? 0)));
  return (
    <div className="flex items-end gap-2" style={{ height }}>
      {data.map((d) => (
        <div key={d.label} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
          <div className="text-[10px] font-semibold text-slate-500">{d.value + (d.sub ?? 0)}</div>
          <div className="flex w-full flex-col justify-end overflow-hidden rounded-t-md" style={{ height: `${((d.value + (d.sub ?? 0)) / max) * 100}%` }}>
            {d.sub ? <div style={{ height: `${(d.sub / (d.value + d.sub)) * 100}%` }} className="w-full bg-amber-300" /> : null}
            <div style={{ height: `${(d.value / (d.value + (d.sub ?? 0))) * 100}%` }} className="w-full" />
          </div>
          <div className="h-2 w-full rounded-sm" style={{ backgroundColor: color }} />
          <div className="truncate text-[10px] text-slate-500" title={d.label}>{d.label}</div>
        </div>
      ))}
    </div>
  );
}

export function Donut({ segments, size = 140, thickness = 18, center }: { segments: { label: string; value: number; color: string }[]; size?: number; thickness?: number; center?: React.ReactNode }) {
  const total = Math.max(1, segments.reduce((a, s) => a + s.value, 0));
  const r = (size - thickness) / 2;
  const c = 2 * Math.PI * r;
  let offset = 0;
  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="#f1f5f9" strokeWidth={thickness} />
        {segments.map((s) => {
          const len = (s.value / total) * c;
          const el = (
            <circle key={s.label} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={s.color} strokeWidth={thickness}
              strokeDasharray={`${len} ${c - len}`} strokeDashoffset={-offset} strokeLinecap="butt" />
          );
          offset += len;
          return el;
        })}
      </svg>
      <div className="absolute text-center">{center}</div>
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string; value?: string | number }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5">
      {items.map((i) => (
        <div key={i.label} className="flex items-center gap-1.5 text-xs text-slate-600">
          <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: i.color }} />
          {i.label}{i.value != null && <span className="font-semibold text-slate-800">{i.value}</span>}
        </div>
      ))}
    </div>
  );
}
