import axios from "axios";
import { api } from "./api";

// AI tutor (backend docs/ai-tutor.md). Logged-in users only.

export interface TutorAnswer {
  answer: string;
  declined: "none" | "partial" | "all";
  // Shown when part or all of the question was refused. Written by the server.
  disclaimer: string | null;
  sources: { title: string; url: string }[];
}

export const MAX_QUESTION_LENGTH = 500;

// `course`: the slug of the course page the student is on, for "this course".
export async function askTutor(question: string, course?: string): Promise<TutorAnswer> {
  return (await api.post<TutorAnswer>("/tutor/ask", { question, course })).data;
}

// The server refuses while the user has a quiz open (403 TUTOR_LOCKED_DURING_QUIZ,
// one entry per open quiz, newest first) or when the question repeats an unfinished
// assignment (403 TUTOR_LOCKED_FOR_ASSIGNMENT). Returns what to link back to, or
// null for any other error.
export interface TutorLockItem {
  title: string;
  courseTitle: string | null;
  url: string;
}

export interface TutorLock {
  kind: "quiz" | "assignment";
  items: TutorLockItem[];
}

export function tutorLock(err: unknown): TutorLock | null {
  if (!axios.isAxiosError(err)) return null;
  const body = (err.response?.data as { error?: { code?: string; details?: unknown[] } } | undefined)?.error;
  const kind = body?.code === "TUTOR_LOCKED_DURING_QUIZ" ? "quiz" : body?.code === "TUTOR_LOCKED_FOR_ASSIGNMENT" ? "assignment" : null;
  if (!kind) return null;
  const items: TutorLockItem[] = [];
  for (const raw of body?.details ?? []) {
    const d = raw as { quizTitle?: unknown; assignmentTitle?: unknown; courseTitle?: unknown; url?: unknown } | null;
    // Only an in-app path is used as a link.
    if (typeof d?.url !== "string" || !d.url.startsWith("/courses/")) continue;
    const title = kind === "quiz" ? d.quizTitle : d.assignmentTitle;
    items.push({
      title: typeof title === "string" ? title : kind === "quiz" ? "bài kiểm tra" : "bài tập",
      courseTitle: typeof d.courseTitle === "string" ? d.courseTitle : null,
      url: d.url,
    });
  }
  return items.length ? { kind, items } : null;
}
