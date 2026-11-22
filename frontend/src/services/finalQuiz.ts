import { api } from './api';

export interface FinalQuizQuestion {
  id: string;
  questionText: string;
  options: string[];
  points: number;
  correctOptionIndex?: number;
}

export interface FinalQuizQuestionInput {
  questionText: string;
  options: string[];
  points: number;
  correctOptionIndex: number;
}

export interface FinalQuiz {
  id: string;
  courseId: string;
  title: string;
  passingScorePercentage: number;
  timeLimitMinutes: number | null;
  maxAttempts: number | null;
  questions: FinalQuizQuestion[];
  locked?: boolean;
  attemptsUsed?: number;
  attemptsRemaining?: number | null;
  latestResult?: { score: number | null; maxScore: number | null; passed: boolean | null; submittedAt: string | null } | null;
}

export interface FinalQuizAttempt {
  attemptId: string;
  startedAt: string;
  expiresAt: string | null;
  questions: Array<FinalQuizQuestion & { selectedOptionIndex: number | null }>;
}

export async function getFinalQuizForEditor(courseId: string) {
  return (await api.get<FinalQuiz | null>(`/instructor/courses/${courseId}/final-quiz`)).data;
}

export async function saveFinalQuiz(courseId: string, input: Omit<FinalQuiz, 'id' | 'courseId' | 'locked' | 'questions'> & { questions: FinalQuizQuestionInput[] }) {
  return (await api.put<FinalQuiz>(`/instructor/courses/${courseId}/final-quiz`, input)).data;
}

export async function getFinalQuiz(courseId: string) {
  return (await api.get<FinalQuiz | null>(`/courses/${courseId}/final-quiz`)).data;
}

export async function startFinalQuiz(courseId: string) {
  return (await api.post<FinalQuizAttempt>(`/courses/${courseId}/final-quiz/attempts`)).data;
}

export async function submitFinalQuiz(attemptId: string, answers: Array<{ questionId: string; selectedOptionIndex: number | null }>) {
  return (await api.post<{ attemptId: string; score: number; maxScore: number; passed: boolean; submittedAt: string }>(`/final-quiz/attempts/${attemptId}/submit`, { answers })).data;
}

export async function saveFinalQuizAnswers(attemptId: string, answers: Array<{ questionId: string; selectedOptionIndex: number | null }>) {
  return (await api.put<{ saved: number }>(`/final-quiz/attempts/${attemptId}/answers`, { answers })).data;
}
