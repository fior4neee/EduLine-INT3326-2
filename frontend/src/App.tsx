
import { BrowserRouter, Routes, Route, Outlet } from "react-router-dom";
import Navbar from "./components/navbar";
import TutorChat from "./components/tutorChat";
import HeroSection from "./components/heroSection";
import FeaturedCourses from "./components/featuredCourse";
import LoginPage from "./pages/loginPage";
import RegisterPage from "./pages/registerPage";
import { ForgotPasswordPage, ResetPasswordPage } from "./pages/passwordResetPages";
import AccountPage from "./pages/accountPage";
import AdminUsersPage from "./pages/adminUsersPage";
import AdminCoursesPage from "./pages/adminCoursesPage";
import RequireAuth from "./auth/RequireAuth";
import CoursesPage from "./pages/coursesPage";
import CourseDetailPage from "./pages/courseDetailPage";
import LessonPage from "./pages/lessonPage";
import MyCoursesPage from "./pages/myCoursesPage";
import InstructorCoursesPage from "./pages/instructorCoursesPage";
import InstructorCourseManagePage from "./pages/instructorCourseManagePage";
import InstructorAnalyticsPage from "./pages/instructorAnalyticsPage";
import NotificationsPage from "./pages/notificationsPage";
import GradebookPage from "./pages/gradebookPage";
import StudentDashboardPage from "./pages/studentDashboardPage";
import CourseFinalQuizPage from "./pages/courseFinalQuizPage";

function HomePage() {
  return (
    <main className="min-h-screen bg-white">
      <HeroSection />
      <FeaturedCourses />
    </main>
  );
}

function MainLayout() {
  return (
    <>
      <Navbar />
      <Outlet />
      <TutorChat />
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* Public pages with Navbar */}
        <Route element={<MainLayout />}>
          <Route path="/" element={<HomePage />} />
          <Route path="/courses" element={<CoursesPage />} />
          <Route path="/courses/:idOrSlug" element={<CourseDetailPage />} />
          <Route path="/courses/:idOrSlug/final-quiz" element={<RequireAuth roles={["Student"]}><CourseFinalQuizPage /></RequireAuth>} />
          <Route path="/courses/:idOrSlug/lessons/:lessonId" element={<LessonPage />} />
          <Route
            path="/dashboard"
            element={
              <RequireAuth roles={["Student"]}>
                <StudentDashboardPage />
              </RequireAuth>
            }
          />
          <Route
            path="/my-courses"
            element={
              <RequireAuth>
                <MyCoursesPage />
              </RequireAuth>
            }
          />
          <Route
            path="/instructor/courses"
            element={
              <RequireAuth roles={["Instructor"]}>
                <InstructorCoursesPage />
              </RequireAuth>
            }
          />
          <Route
            path="/instructor/courses/:courseId"
            element={
              <RequireAuth roles={["Instructor", "Admin"]}>
                <InstructorCourseManagePage />
              </RequireAuth>
            }
          />
          <Route
            path="/instructor/courses/:courseId/analytics"
            element={
              <RequireAuth roles={["Instructor", "Admin"]}>
                <InstructorAnalyticsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/notifications"
            element={
              <RequireAuth>
                <NotificationsPage />
              </RequireAuth>
            }
          />
          <Route
            path="/instructor/assignments/:assignmentId"
            element={
              <RequireAuth roles={["Instructor", "Admin"]}>
                <GradebookPage />
              </RequireAuth>
            }
          />
          <Route
            path="/account"
            element={
              <RequireAuth>
                <AccountPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/courses"
            element={
              <RequireAuth roles={["Admin"]}>
                <AdminCoursesPage />
              </RequireAuth>
            }
          />
          <Route
            path="/admin/users"
            element={
              <RequireAuth roles={["Admin"]}>
                <AdminUsersPage />
              </RequireAuth>
            }
          />
        </Route>

        {/* Authentication pages without Navbar */}
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
      </Routes>
    </BrowserRouter>
  );
}
