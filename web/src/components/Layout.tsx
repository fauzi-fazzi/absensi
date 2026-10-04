/** Kerangka aplikasi: sidebar navigasi berbasis peran, topbar notifikasi. */
import React, { useEffect, useMemo, useState } from "react";
import { api, errMsg, type User } from "../lib/api";
import { can, useAuth } from "../lib/auth";
import { Link, navigate, useRoute } from "../lib/router";
import { fmtRelative } from "../lib/format";
import { Avatar } from "./ui";

type NavItem = { to: string; label: string; icon: string; min?: "employee" | "manager" | "hrd" | "superadmin"; exact?: boolean };
type NavSection = { title: string; items: NavItem[] };

const ICONS: Record<string, React.ReactNode> = {
  grid: <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />,
  scan: <path d="M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2M9 12h6M12 9v6" />,
  history: <path d="M12 8v4l3 3M3.05 11a9 9 0 1117.9 0M3 4v7h7" />,
  users: <path d="M16 21v-2a4 4 0 00-4-4H6a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM22 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75" />,
  camera: <path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2zM12 17a4 4 0 100-8 4 4 0 000 8z" />,
  calendar: <path d="M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2z" />,
  clock: <path d="M12 22a10 10 0 100-20 10 10 0 000 20zM12 6v6l4 2" />,
  pin: <path d="M21 10c0 7-9 12-9 12s-9-5-9-12a9 9 0 1118 0zM12 13a3 3 0 100-6 3 3 0 000 6z" />,
  device: <path d="M4 4h13a2 2 0 012 2v12a2 2 0 01-2 2H4a2 2 0 01-2-2V6a2 2 0 012-2zM19 8h3v8h-3M7 20h8" />,
  alert: <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0zM12 9v4M12 17h.01" />,
  file: <path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8zM14 2v6h6M16 13H8M16 17H8M10 9H8" />,
  shield: <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />,
  settings: <path d="M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.65 1.65 0 00.33 1.82l.06.06a2 2 0 11-2.83 2.83l-.06-.06a1.65 1.65 0 00-1.82-.33 1.65 1.65 0 00-1 1.51V21a2 2 0 11-4 0v-.09a1.65 1.65 0 00-1-1.51 1.65 1.65 0 00-1.82.33l-.06.06a2 2 0 11-2.83-2.83l.06-.06a1.65 1.65 0 00.33-1.82 1.65 1.65 0 00-1.51-1H3a2 2 0 110-4h.09a1.65 1.65 0 001.51-1 1.65 1.65 0 00-.33-1.82l-.06-.06a2 2 0 112.83-2.83l.06.06a1.65 1.65 0 001.82.33h.09a1.65 1.65 0 001-1.51V3a2 2 0 114 0v.09a1.65 1.65 0 001 1.51h.09a1.65 1.65 0 001.82-.33l.06-.06a2 2 0 112.83 2.83l-.06.06a1.65 1.65 0 00-.33 1.82v.09a1.65 1.65 0 001.51 1H21a2 2 0 110 4h-.09a1.65 1.65 0 00-1.51 1z" />,
  user: <path d="M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z" />,
  logout: <path d="M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9" />,
  bell: <path d="M18 8A6 6 0 006 8c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 01-3.46 0" />,
  menu: <path d="M3 12h18M3 6h18M3 18h18" />,
};

export function Icon({ name, className = "h-5 w-5" }: { name: string; className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {ICONS[name] ?? ICONS.grid}
    </svg>
  );
}

const NAV: NavSection[] = [
  {
    title: "Absensi",
    items: [
      { to: "/attend", label: "Absen Saya", icon: "scan", min: "employee" },
      { to: "/my-history", label: "Riwayat Saya", icon: "history", min: "employee" },
      { to: "/", label: "Dashboard", icon: "grid", min: "manager", exact: true },
      { to: "/attendance", label: "Monitor Absensi", icon: "clock", min: "manager" },
      { to: "/scan-logs", label: "Log Scan", icon: "camera", min: "manager" },
      { to: "/anomalies", label: "Anomali", icon: "alert", min: "manager" },
    ],
  },
  {
    title: "SDM",
    items: [
      { to: "/employees", label: "Karyawan", icon: "users", min: "manager" },
      { to: "/enrollment", label: "Enrollment Wajah", icon: "camera", min: "hrd" },
      { to: "/enrollment-review", label: "Review Duplikat", icon: "shield", min: "hrd" },
      { to: "/shifts", label: "Shift & Jadwal", icon: "clock", min: "hrd" },
      { to: "/locations", label: "Lokasi & Geofence", icon: "pin", min: "hrd" },
      { to: "/holidays", label: "Hari Libur", icon: "calendar", min: "hrd" },
    ],
  },
  {
    title: "Pengajuan",
    items: [
      { to: "/leaves", label: "Persetujuan Izin", icon: "file", min: "manager" },
      { to: "/my-leave", label: "Pengajuan Saya", icon: "file", min: "employee" },
    ],
  },
  {
    title: "Laporan & Sistem",
    items: [
      { to: "/reports", label: "Laporan", icon: "file", min: "manager" },
      { to: "/exports", label: "Export Saya", icon: "file", min: "employee" },
      { to: "/devices", label: "Perangkat Kiosk", icon: "device", min: "hrd" },
      { to: "/audit", label: "Audit Log", icon: "shield", min: "hrd" },
      { to: "/users", label: "Pengguna & Role", icon: "user", min: "superadmin" },
      { to: "/settings", label: "Pengaturan", icon: "settings", min: "hrd" },
      { to: "/my-privacy", label: "Privasi Saya", icon: "shield", min: "employee" },
      { to: "/profile", label: "Profil", icon: "user", min: "employee" },
    ],
  },
];

export function Layout({ children }: { children: React.ReactNode }) {
  const { user, logout } = useAuth();
  const { path } = useRoute();
  const [sidebarOpen, setSidebarOpen] = React.useState(false);
  const [notifOpen, setNotifOpen] = React.useState(false);
  const [notifs, setNotifs] = React.useState<any[]>([]);
  const [unread, setUnread] = React.useState(0);
  const [userMenu, setUserMenu] = React.useState(false);

  const loadNotifs = React.useCallback(async () => {
    try {
      const data = await api<{ items: any[]; unread: number }>("/api/notifications?limit=20");
      setNotifs(data.items); setUnread(data.unread);
    } catch { /* offline */ }
  }, []);

  useEffect(() => {
    loadNotifs();
    const t = setInterval(loadNotifs, 30_000);
    return () => clearInterval(t);
  }, [loadNotifs]);

  const sections = useMemo(() => NAV.map((s) => ({
    ...s, items: s.items.filter((i) => can(user, i.min ?? "employee")),
  })).filter((s) => s.items.length), [user]);

  const isActive = (item: NavItem) => item.exact ? path === item.to : path === item.to || path.startsWith(item.to + "/");

  const markRead = async () => {
    try { await api("/api/notifications/read", { body: {} }); setUnread(0); setNotifs((n) => n.map((x) => ({ ...x, is_read: 1 }))); } catch { /* */ }
  };

  return (
    <div className="flex min-h-screen">
      {/* Sidebar */}
      <aside className={`fixed inset-y-0 left-0 z-40 w-[264px] transform bg-slate-900 text-slate-300 transition-transform lg:translate-x-0 ${sidebarOpen ? "translate-x-0" : "-translate-x-full"}`}>
        <div className="flex h-16 items-center gap-2.5 border-b border-slate-800 px-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 text-white">
            <Icon name="scan" className="h-5 w-5" />
          </div>
          <div>
            <div className="text-[15px] font-bold text-white">FaceAttend</div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">Face Recognition Attendance</div>
          </div>
        </div>
        <nav className="h-[calc(100vh-4rem-4rem)] overflow-y-auto px-3 py-4">
          {sections.map((s) => (
            <div key={s.title} className="mb-4">
              <div className="px-2 pb-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500">{s.title}</div>
              {s.items.map((item) => (
                <Link key={item.to} to={item.to} onClick={() => setSidebarOpen(false)}
                  className={`mb-0.5 flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition ${isActive(item) ? "bg-brand-600 font-medium text-white" : "hover:bg-slate-800 hover:text-white"}`}>
                  <Icon name={item.icon} className="h-[18px] w-[18px]" />
                  {item.label}
                </Link>
              ))}
            </div>
          ))}
          {user?.role === "superadmin" && (
            <Link to="/kiosk" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-slate-400 hover:bg-slate-800 hover:text-white">
              <Icon name="device" className="h-[18px] w-[18px]" /> Kiosk Mode
            </Link>
          )}
        </nav>
        <div className="absolute bottom-0 w-full border-t border-slate-800 p-3">
          <div className="flex items-center gap-2.5 rounded-lg px-2 py-1.5">
            <Avatar name={user?.employee_name ?? user?.email} src={user?.photo_url} size={34} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-white">{user?.employee_name ?? user?.email}</div>
              <div className="truncate text-[11px] text-slate-500">{user?.role}</div>
            </div>
            <button onClick={() => logout().then(() => navigate("/login"))} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-white" title="Keluar">
              <Icon name="logout" className="h-4 w-4" />
            </button>
          </div>
        </div>
      </aside>

      {sidebarOpen && <div className="fixed inset-0 z-30 bg-slate-900/50 lg:hidden" onClick={() => setSidebarOpen(false)} />}

      {/* Main */}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-[264px]">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-slate-200 bg-white/95 px-4 backdrop-blur sm:px-6">
          <button className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 lg:hidden" onClick={() => setSidebarOpen(true)}>
            <Icon name="menu" />
          </button>
          <div className="flex-1" />
          <div className="relative">
            <button className="relative rounded-lg p-2 text-slate-500 hover:bg-slate-100" onClick={() => { setNotifOpen(!notifOpen); setUserMenu(false); }}>
              <Icon name="bell" />
              {unread > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">{unread > 99 ? "99+" : unread}</span>}
            </button>
            {notifOpen && (
              <div className="fade-up absolute right-0 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
                <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5">
                  <span className="text-sm font-semibold">Notifikasi</span>
                  <button className="text-xs text-brand-600 hover:underline" onClick={markRead}>Tandai dibaca</button>
                </div>
                <div className="max-h-96 overflow-y-auto">
                  {notifs.length === 0 && <div className="px-4 py-8 text-center text-sm text-slate-400">Tidak ada notifikasi</div>}
                  {notifs.map((n) => (
                    <div key={n.id} className={`border-b border-slate-50 px-4 py-2.5 ${n.is_read ? "" : "bg-brand-50/50"}`}>
                      <div className="text-sm font-medium text-slate-800">{n.title}</div>
                      {n.body && <div className="mt-0.5 text-xs text-slate-500">{n.body}</div>}
                      <div className="mt-1 flex items-center justify-between text-[11px] text-slate-400">
                        <span>{fmtRelative(n.created_at)}</span>
                        {n.link && <a href={`#${n.link.replace(/^#/, "")}`} className="text-brand-600 hover:underline" onClick={() => setNotifOpen(false)}>Buka</a>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
          <button onClick={() => setUserMenu(!userMenu)} className="rounded-full">
            <Avatar name={user?.employee_name ?? user?.email} src={user?.photo_url} size={34} />
          </button>
          {userMenu && (
            <div className="fade-up absolute right-4 top-14 w-52 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
              <div className="border-b border-slate-100 px-4 py-3">
                <div className="text-sm font-semibold">{user?.employee_name ?? user?.email}</div>
                <div className="text-xs text-slate-500">{user?.email}</div>
              </div>
              <Link to="/profile" className="block px-4 py-2.5 text-sm hover:bg-slate-50" onClick={() => setUserMenu(false)}>Profil & Keamanan</Link>
              <button className="block w-full px-4 py-2.5 text-left text-sm text-red-600 hover:bg-red-50"
                onClick={() => logout().then(() => navigate("/login"))}>Keluar</button>
            </div>
          )}
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-5 sm:px-6">{children}</main>
        <footer className="px-6 pb-6 pt-2 text-center text-[11px] text-slate-400">
          FaceAttend v1.0 — data biometrik disimpan sebagai template terenkripsi, bukan foto (UU PDP No. 27/2022).
        </footer>
      </div>
    </div>
  );
}
