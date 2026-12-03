import axios from "axios";
import { api } from "./api";

// File uploads go straight from the browser to storage (backend README change
// 66–67, docs/storage-cdn-iam.md §3): ask the API for a short-lived upload link,
// PUT the file to it, then confirm with the API, which checks size, type and the
// file's first bytes before attaching it.

interface UploadTarget {
  key: string;
  uploadUrl: string;
  method: "PUT";
  headers: Record<string, string>;
  expiresAt: string;
}

export type LessonFileKind = "video" | "resource";

// Limits shown in the form; the API enforces them.
export const LESSON_FILE_RULES: Record<LessonFileKind, { accept: string; maxMb: number; label: string }> = {
  video: { accept: "video/mp4,video/webm", maxMb: 200, label: "Video MP4 hoặc WebM, tối đa 200 MB" },
  resource: { accept: "application/pdf", maxMb: 100, label: "Tệp PDF, tối đa 100 MB" },
};
export const SUBMISSION_MAX_MB = 100;

// Plain axios, not `api`: the upload link carries its own signature, and storage
// must not receive our Authorization header.
async function putFile(target: UploadTarget, file: File, onProgress?: (percent: number) => void) {
  await axios.put(target.uploadUrl, file, {
    headers: target.headers,
    timeout: 0,
    onUploadProgress: (e) => {
      if (onProgress && e.total) onProgress(Math.round((e.loaded / e.total) * 100));
    },
  });
}

// Instructor: a lesson's video, or a PDF added to its downloadable resources.
export async function uploadLessonFile(
  lessonId: string,
  kind: LessonFileKind,
  file: File,
  onProgress?: (percent: number) => void,
) {
  const target = (
    await api.post<UploadTarget>(`/lessons/${lessonId}/content/upload-url`, {
      kind,
      contentType: file.type,
      sizeBytes: file.size,
    })
  ).data;
  await putFile(target, file, onProgress);
  return (await api.post(`/lessons/${lessonId}/content/complete`, { kind, key: target.key })).data;
}

export async function removeLessonVideo(lessonId: string): Promise<void> {
  await api.delete(`/lessons/${lessonId}/content/video`);
}

// Student: hand in a file (replaces an earlier submission).
export async function submitFile(assignmentId: string, file: File, onProgress?: (percent: number) => void) {
  const target = (
    await api.post<UploadTarget>(`/assignments/${assignmentId}/submissions/upload-url`, {
      fileName: file.name,
      contentType: file.type || undefined,
      sizeBytes: file.size,
    })
  ).data;
  await putFile(target, file, onProgress);
  return (await api.post(`/assignments/${assignmentId}/submissions`, { fileKey: target.key, fileName: file.name })).data;
}

// The submitter or course staff: a 5-minute download link (always downloads).
export async function submissionDownloadUrl(submissionId: string): Promise<string> {
  return (await api.get<{ url: string; expiresAt: string }>(`/submissions/${submissionId}/download-url`)).data.url;
}
