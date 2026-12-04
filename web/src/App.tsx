import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { AppShell } from './components/AppShell';
import { Spinner } from './components/ui';
import Login from './pages/Login';
import GrievanceList from './pages/GrievanceList';
import NewGrievance from './pages/NewGrievance';
import GrievanceDetail from './pages/GrievanceDetail';
import Dashboard from './pages/Dashboard';
import Notifications from './pages/Notifications';
import AdminClock from './pages/admin/Clock';
import AdminRouting from './pages/admin/Routing';
import AdminHolidays from './pages/admin/Holidays';
import AdminLeave from './pages/admin/Leave';
import AdminUsers from './pages/admin/Users';
import AdminPackages from './pages/admin/Packages';
import AdminSettings from './pages/admin/Settings';
import AdminAudit from './pages/admin/Audit';
import AdminOutbox from './pages/admin/Outbox';

export default function App() {
  const { user, loading } = useAuth();
  if (loading) return <div className="grid min-h-screen place-items-center"><Spinner /></div>;
  if (!user) return <Login />;
  const home = user.role === 'CONTRACTOR' ? '/grievances' : '/dashboard';
  const admin = user.role === 'ADMIN';
  return (
    <AppShell>
      <Routes>
        <Route path="/" element={<Navigate to={home} replace />} />
        <Route path="/grievances" element={<GrievanceList />} />
        {user.role === 'CONTRACTOR' && <Route path="/grievances/new" element={<NewGrievance />} />}
        <Route path="/grievances/:id" element={<GrievanceDetail />} />
        {user.role !== 'CONTRACTOR' && <Route path="/dashboard" element={<Dashboard />} />}
        <Route path="/notifications" element={<Notifications />} />
        {admin && (
          <>
            <Route path="/admin/clock" element={<AdminClock />} />
            <Route path="/admin/routing" element={<AdminRouting />} />
            <Route path="/admin/holidays" element={<AdminHolidays />} />
            <Route path="/admin/leave" element={<AdminLeave />} />
            <Route path="/admin/users" element={<AdminUsers />} />
            <Route path="/admin/packages" element={<AdminPackages />} />
            <Route path="/admin/settings" element={<AdminSettings />} />
            <Route path="/admin/audit" element={<AdminAudit />} />
            <Route path="/admin/outbox" element={<AdminOutbox />} />
          </>
        )}
        <Route path="*" element={<Navigate to={home} replace />} />
      </Routes>
    </AppShell>
  );
}
