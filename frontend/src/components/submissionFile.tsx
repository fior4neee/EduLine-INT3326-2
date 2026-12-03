import { useState } from "react";
import { Download, FileUp } from "lucide-react";
import { getErrorMessage } from "../services/api";
import { submissionDownloadUrl, submitFile, SUBMISSION_MAX_MB } from "../services/uploads";

// Student: hand in a file for an assignment that accepts FileUpload.
export function SubmitFileForm({
  assignmentId,
  allowedExtensions,
  resubmit,
  onSubmitted,
}: {
  assignmentId: string;
  allowedExtensions: string[];
  resubmit: boolean;
  onSubmitted: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");

  const extensionOk = (f: File) =>
    allowedExtensions.length === 0 || allowedExtensions.some((ext) => f.name.toLowerCase().endsWith(ext.toLowerCase()));

  const submit = async () => {
    if (!file) return;
    if (!extensionOk(file)) {
      setError(`Chỉ nhận tệp ${allowedExtensions.join(", ")}.`);
      return;
    }
    if (file.size > SUBMISSION_MAX_MB * 1024 * 1024) {
      setError(`Tệp lớn hơn ${SUBMISSION_MAX_MB} MB.`);
      return;
    }
    setError("");
    setProgress(0);
    try {
      await submitFile(assignmentId, file, setProgress);
      setFile(null);
      onSubmitted();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className="mt-4 rounded-xl border border-dashed border-slate-300 p-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-slate-700">
        <FileUp size={16} /> {resubmit ? "Nộp lại bằng tệp (thay bài cũ)" : "Nộp bằng tệp"}
      </p>
      <p className="mt-1 text-xs text-slate-500">
        {allowedExtensions.length ? `Loại tệp: ${allowedExtensions.join(", ")}. ` : ""}Tối đa {SUBMISSION_MAX_MB} MB.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input type="file" aria-label="Chọn tệp bài làm" accept={allowedExtensions.join(",") || undefined}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" />
        <button type="button" disabled={!file || progress !== null} onClick={() => void submit()}
          className="rounded-xl bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
          {progress !== null ? `Đang tải ${progress}%` : resubmit ? "Nộp lại" : "Nộp tệp"}
        </button>
      </div>
      {progress !== null && (
        <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
          <div className="h-full bg-blue-600 transition-all" style={{ width: `${progress}%` }} />
        </div>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-600">{error}</p>}
    </div>
  );
}

// The submitter or course staff: download the handed-in file (link valid 5 minutes).
export function DownloadSubmissionButton({ submissionId, fileName }: { submissionId: string; fileName: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button type="button" disabled={busy}
        onClick={async () => {
          setBusy(true);
          setError("");
          try {
            window.location.assign(await submissionDownloadUrl(submissionId));
          } catch (err) {
            setError(getErrorMessage(err));
          } finally {
            setBusy(false);
          }
        }}
        className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200 disabled:opacity-60">
        <Download size={13} /> {fileName}
      </button>
      {error && <span className="text-xs text-red-600">{error}</span>}
    </span>
  );
}
