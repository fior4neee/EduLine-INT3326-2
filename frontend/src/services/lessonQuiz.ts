import { api } from "./api";

// Quizzes in Quiz lessons (backend LessonQuizzesController). The lesson's quizId
// comes from GET /lessons/{id}. Course final quizzes are services/finalQuiz.ts.

export interface QuizResult {
  attemptId: string;
  score: number | null;
  maxScore: number | null;
  passed: boolean | null;
  submittedAt: string | null;
}

export interface LessonQuiz {
  id: string;
  lessonId: string;
  courseId: string;
  title: string;
  passingScorePercentage: number;
  timeLimitMinutes: number | null;
  maxAttempts: number | null;
  questionCount: number;
  maxScore: number;
  // Course staff only: the full quiz with the answer key.
  questions?: Array<{ id: string; questionText: string; options: string[]; points: number; correctOptionIndex: number }>;
  // Students only:
  attemptsUsed?: number;
  attemptsRemaining?: number | null;
  passed?: boolean;
  canStart?: boolean;
  openAttempt?: { id: string; expiresAt: string | null } | null;
  bestResult?: QuizResult | null;
  attempts?: QuizResult[];
}

export interface QuizAttempt {
  id: string;
  quizId: string;
  status: "InProgress" | "Submitted";
  startedAt: string;
  expiresAt: string | null;
  submittedAt: string | null;
  questions: Array<{
    id: string;
    questionText: string;
    options: string[];
    points: number;
    selectedOptionIndex: number | null;
    // After submitting only:
    correct?: boolean;
    pointsAwarded?: number;
  }>;
  result: QuizResult | null;
}

export interface AnswerInput {
  questionId: string;
  selectedOptionIndex: number | null;
}

export async function getLessonQuiz(quizId: string): Promise<LessonQuiz> {
  return (await api.get<LessonQuiz>(`/quizzes/${quizId}`)).data;
}

// Starts a new attempt, or resumes the open one.
export async function startQuizAttempt(quizId: string): Promise<QuizAttempt> {
  return (await api.post<QuizAttempt>(`/quizzes/${quizId}/attempts`)).data;
}

export async function saveQuizAnswers(attemptId: string, answers: AnswerInput[]): Promise<QuizAttempt> {
  return (await api.put<QuizAttempt>(`/attempts/${attemptId}/answers`, { answers })).data;
}

export async function submitQuizAttempt(attemptId: string, answers: AnswerInput[]): Promise<QuizAttempt> {
  return (await api.post<QuizAttempt>(`/attempts/${attemptId}/submit`, { answers })).data;
}

export async function getQuizAttempt(attemptId: string): Promise<QuizAttempt> {
  return (await api.get<QuizAttempt>(`/attempts/${attemptId}`)).data;
}
