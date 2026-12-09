import { lazy, Suspense } from 'react'
import { Navigate, Route, Routes, useLocation } from 'react-router-dom'
import PublicLayout from './layouts/PublicLayout'
import AppLayout from './layouts/AppLayout'
import ProtectedRoute, { afterLogin } from './components/ProtectedRoute'
import Students from './pages/tutor/Students'
import { useAuth } from './context/AuthContext'
import ContentGuard from './components/ContentGuard'

import Home from './pages/Home'
import Privacy from './pages/Privacy'
const Help = lazy(() => import('./pages/Help'))
const AudienceGuide = lazy(() => import('./pages/AudienceGuide'))
const HowItWorks = lazy(() => import('./pages/HowItWorks'))
import Login from './pages/auth/Login'
import AdminLogin from './pages/auth/AdminLogin'
import Signup from './pages/auth/Signup'
import ForgotPassword from './pages/auth/ForgotPassword'
import NotFound from './pages/NotFound'
const TutorQuizzes = lazy(() => import('./pages/tutor/Quizzes'))
const ParentQuizzes = lazy(() => import('./pages/parent/Quizzes'))
const Availability = lazy(() => import('./pages/tutor/Availability'))
const TutorDashboard = lazy(() => import('./pages/tutor/Dashboard'))
const BookingRequests = lazy(() => import('./pages/tutor/BookingRequests'))
const LessonSession = lazy(() => import('./pages/tutor/LessonSession'))
const Earnings = lazy(() => import('./pages/tutor/Earnings'))
const Finance = lazy(() => import('./pages/admin/Finance'))
const TutorRates = lazy(() => import('./pages/admin/TutorRates'))
const BookingOversight = lazy(() => import('./pages/admin/BookingOversight'))
const Reports = lazy(() => import('./pages/admin/Reports'))
const DateAvailability = lazy(() => import('./pages/tutor/DateAvailability'))
const ParentDashboard = lazy(() => import('./pages/parent/Dashboard'))
const FindTutor = lazy(() => import('./pages/parent/FindTutor'))
const MatchingWizard = lazy(() => import('./pages/parent/MatchingWizard'))
const MatchResults = lazy(() => import('./pages/parent/MatchResults'))
const TutorProfile = lazy(() => import('./pages/parent/TutorProfile'))
const PublicTutors = lazy(() => import('./pages/PublicTutors'))
const BookLesson = lazy(() => import('./pages/parent/BookLesson'))
const MyBookings = lazy(() => import('./pages/parent/MyBookings'))
const MyChildren = lazy(() => import('./pages/parent/MyChildren'))
const Payments = lazy(() => import('./pages/parent/Payments'))
const PaymentReturn = lazy(() => import('./pages/parent/PaymentReturn'))
const Receipt = lazy(() => import('./pages/parent/Receipt'))
const Complaints = lazy(() => import('./pages/parent/Complaints'))
const Profile = lazy(() => import('./pages/parent/Profile'))
const SavedTutors = lazy(() => import('./pages/parent/SavedTutors'))
const ChildProgress = lazy(() => import('./pages/parent/ChildProgress'))
const ProgressReport = lazy(() => import('./pages/parent/ProgressReport'))
import ProfileSetup from './pages/tutor/ProfileSetup'
import ProfilePreview from './pages/tutor/ProfilePreview'
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard'))
const AdminSettings = lazy(() => import('./pages/admin/AdminSettings'))
const AdminUsers = lazy(() => import('./pages/admin/AdminUsers'))
const AdminComplaints = lazy(() => import('./pages/admin/AdminComplaints'))

// Redirect logged-in users away from login/signup
function GuestOnly({ children }) {
  const { user, loading } = useAuth()
  const { state } = useLocation()
  if (loading) return null
  return user ? <Navigate to={afterLogin(user, state?.from, state?.fromUserId)} replace state={null} /> : children
}

export default function App() {
  return (
    <Suspense fallback={<div role="status" className="p-6 text-center text-slate-600">Loading page…</div>}>
    <ContentGuard />
    <Routes>
      <Route path="/admin/login" element={<GuestOnly><AdminLogin /></GuestOnly>} />
      {/* Public */}
      <Route element={<PublicLayout />}>
        <Route path="/" element={<Home />} />
        <Route path="/tutors" element={<PublicTutors />} />
        <Route path="/tutors/:id" element={<TutorProfile publicView />} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/faq" element={<Help />} />
        <Route path="/for-parents" element={<AudienceGuide audience="parents" />} />
        <Route path="/for-tutors" element={<AudienceGuide audience="tutors" />} />
        <Route path="/how-it-works" element={<HowItWorks />} />
        <Route path="/login" element={<GuestOnly><Login /></GuestOnly>} />
        <Route path="/signup" element={<GuestOnly><Signup /></GuestOnly>} />
        <Route path="/forgot-password" element={<GuestOnly><ForgotPassword /></GuestOnly>} />
      </Route>

      {/* Parent Portal: Xin Yue */}
      <Route element={<ProtectedRoute roles={['PARENT']} />}>
        <Route path="/parent" element={<AppLayout />}>
          <Route index element={<ParentDashboard />} />
          <Route path="find-tutor" element={<FindTutor />} />
          <Route path="find-tutor/match" element={<MatchingWizard />} />
          <Route path="find-tutor/results" element={<MatchResults />} />
          <Route path="tutors/:id" element={<TutorProfile />} />
          <Route path="tutors/:id/book" element={<BookLesson />} />
          <Route path="bookings" element={<MyBookings />} />
          <Route path="children" element={<MyChildren />} />
          <Route path="quizzes" element={<ParentQuizzes />} />
          <Route path="payments" element={<Payments />} />
          <Route path="payments/return" element={<PaymentReturn />} />
          <Route path="payments/:id/receipt" element={<Receipt />} />
          <Route path="complaints" element={<Complaints />} />
          <Route path="help" element={<Help />} />
          <Route path="profile" element={<Profile />} />
          <Route path="favourites" element={<SavedTutors />} />
          <Route path="children/:id/progress" element={<ChildProgress />} />
          <Route path="children/:id/report" element={<ProgressReport />} />
        </Route>
      </Route>

      {/* Tutor Portal: Yan Hsi */}
      <Route element={<ProtectedRoute roles={['TUTOR']} />}>
        <Route path="/tutor" element={<AppLayout />}>
          {/* Every page is open to every tutor; verification only adds the badge and search priority */}
          <Route index element={<TutorDashboard />} />
          <Route path="availability" element={<Availability />} />
          <Route path="availability/dates" element={<DateAvailability />} />
          <Route path="bookings" element={<BookingRequests />} />
          <Route path="bookings/:id/session" element={<LessonSession />} />
          <Route path="students" element={<Students />} />
          <Route path="quizzes" element={<TutorQuizzes />} />
          <Route path="earnings" element={<Earnings />} />
          <Route path="setup" element={<ProfileSetup />} />
          {/* Verification now lives on My Profile; notifications already sent still link to this address */}
          <Route path="verification" element={<Navigate to="/tutor/setup" replace />} />
          <Route path="profile" element={<ProfilePreview ownProfile />} />
          <Route path="preview" element={<ProfilePreview />} />
        </Route>
      </Route>

      {/* Admin: shared */}
      <Route element={<ProtectedRoute roles={['ADMIN']} />}>
        <Route path="/admin" element={<AppLayout />}>
          <Route index element={<AdminDashboard />} />
          <Route path="users" element={<AdminUsers />} />
          <Route path="complaints" element={<AdminComplaints />} />
          <Route path="bookings" element={<BookingOversight />} />
          <Route path="finance" element={<Finance />} />
          <Route path="rates" element={<TutorRates />} />
          <Route path="reports" element={<Reports />} />
          <Route path="settings" element={<AdminSettings />} />
        </Route>
      </Route>

      <Route path="*" element={<NotFound />} />
    </Routes>
    </Suspense>
  )
}
