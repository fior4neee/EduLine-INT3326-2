import { api } from "./api";
import type { EnrollmentStatus } from "./courses";
import type { Paginated } from "./auth";

export interface QuizAnalytics {
  quizId: string;
  lessonId: string | null;
  title: string;
  attempts: number;
  averageScorePercentage: number | null;
  passRatePercentage: number | null;
}

export interface AssignmentAnalytics {
  assignmentId: string;
  lessonId: string;
  title: string;
  submitted: number;
  graded: number;
  late: number;
}

export interface CourseAnalytics {
  courseId: string;
  enrollmentsByStatus: Record<EnrollmentStatus, number>;
  averageProgressPercentage: number | null;
  completionRatePercentage: number | null;
  activeStudentsLast7Days: number;
  quizzes: QuizAnalytics[];
  assignments: AssignmentAnalytics[];
}

export interface AnalyticsStudent {
  student: { id: string; username: string; firstName: string; lastName: string; email: string };
  status: EnrollmentStatus;
  progressPercentage: number;
  lastActivityAt: string | null;
  quizAvgScorePercentage: number | null;
  submissionsCount: number;
}

export async function getCourseAnalytics(courseId: string): Promise<CourseAnalytics> {
  return (await api.get<CourseAnalytics>(`/instructor/courses/${courseId}/analytics`)).data;
}

export async function getCourseAnalyticsStudents(
  courseId: string,
  query: { page: number; pageSize: number; status?: EnrollmentStatus },
): Promise<Paginated<AnalyticsStudent>> {
  return (
    await api.get<Paginated<AnalyticsStudent>>(`/instructor/courses/${courseId}/analytics/students`, {
      params: query,
    })
  ).data;
}
