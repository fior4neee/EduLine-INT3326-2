import { useEffect, useState, type FormEvent } from "react";
import { FileUp, Trash2, Video } from "lucide-react";
import { getErrorMessage } from "../services/api";
import { updateLesson, type OutlineModule } from "../services/courses";
import { getLesson, type Lesson } from "../services/lessons";
import { LESSON_FILE_RULES, removeLessonVideo, uploadLessonFile, type LessonFileKind } from "../services/uploads";

const field = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500";

// Course staff: edit a lesson (title, duration, preview, text, module) and, for
// Video and Document lessons, upload its video or PDFs.
export default function LessonEditor({
  lessonId,
  modules,
  onSaved,
  onCancel,
}: {
  lessonId: string;
  modules: OutlineModule[];
  onSaved: (message: string) => void;
  onCancel: () => void;
}) {
  const [lesson, setLesson] = useState<Lesson | null>(null);
  const [title, setTitle] = useState("");
  const [minutes, setMinutes] = useState("");
  const [isPreview, setIsPreview] = useState(false);
  const [text, setText] = useState("");
  const [moduleId, setModuleId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    void (async () => {
      try {
        const l = await getLesson(lessonId);
        setLesson(l);
        setTitle(l.title);
        setMinutes(l.estimatedDurationMinutes?.toString() ?? "");
        setIsPreview(l.isPreview);
        setText(l.textContent ?? "");
        setModuleId(l.moduleId);
      } catch (err) {
        setError(getErrorMessage(err));
      }
    })();
  }, [lessonId]);

  if (!lesson) {
    return <p className="border-t border-slate-100 px-5 py-4 text-sm text-slate-500">{error || "Đang tải bài học…"}</p>;
  }

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await updateLesson(lesson.id, {
        title: title.trim(),
        estimatedDurationMinutes: minutes ? Number(minutes) : null,
        isPreview,
        ...(lesson.type === "Text" ? { textContent: text || null } : {}),
        ...(moduleId !== lesson.moduleId ? { moduleId } : {}),
      });
      onSaved(moduleId !== lesson.moduleId ? "Đã lưu và chuyển bài học sang chương khác." : "Đã lưu bài học.");
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 border-t border-slate-100 bg-blue-50/40 px-5 py-4">
      <form onSubmit={onSubmit} className="space-y-3">
        <p className="text-sm font-bold text-blue-900">Sửa bài học</p>
        <div className="grid gap-3 sm:grid-cols-[1fr_120px_220px]">
          <label className="text-xs font-semibold text-slate-600">
            Tên bài học
            <input required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)} className={`${field} mt-1 w-full`} />
          </label>
          <label className="text-xs font-semibold text-slate-600">
            Số phút
            <input type="number" min={1} max={1000} value={minutes} onChange={(e) => setMinutes(e.target.value)} className={`${field} mt-1 w-full`} />
          </label>
          <label className="text-xs font-semibold text-slate-600">
            Thuộc chương
            <select value={moduleId} onChange={(e) => setModuleId(e.target.value)} className={`${field} mt-1 w-full`}>
              {modules.map((m) => (
                <option key={m.id} value={m.id}>{m.title}</option>
              ))}
            </select>
          </label>
        </div>
        {lesson.type === "Text" && (
          <label className="block text-xs font-semibold text-slate-600">
            Nội dung bài đọc
            <textarea rows={10} maxLength={50_000} value={text} onChange={(e) => setText(e.target.value)}
              className={`${field} mt-1 w-full font-mono text-[13px]`} />
          </label>
        )}
        <label className="flex items-center gap-1.5 text-sm text-slate-700">
          <input type="checkbox" checked={isPreview} onChange={(e) => setIsPreview(e.target.checked)} />
          Cho học thử (xem được khi chưa đăng ký)
        </label>
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex gap-2">
          <button type="submit" disabled={busy}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
            {busy ? "Đang lưu…" : "Lưu bài học"}
          </button>
          <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">
            Đóng
          </button>
        </div>
      </form>

      {lesson.type === "Video" && (
        <FileUploader
          lessonId={lesson.id}
          kind="video"
          current={lesson.isSampleVideo || !lesson.videoUrl ? "Chưa có video (đang dùng video mẫu khi phát triển)." : "Đã có video. Tải video mới sẽ thay video cũ."}
          onRemove={lesson.isSampleVideo || !lesson.videoUrl ? undefined : async () => {
            await removeLessonVideo(lesson.id);
            onSaved("Đã xóa video của bài học.");
          }}
          onDone={() => onSaved("Đã tải video lên.")}
        />
      )}
      {(lesson.type === "Document" || lesson.type === "Text" || lesson.type === "Video") && (
        <FileUploader
          lessonId={lesson.id}
          kind="resource"
          current={lesson.downloadableResources.length ? `${lesson.downloadableResources.length} tài liệu PDF đính kèm.` : "Chưa có tài liệu PDF."}
          onDone={() => onSaved("Đã thêm tài liệu PDF.")}
        />
      )}
    </div>
  );
}

function FileUploader({
  lessonId,
  kind,
  current,
  onDone,
  onRemove,
}: {
  lessonId: string;
  kind: LessonFileKind;
  current: string;
  onDone: () => void;
  onRemove?: () => Promise<void>;
}) {
  const rule = LESSON_FILE_RULES[kind];
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");

  const upload = async () => {
    if (!file) return;
    if (file.size > rule.maxMb * 1024 * 1024) {
      setError(`Tệp lớn hơn ${rule.maxMb} MB.`);
      return;
    }
    setError("");
    setProgress(0);
    try {
      await uploadLessonFile(lessonId, kind, file, setProgress);
      setFile(null);
      onDone();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setProgress(null);
    }
  };

  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white p-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-slate-800">
        {kind === "video" ? <Video size={16} /> : <FileUp size={16} />}
        {kind === "video" ? "Video bài giảng" : "Tài liệu PDF"}
      </p>
      <p className="mt-1 text-xs text-slate-500">{current} {rule.label}.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input type="file" accept={rule.accept} aria-label={kind === "video" ? "Chọn video" : "Chọn tệp PDF"}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" />
        <button type="button" disabled={!file || progress !== null} onClick={() => void upload()}
          className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
          {progress !== null ? `Đang tải ${progress}%` : "Tải lên"}
        </button>
        {onRemove && (
          <button type="button" disabled={progress !== null}
            onClick={() => {
              if (window.confirm("Xóa video của bài học này?")) void onRemove().catch((err) => setError(getErrorMessage(err)));
            }}
            className="inline-flex items-center gap-1 rounded-lg bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100">
            <Trash2 size={12} /> Xóa video
          </button>
        )}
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
