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
