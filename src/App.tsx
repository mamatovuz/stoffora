import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { Protected, useAuth } from "./auth";
import { homePage } from "@/lib/permissions";
import { Shell } from "./components/Shell";
const LoginPage = lazy(() =>
  import("./pages/Login").then((m) => ({ default: m.LoginPage })),
);
const SetupPage = lazy(() =>
  import("./pages/Login").then((m) => ({ default: m.SetupPage })),
);
const UsersPage = lazy(() =>
  import("./pages/Directory").then((m) => ({ default: m.UsersPage })),
);
const DashboardPage = lazy(() =>
  import("./pages/Dashboard").then((m) => ({ default: m.DashboardPage })),
);
const EmployeesPage = lazy(() =>
  import("./pages/Employees").then((m) => ({ default: m.EmployeesPage })),
);
const EmployeeFormPage = lazy(() =>
  import("./pages/Employees").then((m) => ({ default: m.EmployeeFormPage })),
);
const DismissedPage = lazy(() =>
  import("./pages/Employees").then((m) => ({ default: m.DismissedPage })),
);
const EmployeeProfilePage = lazy(() =>
  import("./pages/Employees").then((m) => ({ default: m.EmployeeProfilePage })),
);
const AttendancePage = lazy(() =>
  import("./pages/Attendance").then((m) => ({ default: m.AttendancePage })),
);
const BranchesPage = lazy(() =>
  import("./pages/Branches").then((m) => ({ default: m.BranchesPage })),
);
const SchedulesPage = lazy(() =>
  import("./pages/Schedules").then((m) => ({ default: m.SchedulesPage })),
);
const LeavePage = lazy(() =>
  import("./pages/Leave").then((m) => ({ default: m.LeavePage })),
);
const PayrollPage = lazy(() =>
  import("./pages/Finance").then((m) => ({ default: m.PayrollPage })),
);
const ReportsPage = lazy(() =>
  import("./pages/Finance").then((m) => ({ default: m.ReportsPage })),
);
const AnnouncementsPage = lazy(() =>
  import("./pages/Communication").then((m) => ({
    default: m.AnnouncementsPage,
  })),
);
const NotificationsPage = lazy(() =>
  import("./pages/Communication").then((m) => ({
    default: m.NotificationsPage,
  })),
);
const AttendanceRequestsPage = lazy(() =>
  import("./pages/AttendanceRequests").then((m) => ({ default: m.AttendanceRequestsPage })),
);
const AdvancesPage = lazy(() => import("./pages/Money").then((m) => ({ default: m.AdvancesPage })));
const AssetsPage = lazy(() => import("./pages/People").then((m) => ({ default: m.AssetsPage })));
const TimesheetPage = lazy(() => import("./components/PayrollWorkspace").then((m) => ({ default: m.TimesheetPage })));
const WorkspacePage = lazy(() => import("./pages/Workspace").then((m) => ({ default: m.WorkspacePage })));
const InboxPage = lazy(() => import("./pages/Workspace").then((m) => ({ default: m.InboxPage })));
const FinancePage = lazy(() => import("./pages/Money").then((m) => ({ default: m.FinancePage })));
const RewardsPage = lazy(() => import("./pages/Money").then((m) => ({ default: m.RewardsPage })));
const FinesPage = lazy(() => import("./pages/Money").then((m) => ({ default: m.FinesPage })));
const AuditPage = lazy(() =>
  import("./pages/Communication").then((m) => ({ default: m.AuditPage })),
);
const DirectoryPage = lazy(() =>
  import("./pages/Directory").then((m) => ({ default: m.DirectoryPage })),
);
const RolesPage = lazy(() =>
  import("./pages/Directory").then((m) => ({ default: m.RolesPage })),
);
const SettingsPage = lazy(() =>
  import("./pages/Settings").then((m) => ({ default: m.SettingsPage })),
);
const AttendanceGridPage = lazy(() => import("./pages/AttendanceGrid").then((m) => ({ default: m.AttendanceGridPage })));
const CalendarPage = lazy(() =>
  import("./pages/Calendar").then((m) => ({ default: m.CalendarPage })),
);
const QrScreen = lazy(() =>
  import("./pages/QrScreen").then((m) => ({ default: m.QrScreen })),
);
const SuperAdminApp = lazy(() => import("./pages/superadmin/Layout").then((m) => ({ default: m.SuperAdminApp })));
const PreviewEntry = lazy(() => import("./pages/PreviewEntry").then((m) => ({ default: m.PreviewEntry })));
const SupportPage = lazy(() => import("./pages/Support").then((m) => ({ default: m.SupportPage })));
const PrivacyPage = lazy(() => import("./pages/public/PrivacyPage").then((m) => ({ default: m.PrivacyPage })));
const TermsPage = lazy(() => import("./pages/public/TermsPage").then((m) => ({ default: m.TermsPage })));
const SupportCenterPage = lazy(() => import("./pages/public/SupportCenterPage").then((m) => ({ default: m.SupportCenterPage })));
const AiSettingsPage = lazy(() => import("./pages/AiSettings").then((m) => ({ default: m.AiSettingsPage })));
const McpSettingsPage = lazy(() => import("./pages/Mcp").then((m) => ({ default: m.McpSettingsPage })));
const ConnectPage = lazy(() => import("./pages/Mcp").then((m) => ({ default: m.ConnectPage })));
const CorporatePortalApp = lazy(() => import("./pages/CorporatePortal").then((m) => ({ default: m.CorporatePortalApp })));
const AnalyticsPage = lazy(() =>
  import("./pages/Analytics").then((m) => ({ default: m.AnalyticsPage })),
);
const RegistrationsPage = lazy(() =>
  import("./pages/Registrations").then((m) => ({ default: m.RegistrationsPage })),
);
const MapPage = lazy(() => import("./pages/MapPage").then((m) => ({ default: m.MapPage })));
const HelpdeskPage = lazy(() =>
  import("./pages/Helpdesk").then((m) => ({ default: m.HelpdeskPage })),
);
const IdCardPage = lazy(() => import("./pages/IdCard").then((m) => ({ default: m.IdCardPage })));
const MiniAppPage = lazy(() =>
  import("./pages/MiniApp").then((m) => ({ default: m.MiniAppPage })),
);

/** «/» va noma’lum manzil — kirgan bo‘lsa bosh sahifaga (/dashboard), aks holda kirish sahifasiga. */
function HomeRedirect() {
  const { user, loading } = useAuth();
  if (loading) return null;
  const corporateHost = window.location.hostname.toLowerCase().startsWith("corporate.");
  if (corporateHost) return <Navigate to="/corporate-portal" replace />;
  return <Navigate to={!user ? "/login" : user.role === "SUPER_ADMIN" ? "/super-admin" : homePage(user.role, user.modules)} replace />;
}

export default function App() {
  return (
    <Suspense
      fallback={
        <div className="screen-loader">
          <span />
        </div>
      }
    >
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/setup" element={<SetupPage />} />
        <Route path="/mini-app" element={<MiniAppPage />} />
        <Route path="/id/:token" element={<IdCardPage />} />
        <Route path="/privacy" element={<PrivacyPage />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/support" element={<SupportCenterPage />} />
        {/* Corporate portalga ham asosiy /login orqali kiriladi (yagona kirish). */}
        <Route path="/corporate-login" element={<Navigate to="/login" replace />} />
        <Route path="/corporate-portal/*" element={<CorporatePortalApp />} />
        <Route path="/" element={<HomeRedirect />} />
        <Route
          path="/attendance-screen/:branchId"
          element={
            <Protected>
              <QrScreen />
            </Protected>
          }
        />
        <Route path="/preview" element={<PreviewEntry />} />
        {/* Claude / ChatGPT ulanishiga rozilik (OAuth) — menyusiz, butun ekran. */}
        <Route
          path="/connect"
          element={
            <Protected>
              <ConnectPage />
            </Protected>
          }
        />
        <Route
          path="/super-admin/*"
          element={
            <Protected superAdmin>
              <SuperAdminApp />
            </Protected>
          }
        />
        <Route
          element={
            <Protected>
              <Shell />
            </Protected>
          }
        >
          <Route path="/workspace" element={<WorkspacePage />} />
          <Route path="/inbox" element={<InboxPage />} />
          <Route path="/timesheet" element={<TimesheetPage />} />
          <Route path="/assets" element={<AssetsPage />} />
          <Route path="/dashboard" element={<DashboardPage />} />
          <Route path="/employees" element={<EmployeesPage />} />
          <Route path="/employees/new" element={<EmployeeFormPage />} />
          <Route path="/employees/:id" element={<EmployeeProfilePage />} />
          <Route path="/dismissed" element={<DismissedPage />} />
          <Route path="/registrations" element={<RegistrationsPage />} />
          <Route path="/attendance" element={<AttendancePage />} />
          <Route path="/map" element={<MapPage />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/attendance-grid" element={<AttendanceGridPage />} />
          <Route path="/branches" element={<BranchesPage />} />
          <Route path="/schedules" element={<SchedulesPage />} />
          <Route path="/leave" element={<LeavePage />} />
          <Route path="/attendance-requests" element={<AttendanceRequestsPage />} />
          <Route path="/helpdesk" element={<HelpdeskPage />} />
          <Route path="/payroll" element={<PayrollPage />} />
          <Route path="/advances" element={<AdvancesPage />} />
          <Route path="/fines" element={<FinesPage />} />
          <Route path="/rewards" element={<RewardsPage />} />
          <Route path="/finance" element={<FinancePage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/announcements" element={<AnnouncementsPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/audit" element={<AuditPage />} />
          <Route
            path="/departments"
            element={<DirectoryPage type="departments" />}
          />
          <Route
            path="/positions"
            element={<DirectoryPage type="positions" />}
          />
          <Route path="/roles" element={<RolesPage />} />
          <Route path="/users" element={<UsersPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/ai" element={<AiSettingsPage />} />
          <Route path="/settings/mcp" element={<McpSettingsPage />} />
          <Route path="/app-support" element={<SupportPage />} />
        </Route>
        <Route path="*" element={<HomeRedirect />} />
      </Routes>
    </Suspense>
  );
}
