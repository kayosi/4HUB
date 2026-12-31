import { lazy, type ComponentType } from 'react';
import { Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import Suspended from './pages/Suspended';
import { NotificationsProvider } from './notifications/NotificationsContext';
import { AdaptiveLayout, VisitorContainer, PublicLayout, DashboardLayout } from './components/layout/Layouts';
import { RequireAuth, RequireRole } from './auth/guards';
import { NotFoundState } from './components/ui/states';
import Landing from './pages/Landing';
import Pricing from './pages/Pricing';
import { Login, Register, ForgotPassword, ResetPassword } from './pages/authForms';
import Signals from './pages/Signals';
import SignalDetail from './pages/SignalDetail';

/** Pages are fetched on first use, so a visitor to the landing page does not download the administration, marketplace or moderation code. */
const pick = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) => lazy(async () => ({ default: (await load())[name] }));
const Notifications = lazy(() => import('./pages/Notifications'));
const NotificationPreferences = lazy(() => import('./pages/NotificationPreferences'));
const Resources = lazy(() => import('./pages/Resources'));
const AdminResources = lazy(() => import('./pages/AdminResources'));
const Marketplace = lazy(() => import('./pages/Marketplace'));
const MarketplaceProduct = lazy(() => import('./pages/MarketplaceProduct'));
const MarketplaceCheckout = lazy(() => import('./pages/MarketplaceCheckout'));
const Purchases = lazy(() => import('./pages/Purchases'));
const Licenses = lazy(() => import('./pages/Licenses'));
const AdminLicenses = lazy(() => import('./pages/AdminLicenses'));
const StaffReviews = lazy(() => import('./pages/StaffReviews'));
const Performance = lazy(() => import('./pages/Performance'));
const Markets = lazy(() => import('./pages/Markets'));
const AdminSocial = lazy(() => import('./pages/AdminSocial'));
const Info = lazy(() => import('./pages/Info'));
const Ai = lazy(() => import('./pages/Ai'));
const AdminAiKnowledge = lazy(() => import('./pages/AdminAiKnowledge'));
const Journal = lazy(() => import('./pages/journal'));
const AdminMarketplace = lazy(() => import('./pages/AdminMarketplace'));
const AdminMarketplaceEdit = lazy(() => import('./pages/AdminMarketplaceEdit'));
const Profile = lazy(() => import('./pages/Profile'));
const AdminDashboard = pick(() => import('./pages/Dashboards'), 'AdminDashboard');
const MemberDashboard = pick(() => import('./pages/Dashboards'), 'MemberDashboard');
const Saved = lazy(() => import('./pages/Saved'));
const Settings = lazy(() => import('./pages/Settings'));
const AdminSignalEdit = pick(() => import('./pages/AdminSignals'), 'AdminSignalEdit');
const AdminSignalNew = pick(() => import('./pages/AdminSignals'), 'AdminSignalNew');
const Checkout = lazy(() => import('./pages/Checkout'));
const PaymentStatus = lazy(() => import('./pages/PaymentStatus'));
const Billing = lazy(() => import('./pages/Billing'));
const Receipt = lazy(() => import('./pages/Receipt'));
const AdminBilling = lazy(() => import('./pages/AdminBilling'));
const AdminPlans = lazy(() => import('./pages/AdminPlans'));
const Rooms = lazy(() => import('./pages/Rooms'));
const RoomDetail = lazy(() => import('./pages/RoomDetail'));
const StaffRooms = lazy(() => import('./pages/StaffRooms'));
const StaffRoomEdit = lazy(() => import('./pages/StaffRoomEdit'));
const StaffModeration = lazy(() => import('./pages/StaffModeration'));
const AdminUsers = lazy(() => import('./pages/AdminUsers'));
const AdminUserView = pick(() => import('./pages/AdminUsers'), 'AdminUserView');
const AdminAudit = pick(() => import('./pages/AdminLists'), 'AdminAudit');
const AdminPurchases = pick(() => import('./pages/AdminLists'), 'AdminPurchases');
const AdminSubscriptions = pick(() => import('./pages/AdminLists'), 'AdminSubscriptions');
const AdminAnnouncements = lazy(() => import('./pages/AdminAnnouncements'));
const AdminAnalytics = lazy(() => import('./pages/AdminAnalytics'));
const AdminAcademy = lazy(() => import('./pages/AdminAcademy'));
const CourseHome = pick(() => import('./pages/academy/Course'), 'CourseHome');
const LessonPage = pick(() => import('./pages/academy/Course'), 'LessonPage');
const ExamPage = lazy(() => import('./pages/academy/Exam'));
const ChallengePage = lazy(() => import('./pages/academy/Challenge'));
const CertificatePage = lazy(() => import('./pages/academy/Certificate'));
const VerifyPage = pick(() => import('./pages/academy/Certificate'), 'VerifyPage');

export default function App() {
  const { suspension } = useAuth();
  if (suspension) return <Suspended />;
  return (
    <NotificationsProvider>
      <Routes>
        <Route element={<PublicLayout />}>
          <Route path="/" element={<Landing />} />
          <Route path="/login" element={<Login />} />
          <Route path="/register" element={<Register />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          {['/terms', '/privacy', '/risk', '/refunds', '/cookies', '/contact'].map((p) => <Route key={p} path={p} element={<Info />} />)}
          <Route path="/verify/:code" element={<VerifyPage />} />
          <Route path="*" element={<NotFoundState />} />
        </Route>
        <Route element={<AdaptiveLayout />}>
          <Route path="/pricing" element={<Pricing />} />
          <Route path="/performance" element={<Performance />} />
          <Route path="/markets" element={<Markets />} />
          <Route element={<VisitorContainer />}>
            <Route path="/signals" element={<Signals />} />
            <Route path="/signals/:id" element={<SignalDetail />} />
            <Route path="/marketplace" element={<Marketplace />} />
            <Route path="/resources" element={<Resources />} />
            <Route path="/marketplace/:slug" element={<MarketplaceProduct />} />
            <Route path="/rooms" element={<Rooms />} />
            <Route path="/rooms/:slug" element={<RoomDetail />} />
          </Route>
        </Route>
        <Route element={<RequireAuth><DashboardLayout /></RequireAuth>}>
          <Route path="/academy" element={<CourseHome />} />
          <Route path="/academy/lessons/:id" element={<LessonPage />} />
          <Route path="/academy/exam" element={<ExamPage />} />
          <Route path="/academy/challenge" element={<ChallengePage />} />
          <Route path="/academy/certificate" element={<CertificatePage />} />
          <Route path="/admin/academy" element={<RequireRole roles={['admin']}><AdminAcademy /></RequireRole>} />
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/notifications/preferences" element={<NotificationPreferences />} />
          <Route path="/saved" element={<Saved />} />
          <Route path="/journal/*" element={<Journal />} />
          <Route path="/ai" element={<Ai />} />
          <Route path="/checkout/:planCode" element={<Checkout />} />
          <Route path="/marketplace/:slug/checkout" element={<MarketplaceCheckout />} />
          <Route path="/purchases" element={<Purchases />} />
          <Route path="/licenses" element={<Licenses />} />
          <Route path="/billing" element={<Billing />} />
          <Route path="/billing/payments/:id" element={<PaymentStatus />} />
          <Route path="/billing/invoices/:id" element={<Receipt />} />
          <Route path="/admin/billing" element={<RequireRole roles={['admin']}><AdminBilling /></RequireRole>} />
          <Route path="/admin/plans" element={<RequireRole roles={['admin']}><AdminPlans /></RequireRole>} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/staff/moderation" element={<RequireRole roles={['moderator', 'admin']}><StaffModeration /></RequireRole>} />
          <Route path="/staff/reviews" element={<RequireRole roles={['moderator', 'admin']}><StaffReviews /></RequireRole>} />
          <Route path="/staff/rooms" element={<RequireRole roles={['moderator', 'admin']}><StaffRooms /></RequireRole>} />
          <Route path="/staff/rooms/new" element={<RequireRole roles={['moderator', 'admin']}><StaffRoomEdit /></RequireRole>} />
          <Route path="/staff/rooms/:id/edit" element={<RequireRole roles={['moderator', 'admin']}><StaffRoomEdit /></RequireRole>} />
          <Route path="/admin/signals/new" element={<RequireRole roles={['admin']}><AdminSignalNew /></RequireRole>} />
          <Route path="/admin/signals/:id/edit" element={<RequireRole roles={['admin']}><AdminSignalEdit /></RequireRole>} />
          <Route path="/dashboard" element={<MemberDashboard />} />
          <Route path="/profile" element={<Profile />} />
          <Route path="/admin" element={<RequireRole roles={['admin']}><AdminDashboard /></RequireRole>} />
          <Route path="/admin/analytics" element={<RequireRole roles={['admin']}><AdminAnalytics /></RequireRole>} />
          <Route path="/admin/users" element={<RequireRole roles={['admin']}><AdminUsers /></RequireRole>} />
          <Route path="/admin/users/:id" element={<RequireRole roles={['admin']}><AdminUserView /></RequireRole>} />
          <Route path="/admin/subscriptions" element={<RequireRole roles={['admin']}><AdminSubscriptions /></RequireRole>} />
          <Route path="/admin/purchases" element={<RequireRole roles={['admin']}><AdminPurchases /></RequireRole>} />
          <Route path="/admin/audit" element={<RequireRole roles={['admin']}><AdminAudit /></RequireRole>} />
          <Route path="/admin/resources" element={<RequireRole roles={['admin']}><AdminResources /></RequireRole>} />
          <Route path="/admin/ai-knowledge" element={<RequireRole roles={['admin']}><AdminAiKnowledge /></RequireRole>} />
          <Route path="/admin/social" element={<RequireRole roles={['admin']}><AdminSocial /></RequireRole>} />
          <Route path="/admin/announcements" element={<RequireRole roles={['admin']}><AdminAnnouncements /></RequireRole>} />
          <Route path="/admin/licenses" element={<RequireRole roles={['admin']}><AdminLicenses /></RequireRole>} />
          <Route path="/admin/marketplace" element={<RequireRole roles={['admin']}><AdminMarketplace /></RequireRole>} />
          <Route path="/admin/marketplace/new" element={<RequireRole roles={['admin']}><AdminMarketplaceEdit /></RequireRole>} />
          <Route path="/admin/marketplace/:id/edit" element={<RequireRole roles={['admin']}><AdminMarketplaceEdit /></RequireRole>} />
        </Route>
      </Routes>
    </NotificationsProvider>
  );
}
