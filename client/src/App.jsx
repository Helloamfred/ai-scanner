import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useAuth } from './auth.jsx';
import { Spinner } from './components/ui.jsx';
import Home from './pages/Home.jsx';
import Login from './pages/Login.jsx';
import Markets from './pages/Markets.jsx';
import TrackRecord from './pages/TrackRecord.jsx';
import Reviews from './pages/Reviews.jsx';
import Signup from './pages/Signup.jsx';
import ForgotPassword from './pages/ForgotPassword.jsx';
import ResetPassword from './pages/ResetPassword.jsx';
import Verify from './pages/Verify.jsx';
import Plans from './pages/Plans.jsx';
import Activate from './pages/Activate.jsx';
import DeviceBlocked from './pages/DeviceBlocked.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Connect from './pages/Connect.jsx';
import ConfirmLogin from './pages/ConfirmLogin.jsx';
import TwoFactor from './pages/TwoFactor.jsx';
import LoginConfirm from './pages/LoginConfirm.jsx';
import Welcome, { introSeen } from './pages/Welcome.jsx';
// The desk (scanner engine) only loads for admins, so subscribers download less.
const AdminConsole = lazy(() => import('./admin/AdminConsole.jsx'));

const pathFor = (next) => (next && next !== 'login' ? `/${next}` : '/login');

/** Pages for signed-out visitors. Signed-in users are sent to their next step. */
function PublicOnly({ children }) {
  const { access } = useAuth();
  if (access?.user || access?.pending) return <Navigate to={pathFor(access.next)} replace />;
  return children;
}

/** First visit to sign-in or sign-up: show the three-page intro first. */
function IntroFirst({ path, children }) {
  const { search } = useLocation();
  // Coming back from Google/Facebook with an error, or any other deep link: go straight to the form.
  return introSeen() || search ? children : <Navigate to={`/welcome?next=${path}`} replace />;
}

/** Half-signed-in: social sign-in waiting for the email confirmation, or waiting for the 2FA code. */
function Pending({ name, children }) {
  const { access } = useAuth();
  if (access?.next === name) return children;
  return <Navigate to={access?.user || access?.pending ? pathFor(access.next) : '/login'} replace />;
}

/**
 * Each step of the flow is only reachable when the server says it's the user's next step:
 * verify → plans → activate → dashboard (or device-blocked on a second device).
 */
function Step({ name, allow, children }) {
  const { access } = useAuth();
  const location = useLocation();
  if (access?.pending) return <Navigate to={pathFor(access.next)} replace />;
  if (!access?.user) return <Navigate to={name === 'admin' ? '/admin/login' : '/login'} replace state={{ from: location.pathname }} />;
  const ok = access.next === name || (allow && allow(access, location));
  if (!ok) return <Navigate to={pathFor(access.next)} replace />;
  return children;
}

// Right after Stripe checkout the webhook can take a few seconds; let Activate wait for it.
const justPaid = (access, location) =>
  access.next === 'plans' && new URLSearchParams(location.search).get('checkout') === 'success';

// M-Pesa / crypto users can come back to the plans page to add more time.
const renewing = (access, location) =>
  Boolean(access.subscription?.canExtend) && new URLSearchParams(location.search).get('renew') === '1';

export default function App() {
  const { access, loading } = useAuth();
  if (loading || !access) {
    return (
      <div className="center-screen">
        <Spinner label="Loading" />
      </div>
    );
  }

  return (
    <Routes>
      <Route path="/" element={access.user || access.pending ? <Navigate to={pathFor(access.next)} replace /> : <Home />} />
      <Route path="/markets" element={<Markets />} />
      <Route path="/track-record" element={<TrackRecord />} />
      <Route path="/reviews" element={<Reviews />} />
      <Route path="/welcome" element={<PublicOnly><Welcome /></PublicOnly>} />
      <Route path="/login" element={<PublicOnly><IntroFirst path="/login"><Login /></IntroFirst></PublicOnly>} />
      <Route path="/admin/login" element={<PublicOnly><Login admin /></PublicOnly>} />
      <Route
        path="/admin"
        element={
          <Step name="admin">
            <Suspense fallback={<div className="center-screen"><Spinner size="lg" label="Loading the desk" /></div>}>
              <AdminConsole />
            </Suspense>
          </Step>
        }
      />
      <Route path="/signup" element={<PublicOnly><IntroFirst path="/signup"><Signup /></IntroFirst></PublicOnly>} />
      <Route path="/forgot-password" element={<PublicOnly><ForgotPassword /></PublicOnly>} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/confirm-login" element={<Pending name="confirm-login"><ConfirmLogin /></Pending>} />
      <Route path="/two-factor" element={<Pending name="two-factor"><TwoFactor /></Pending>} />
      <Route path="/login/confirm" element={<LoginConfirm />} />
      <Route path="/verify" element={<Step name="verify"><Verify /></Step>} />
      <Route path="/plans" element={<Step name="plans" allow={renewing}><Plans /></Step>} />
      <Route path="/activate" element={<Step name="activate" allow={justPaid}><Activate /></Step>} />
      <Route path="/device-blocked" element={<Step name="device-blocked"><DeviceBlocked /></Step>} />
      <Route path="/connect" element={<Step name="connect" allow={(a) => a.next === 'dashboard'}><Connect /></Step>} />
      <Route path="/dashboard" element={<Step name="dashboard" allow={(a) => a.next === 'connect'}><Dashboard /></Step>} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
