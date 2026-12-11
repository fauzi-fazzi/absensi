/** Kerangka aplikasi: sidebar navigasi berbasis peran, topbar notifikasi. */
import React, { useEffect, useMemo, useState } from "react";
import { api, errMsg, ROLE_LABEL, type User } from "../lib/api";
import { can, canPerm, useAuth } from "../lib/auth";
import { Link, navigate, useRoute } from "../lib/router";
import { fmtRelative } from "../lib/format";
import { Avatar } from "./ui";

type NavItem = { to: string; label: string; icon: string; min?: "employee" | "manager" | "hrd" | "superadmin"; perm?: string; exact?: boolean };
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
  search: <><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.35-4.35" /></>,
  menu: <path d="M3 12h18M3 6h18M3 18h18" />,
};

export function Icon({ name, className = "h-5 w-5" }: { name: string; className?: string }) {
  return (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {ICONS[name] ?? ICONS.grid}
    </svg>
  );
}

const PAGE_TITLES: Record<string, string> = {
  "/": "Dashboard",
  "/attend": "Absen Saya",
  "/my-history": "Riwayat Absen",
  "/my-leave": "Pengajuan Saya",
  "/my-privacy": "Privasi & Data",
  "/permits": "Surat Digital",
  "/gate": "Izin Hari Ini (Gate)",
  "/profile": "Profil Saya",
  "/employees": "Data Karyawan",
  "/enrollment": "Enrollment Wajah",
  "/enrollment-batch": "Enrollment Video Cepat",
  "/enrollment-review": "Review Duplikat",
  "/attendance": "Monitoring Absensi",
  "/scan-logs": "Log Scan",
  "/anomalies": "Anomali & Review",
  "/leaves": "Persetujuan Izin",
  "/shifts": "Shift & Jadwal",
  "/locations": "Lokasi & Tugas Luar",
  "/devices": "Perangkat Kiosk",
  "/holidays": "Hari Libur",
  "/reports": "Laporan",
  "/exports": "Export",
  "/audit": "Audit Log",
  "/users": "Pengguna",
  "/permissions": "Role & Hak Akses",
  "/settings": "Pengaturan",
};

function pageTitle(path: string): string {
  if (PAGE_TITLES[path]) return PAGE_TITLES[path];
  if (path.startsWith("/employees/")) return "Detail Karyawan";
  return "FaceAttend";
}

const NAV: NavSection[] = [
  {
    title: "Absensi Saya",
    items: [
      { to: "/", label: "Beranda", icon: "grid", min: "employee", perm: "my_dashboard", exact: true },
      { to: "/attend", label: "Absen Saya", icon: "scan", min: "employee", perm: "attend" },
      { to: "/my-history", label: "Riwayat Saya", icon: "history", min: "employee", perm: "my_history" },
      { to: "/my-leave", label: "Pengajuan Saya", icon: "file", min: "employee", perm: "my_leave" },
      { to: "/profile", label: "Profil Saya", icon: "user", min: "employee", perm: "my_history" },
    ],
  },
  {
    title: "Persetujuan Karyawan",
    items: [
      { to: "/gate", label: "Izin Hari Ini (Gate)", icon: "shield", min: "employee", perm: "gate" },
      { to: "/leaves", label: "Persetujuan Izin", icon: "file", min: "employee", perm: "leaves_approval" },
      { to: "/permits", label: "Surat Digital", icon: "file", min: "hrd", perm: "leaves_approval" },
    ],
  },
  {
    title: "Absensi Tim",
    items: [
      { to: "/", label: "Dashboard", icon: "grid", min: "manager", perm: "dashboard", exact: true },
      { to: "/attendance", label: "Monitor Absensi", icon: "clock", min: "manager", perm: "dashboard" },
      { to: "/anomalies", label: "Anomali & Review", icon: "alert", min: "superadmin", perm: "anomalies" },
      { to: "/scan-logs", label: "Log Scan", icon: "camera", min: "superadmin", perm: "anomalies" },
    ],
  },
  {
    title: "SDM",
    items: [
      { to: "/employees", label: "Karyawan", icon: "users", min: "manager", perm: "employees" },
      { to: "/shifts", label: "Shift & Jadwal", icon: "clock", min: "hrd", perm: "shifts" },
      { to: "/locations", label: "Lokasi & Tugas Luar", icon: "pin", min: "manager", perm: "field_requests" },
      { to: "/holidays", label: "Hari Libur", icon: "calendar", min: "hrd", perm: "holidays" },
      { to: "/enrollment", label: "Enrollment Wajah", icon: "camera", min: "superadmin", perm: "enrollment" },
      { to: "/enrollment-batch", label: "Enrollment Video Cepat", icon: "camera", min: "superadmin", perm: "enrollment" },
    ],
  },
  {
    title: "Keamanan",
    items: [
      { to: "/enrollment-review", label: "Review Duplikat", icon: "shield", min: "superadmin", perm: "enrollment_review" },
      { to: "/devices", label: "Perangkat Kiosk", icon: "device", min: "superadmin", perm: "devices" },
      { to: "/audit", label: "Audit Log", icon: "shield", min: "superadmin", perm: "audit" },
      { to: "/kiosk", label: "Buka Kiosk", icon: "device", min: "superadmin", perm: "devices" },
    ],
  },
  {
    title: "Sistem",
    items: [
      { to: "/reports", label: "Laporan", icon: "file", min: "manager", perm: "reports" },
      { to: "/exports", label: "Export Data", icon: "file", min: "employee", perm: "reports" },
      { to: "/users", label: "Pengguna", icon: "user", min: "superadmin", perm: "users" },
      { to: "/permissions", label: "Role & Hak Akses", icon: "shield", min: "superadmin", perm: "permissions" },
      { to: "/settings", label: "Pengaturan", icon: "settings", min: "superadmin", perm: "settings" },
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
  const [menuQuery, setMenuQuery] = React.useState("");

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

  const MENU_ORDER = ["/", "/attend", "/attendance", "/my-history", "/gate", "/leaves", "/my-leave", "/permits", "/anomalies", "/scan-logs", "/employees", "/shifts", "/locations", "/holidays", "/enrollment", "/enrollment-batch", "/enrollment-review", "/devices", "/audit", "/kiosk", "/reports", "/exports", "/users", "/permissions", "/settings", "/profile"];
  const MENU_GROUPS = [
    { title: "Absensi & Persetujuan", paths: ["/", "/attend", "/attendance", "/my-history", "/gate", "/leaves", "/my-leave", "/permits", "/anomalies", "/scan-logs"] },
    { title: "SDM & Keamanan", paths: ["/employees", "/shifts", "/locations", "/holidays", "/enrollment", "/enrollment-batch", "/enrollment-review", "/devices", "/audit", "/kiosk"] },
    { title: "Laporan & Sistem", paths: ["/reports", "/exports", "/users", "/permissions", "/settings", "/profile"] },
  ];
  const menuGroups = useMemo(() => {
    const accessible = NAV.flatMap((s) => s.items.filter((i) => {
      if (!can(user, i.min ?? "employee") || !canPerm(user, i.perm)) return false;
      // Akun tanpa data karyawan (mis. Super Admin IT) tidak perlu menu absensi pribadi.
      const personalPerms = ["my_dashboard", "attend", "my_history", "my_leave"];
      if (!user?.employee_id && personalPerms.includes(i.perm ?? "") && i.to !== "/profile") return false;
      return true;
    }));
    // Satu path hanya boleh muncul sekali. Untuk "/" pilih Dashboard (bukan Beranda)
    // agar manager/HRD/Super Admin tidak melihat dua menu yang sama.
    const preferred = new Map<string, NavItem>();
    for (const i of accessible) preferred.set(i.to, i);
    const deduped = accessible.filter((i) => preferred.get(i.to) === i);
    const rank = (to: string) => (user?.role === "security" && to === "/gate" ? -1 : MENU_ORDER.indexOf(to));
    const sorted = [...deduped].sort((a, b) => (rank(a.to) < 0 ? 99 : rank(a.to)) - (rank(b.to) < 0 ? 99 : rank(b.to)));
    return MENU_GROUPS
      .map((g) => ({ title: g.title, items: sorted.filter((i) => g.paths.includes(i.to)) }))
      .filter((g) => g.items.length);
  }, [user]);

  const menuItems = useMemo(() => menuGroups.flatMap((g) => g.items), [menuGroups]);
  const query = menuQuery.trim().toLowerCase();
  const filteredGroups = useMemo(() => {
    if (!query) return menuGroups;
    const items = menuItems.filter((i) => i.label.toLowerCase().includes(query));
    return items.length ? [{ title: "Hasil pencarian", items }] : [];
  }, [query, menuItems, menuGroups]);

  const isActive = (item: NavItem) => item.exact ? path === item.to : path === item.to || path.startsWith(item.to + "/");
  const isHome = path === "/" || (user?.role === "security" && path === "/gate");
  const isEmployeeHome = user?.role === "employee" && path === "/";

  const goBack = () => {
    if (window.history.length > 1) window.history.back();
    else navigate("/");
  };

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
            <div className="text-[15px] font-bold text-white leading-tight">Presensi Face ID</div>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">PT Amarilys Karisma Gemilang</div>
          </div>
        </div>
        <nav aria-label="Menu utama" className="h-[calc(100vh-4rem-4.75rem)] overflow-y-auto px-3 py-3">
          {menuItems.length > 6 && (
            <div className="relative mb-2">
              <Icon name="search" className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-500" />
              <input
                value={menuQuery}
                onChange={(e) => setMenuQuery(e.target.value)}
                placeholder="Cari menu..."
                aria-label="Cari menu"
                className="w-full rounded-lg border border-slate-700/70 bg-slate-800/70 py-2 pl-8 pr-8 text-xs text-slate-200 placeholder:text-slate-500 focus:border-brand-500 focus:outline-none"
              />
              {menuQuery && (
                <button type="button" onClick={() => setMenuQuery("")} aria-label="Hapus pencarian menu"
                  className="absolute right-1.5 top-1.5 rounded-md p-1 text-slate-500 hover:bg-slate-700 hover:text-white">
                  <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M18 6L6 18M6 6l12 12" /></svg>
                </button>
              )}
            </div>
          )}
          {filteredGroups.map((group, gi) => (
            <div key={group.title} className={gi > 0 ? "mt-3" : ""}>
              <div className="px-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">{group.title}</div>
              {group.items.map((item) => (
                <Link key={item.to + item.label} to={item.to} onClick={() => { setSidebarOpen(false); setMenuQuery(""); }}
                  aria-current={isActive(item) ? "page" : undefined}
                  className={`group relative mb-0.5 flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition ${isActive(item) ? "bg-brand-600 font-medium text-white shadow-sm shadow-brand-900/30" : "text-slate-300 hover:bg-slate-800 hover:text-white"}`}>
                  <Icon name={item.icon} className={`h-[18px] w-[18px] ${isActive(item) ? "text-white" : "text-slate-400 group-hover:text-white"}`} />
                  <span className="truncate">{item.label}</span>
                </Link>
              ))}
            </div>
          ))}
          {query && filteredGroups.length === 0 && (
            <div className="px-2 py-6 text-center text-xs text-slate-500">Menu tidak ditemukan.</div>
          )}
        </nav>
        <div className="absolute bottom-0 w-full border-t border-slate-800 bg-slate-900 p-3">
          <div className="flex items-center gap-2.5 rounded-lg px-2 py-1.5 hover:bg-slate-800/60">
            <Avatar name={user?.employee_name ?? user?.email ?? "-"} src={user?.photo_url} size={34} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-white">{user?.employee_name ?? user?.email}</div>
              <div className="truncate text-[11px] text-slate-500">{ROLE_LABEL[user?.role ?? ""] ?? user?.role ?? ""}</div>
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
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-brand-800/30 bg-gradient-to-r from-brand-700 via-brand-600 to-indigo-600 px-4 text-white shadow-md sm:px-6">
          <button
            className="flex h-10 w-10 flex-none items-center justify-center rounded-xl border border-white/25 bg-white/10 text-white transition hover:bg-white/20 lg:hidden"
            aria-label="Buka menu"
            title="Buka menu"
            onClick={() => setSidebarOpen(true)}
          >
            <Icon name="menu" />
          </button>
          {!isHome && (
            <button
              onClick={goBack}
              title="Kembali"
              aria-label="Kembali"
              className="flex h-10 w-10 flex-none items-center justify-center rounded-xl border border-white/25 bg-white/15 text-white shadow-sm transition hover:border-white/40 hover:bg-white/25"
            >
              <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2.4">
                <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
              </svg>
            </button>
          )}
          {isEmployeeHome ? (
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-white">Halo, {user?.employee_name?.split(" ")[0] ?? "Karyawan"}</div>
              <div className="truncate text-[11px] text-white/70">
                {new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "2-digit", month: "short", year: "numeric" }).format(new Date())}
              </div>
            </div>
          ) : (
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-white">{pageTitle(path)}</div>
              <div className="truncate text-[11px] text-white/70">
                {user?.role === "employee" ? (user?.position ?? "-") : (ROLE_LABEL[user?.role ?? ""] ?? user?.role ?? "")}
              </div>
            </div>
          )}
          <div className="flex-1" />
          <div className="relative">
            <button className="relative rounded-lg p-2 text-white/85 hover:bg-white/15 hover:text-white" onClick={() => { setNotifOpen(!notifOpen); setUserMenu(false); }}>
              <Icon name="bell" />
              {unread > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">{unread > 99 ? "99+" : unread}</span>}
            </button>
            {notifOpen && (
              <div className="fade-up absolute right-0 mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-xl">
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
          <button onClick={() => setUserMenu(!userMenu)} className="flex items-center gap-2 rounded-full border border-white/25 bg-white/10 py-1 pl-1 pr-2.5 text-white transition hover:bg-white/20">
            <Avatar name={user?.employee_name ?? user?.email} src={user?.photo_url} size={30} />
            <div className="hidden text-left sm:block">
              <div className="max-w-[130px] truncate text-xs font-semibold text-white">{user?.employee_name ?? user?.email}</div>
              <div className="text-[10px] text-white/70">{ROLE_LABEL[user?.role ?? ""] ?? user?.role}</div>
            </div>
            <svg className="hidden h-4 w-4 text-white/70 sm:block" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 9l6 6 6-6" />
            </svg>
          </button>
          {userMenu && (
            <div className="fade-up absolute right-4 top-14 w-52 overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-900 shadow-xl">
              <div className="border-b border-slate-100 px-4 py-3">
                <div className="text-sm font-semibold">{user?.employee_name ?? user?.email}</div>
                <div className="text-xs text-slate-500">{user?.email}</div>
              </div>
              {user?.employee_id && (
                <Link to="/profile" className="block px-4 py-2.5 text-sm hover:bg-slate-50" onClick={() => setUserMenu(false)}>Profil &amp; Keamanan</Link>
              )}
              <button className="block w-full px-4 py-2.5 text-left text-sm text-red-600 hover:bg-red-50"
                onClick={() => logout().then(() => navigate("/login"))}>Keluar</button>
            </div>
          )}
        </header>
        <main className="mx-auto w-full max-w-[1400px] flex-1 px-4 py-5 sm:px-6">{children}</main>
        <footer className="px-6 pb-6 pt-2 text-center text-[11px] text-slate-400">
          Presensi Face ID v1.0 — data biometrik disimpan sebagai template terenkripsi, bukan foto (UU PDP No. 27/2022).
        </footer>
      </div>
    </div>
  );
}
