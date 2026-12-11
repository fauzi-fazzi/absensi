/** Definisi rute aplikasi. */
import React from "react";
import { useAuth, canPerm } from "./lib/auth";
import { matchRoute, navigate, useRoute } from "./lib/router";
import { Layout } from "./components/Layout";
import { Spinner, Card, EmptyState } from "./components/ui";
import { LoginPage } from "./pages/Login";
import { DashboardPage } from "./pages/Dashboard";
import { KioskPage } from "./pages/Kiosk";
import { AttendPage } from "./pages/Attend";
import { EnrollmentPage } from "./pages/Enrollment";
import { EnrollmentBatchPage } from "./pages/EnrollmentBatch";
import { EnrollmentReviewPage } from "./pages/EnrollmentReview";
import { MyHistoryPage } from "./pages/MyHistory";
import { MyLeavePage } from "./pages/MyLeave";
import { MyPrivacyPage } from "./pages/MyPrivacy";
import { EmployeeDashboardPage } from "./pages/EmployeeDashboard";
import { GatePage } from "./pages/Gate";
import { VerifyPermitPage } from "./pages/VerifyPermit";
import { ProfilePage } from "./pages/Profile";
import { EmployeesPage } from "./pages/Employees";
import { EmployeeDetailPage } from "./pages/EmployeeDetail";
import { AttendanceMonitorPage } from "./pages/AttendanceMonitor";
import { ScanLogsPage } from "./pages/ScanLogs";
import { AnomaliesPage } from "./pages/Anomalies";
import { LeavesPage } from "./pages/Leaves";
import { PermitsPage } from "./pages/Permits";
import { ShiftsPage } from "./pages/Shifts";
import { LocationsPage } from "./pages/Locations";
import { DevicesPage } from "./pages/Devices";
import { HolidaysPage } from "./pages/Holidays";
import { ReportsPage } from "./pages/Reports";
import { ExportsPage } from "./pages/Exports";
import { AuditPage } from "./pages/Audit";
import { SettingsPage } from "./pages/Settings";
import { UsersPage } from "./pages/Users";
import { NotFoundPage } from "./pages/NotFound";

function Shell({ children }: { children: React.ReactNode }) {
  return <Layout>{children}</Layout>;
}

/** Izin yang dibutuhkan tiap halaman admin (mencegah pemanggilan API tanpa hak). */
const ROUTE_PERM: [string, string][] = [
  ["/attendance", "dashboard"], ["/scan-logs", "anomalies"], ["/anomalies", "anomalies"],
  ["/employees", "employees"], ["/enrollment", "enrollment_self"], ["/enrollment-batch", "enrollment"],
  ["/enrollment-review", "enrollment_review"], ["/shifts", "shifts"], ["/locations", "field_requests"],
  ["/devices", "devices"], ["/holidays", "holidays"], ["/reports", "reports"], ["/exports", "reports"],
  ["/audit", "audit"], ["/users", "users"], ["/permissions", "permissions"], ["/settings", "settings"], ["/leaves", "leaves_approval"],
  ["/permits", "leaves_approval"],
];

function routePermission(path: string): string | null {
  const hit = ROUTE_PERM.find(([p]) => path === p || path.startsWith(p + "/"));
  return hit ? hit[1] : null;
}

/** Halaman pribadi (absensi sendiri, pengajuan, profil). */
const PERSONAL_PATHS = ["/", "/attend", "/my-history", "/my-leave", "/my-privacy", "/profile", "/enrollment"];
function isPersonalPath(path: string): boolean {
  return PERSONAL_PATHS.some((p) => path === p || path.startsWith(p + "/"));
}
/** Security: halaman pribadi + Gate + Persetujuan Izin (approver tahap 2). */
function isSecurityPath(path: string): boolean {
  return path === "/gate" || path === "/leaves" || isPersonalPath(path);
}

export function App() {
  const { user, loading } = useAuth();
  const { path } = useRoute();

  // Beranda karyawan & gate security; akun tanpa akses dashboard tidak pernah memanggil API dashboard.
  React.useEffect(() => {
    if (!user) return;
    if (path === "/login") { navigate(user.role === "security" ? "/gate" : "/", true); return; }
    if (user.role === "security") {
      // Security tetap bisa absen, melihat riwayat, mengajukan izin, dan menyetujui izin.
      if (!isSecurityPath(path)) { navigate("/gate", true); return; }
      return;
    }
    if (user.role === "employee" && !isPersonalPath(path)) navigate("/", true);
    // Akun tanpa data karyawan (Super Admin IT) tidak bisa memakai halaman absensi pribadi.
    const personalOnly = ["/attend", "/my-history", "/my-leave", "/my-privacy"];
    if (!user.employee_id && personalOnly.includes(path)) navigate("/", true);
  }, [user, path]);

  // Sesi berakhir → pindah ke login (kiosk tetap halaman publik).
  React.useEffect(() => {
    if (!loading && !user && path !== "/login" && path !== "/kiosk" && !path.startsWith("/verify/")) navigate("/login", true);
  }, [loading, user, path]);

  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center">
        <div className="text-center">
          <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-600 text-white shadow-lg">
            <svg className="h-7 w-7 animate-pulse" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8"><path strokeLinecap="round" d="M4 8V6a2 2 0 012-2h2M16 4h2a2 2 0 012 2v2M20 16v2a2 2 0 01-2 2h-2M8 20H6a2 2 0 01-2-2v-2M9 12h6" /></svg>
          </div>
          <Spinner label="Menyiapkan FaceAttend..." />
        </div>
      </div>
    );
  }

  // Halaman publik verifikasi surat digital (QR/kode)
  const verifyMatch = matchRoute(path, "/verify/:code");
  if (verifyMatch) return <VerifyPermitPage code={verifyMatch.code} />;

  // Halaman publik perangkat kiosk (registrasi via kode + device token)
  if (path === "/kiosk") return <KioskPage />;

  if (!user) return <LoginPage />;

  // Jangan render halaman admin untuk peran tanpa akses (mencegah toast "Fitur tidak diizinkan").
  if (path === "/login") return null;
  const employeeAllowed = isPersonalPath(path);
  if (user.role === "employee" && !employeeAllowed) return null;
  if (user.role === "security" && !isSecurityPath(path)) return null;

  // Peran pengelola: tampilkan pesan ramah (bukan toast error) bila izin halaman dicabut.
  if (user.role === "manager" || user.role === "hrd" || user.role === "superadmin") {
    const required = routePermission(path);
    if (required && !canPerm(user, required)) {
      return (
        <Shell>
          <Card className="card-pad">
            <EmptyState title="Halaman tidak tersedia" description="Akun Anda tidak memiliki akses ke halaman ini. Hubungi Super Admin bila perlu." />
          </Card>
        </Shell>
      );
    }
  }

  const page = (() => {
    if (path === "/") {
      if (user.role === "employee") return <EmployeeDashboardPage />;
      if (user.role === "security") return <GatePage />;
      return <DashboardPage />;
    }
    if (path === "/gate") return <GatePage />;
    if (path === "/attend") return <AttendPage />;
    if (path === "/enrollment") return <EnrollmentPage />;
    if (path === "/enrollment-batch") return <EnrollmentBatchPage />;
    if (path === "/enrollment-review") return <EnrollmentReviewPage />;
    if (path === "/my-history") return <MyHistoryPage />;
    if (path === "/my-leave") return <MyLeavePage />;
    if (path === "/my-privacy") return <MyPrivacyPage />;
    if (path === "/profile") return <ProfilePage />;
    if (path === "/employees") return <EmployeesPage />;
    if (path === "/attendance") return <AttendanceMonitorPage />;
    if (path === "/scan-logs") return <ScanLogsPage />;
    if (path === "/anomalies") return <AnomaliesPage />;
    if (path === "/leaves") return <LeavesPage />;
    if (path === "/permits") return <PermitsPage />;
    if (path === "/shifts") return <ShiftsPage />;
    if (path === "/locations") return <LocationsPage />;
    if (path === "/devices") return <DevicesPage />;
    if (path === "/holidays") return <HolidaysPage />;
    if (path === "/reports") return <ReportsPage />;
    if (path === "/exports") return <ExportsPage />;
    if (path === "/audit") return <AuditPage />;
    if (path === "/users") return <UsersPage initialTab="users" />;
    if (path === "/permissions") return <UsersPage initialTab="roles" />;
    if (path === "/settings") return <SettingsPage />;
    const detail = matchRoute(path, "/employees/:id");
    if (detail) return <EmployeeDetailPage id={Number(detail.id)} />;
    return <NotFoundPage />;
  })();

  return <Shell>{page}</Shell>;
}
