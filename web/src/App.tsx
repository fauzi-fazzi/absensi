/** Definisi rute aplikasi. */
import React from "react";
import { useAuth } from "./lib/auth";
import { matchRoute, navigate, useRoute } from "./lib/router";
import { Layout } from "./components/Layout";
import { Spinner } from "./components/ui";
import { LoginPage } from "./pages/Login";
import { DashboardPage } from "./pages/Dashboard";
import { KioskPage } from "./pages/Kiosk";
import { AttendPage } from "./pages/Attend";
import { EnrollmentPage } from "./pages/Enrollment";
import { EnrollmentReviewPage } from "./pages/EnrollmentReview";
import { MyHistoryPage } from "./pages/MyHistory";
import { MyLeavePage } from "./pages/MyLeave";
import { MyPrivacyPage } from "./pages/MyPrivacy";
import { ProfilePage } from "./pages/Profile";
import { EmployeesPage } from "./pages/Employees";
import { EmployeeDetailPage } from "./pages/EmployeeDetail";
import { AttendanceMonitorPage } from "./pages/AttendanceMonitor";
import { ScanLogsPage } from "./pages/ScanLogs";
import { AnomaliesPage } from "./pages/Anomalies";
import { LeavesPage } from "./pages/Leaves";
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

export function App() {
  const { user, loading } = useAuth();
  const { path } = useRoute();

  // Karyawan diarahkan ke halaman absen sebagai beranda
  React.useEffect(() => {
    if (user?.role === "employee" && path === "/") navigate("/attend", true);
  }, [user, path]);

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

  // Halaman publik perangkat kiosk (registrasi via kode + device token)
  if (path === "/kiosk") return <KioskPage />;

  if (!user) {
    if (path !== "/login") navigate("/login", true);
    return <LoginPage />;
  }

  // Karyawan diarahkan ke halaman absen sebagai beranda
  if (user?.role === "employee" && path === "/") return null;

  const page = (() => {
    if (path === "/" || path === "/login") return <DashboardPage />;
    if (path === "/attend") return <AttendPage />;
    if (path === "/enrollment") return <EnrollmentPage />;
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
    if (path === "/shifts") return <ShiftsPage />;
    if (path === "/locations") return <LocationsPage />;
    if (path === "/devices") return <DevicesPage />;
    if (path === "/holidays") return <HolidaysPage />;
    if (path === "/reports") return <ReportsPage />;
    if (path === "/exports") return <ExportsPage />;
    if (path === "/audit") return <AuditPage />;
    if (path === "/users") return <UsersPage />;
    if (path === "/settings") return <SettingsPage />;
    const detail = matchRoute(path, "/employees/:id");
    if (detail) return <EmployeeDetailPage id={Number(detail.id)} />;
    return <NotFoundPage />;
  })();

  return <Shell>{page}</Shell>;
}
