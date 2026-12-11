import { Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthContext';
import Suspended from './pages/Suspended';
import Notifications from './pages/Notifications';
import NotificationPreferences from './pages/NotificationPreferences';
import Marketplace from './pages/Marketplace';
import MarketplaceProduct from './pages/MarketplaceProduct';
import MarketplaceCheckout from './pages/MarketplaceCheckout';
import Purchases from './pages/Purchases';
import Licenses from './pages/Licenses';
import AdminLicenses from './pages/AdminLicenses';
import StaffReviews from './pages/StaffReviews';
import Performance from './pages/Performance';
import AdminMarketplace from './pages/AdminMarketplace';
import AdminMarketplaceEdit from './pages/AdminMarketplaceEdit';
import { NotificationsProvider } from './notifications/NotificationsContext';
import { AdaptiveLayout, PublicLayout, DashboardLayout } from './components/layout/Layouts';
import { RequireAuth, RequireRole } from './auth/guards';
import { NotFoundState } from './components/ui/states';
import Landing from './pages/Landing';
import Pricing from './pages/Pricing';
import Profile from './pages/Profile';
import { Login, Register, ForgotPassword, ResetPassword } from './pages/authForms';
import { AdminDashboard, MemberDashboard } from './pages/Dashboards';
import Signals from './pages/Signals';
import SignalDetail from './pages/SignalDetail';
import Saved from './pages/Saved';
import Settings from './pages/Settings';
import { AdminSignalEdit, AdminSignalNew } from './pages/AdminSignals';
import Checkout from './pages/Checkout';
import PaymentStatus from './pages/PaymentStatus';
import Billing from './pages/Billing';
import Receipt from './pages/Receipt';
import AdminBilling from './pages/AdminBilling';
import AdminPlans from './pages/AdminPlans';
import Rooms from './pages/Rooms';
import RoomDetail from './pages/RoomDetail';
import StaffRooms from './pages/StaffRooms';
import StaffRoomEdit from './pages/StaffRoomEdit';
import StaffModeration from './pages/StaffModeration';
import AdminUsers, { AdminUserView } from './pages/AdminUsers';
import { AdminAudit, AdminPurchases, AdminSubscriptions } from './pages/AdminLists';
import AdminAnnouncements from './pages/AdminAnnouncements';
import AdminAnalytics from './pages/AdminAnalytics';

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
          <Route path="*" element={<NotFoundState />} />
        </Route>
        <Route element={<AdaptiveLayout />}>
          <Route path="/pricing" element={<Pricing />} />
          <Route path="/performance" element={<Performance />} />
          <Route path="/signals" element={<Signals />} />
          <Route path="/signals/:id" element={<SignalDetail />} />
          <Route path="/marketplace" element={<Marketplace />} />
          <Route path="/marketplace/:slug" element={<MarketplaceProduct />} />
          <Route path="/rooms" element={<Rooms />} />
          <Route path="/rooms/:slug" element={<RoomDetail />} />
        </Route>
        <Route element={<RequireAuth><DashboardLayout /></RequireAuth>}>
          <Route path="/notifications" element={<Notifications />} />
          <Route path="/notifications/preferences" element={<NotificationPreferences />} />
          <Route path="/saved" element={<Saved />} />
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
