import { useEffect, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { getErrorMessage } from "../services/api";
import { getLesson } from "../services/lessons";
import {
  createLessonQuiz,
  getLessonQuiz,
  listQuizAttempts,
  updateLessonQuiz,
  type QuizQuestionInput,
  type StaffAttemptRow,
} from "../services/lessonQuiz";

type Draft = QuizQuestionInput & { points: number };
const blank = (): Draft => ({ questionText: "", options: ["", "", "", ""], correctOptionIndex: 0, points: 10 });
const field = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-violet-500";

// Course staff: create the quiz of a new Quiz lesson (`moduleId`) or edit the quiz
// of an existing one (`lessonId`). Once a student has started, the questions are
// locked by the API; title and settings can still change.
export function LessonQuizEditor({
  moduleId,
  lessonId,
  onSaved,
  onCancel,
}: {
  moduleId?: string;
  lessonId?: string;
  onSaved: (message: string) => void;
  onCancel: () => void;
}) {
  const [quizId, setQuizId] = useState<string | null>(null);
  const [title, setTitle] = useState("Bài kiểm tra");
  const [passing, setPassing] = useState(70);
  const [time, setTime] = useState("");
  const [maxAttempts, setMaxAttempts] = useState("");
  const [minutes, setMinutes] = useState("15");
  const [questions, setQuestions] = useState<Draft[]>([blank()]);
  const [locked, setLocked] = useState(false);
  const [loading, setLoading] = useState(Boolean(lessonId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!lessonId) return;
    void (async () => {
      try {
        const lesson = await getLesson(lessonId);
        if (!lesson.quizId) throw new Error("Bài học này chưa có bài kiểm tra.");
        const [quiz, attempts] = await Promise.all([getLessonQuiz(lesson.quizId), listQuizAttempts(lesson.quizId)]);
        setQuizId(quiz.id);
        setTitle(quiz.title);
        setPassing(quiz.passingScorePercentage);
        setTime(quiz.timeLimitMinutes?.toString() ?? "");
        setMaxAttempts(quiz.maxAttempts?.toString() ?? "");
        setQuestions((quiz.questions ?? []).map((q) => ({ ...q })));
        setLocked(attempts.length > 0);
      } catch (err) {
        setError(err instanceof Error && !("isAxiosError" in err) ? err.message : getErrorMessage(err));
      } finally {
        setLoading(false);
      }
    })();
  }, [lessonId]);

  const update = (qi: number, change: Partial<Draft>) =>
    setQuestions((old) => old.map((q, i) => (i === qi ? { ...q, ...change } : q)));
  const incomplete = questions.some((q) => !q.questionText.trim() || q.options.length < 2 || q.options.some((o) => !o.trim()));

  const save = async () => {
    setBusy(true);
    setError("");
    const settings = {
      title: title.trim(),
      passingScorePercentage: passing,
      timeLimitMinutes: time ? Number(time) : null,
      maxAttempts: maxAttempts ? Number(maxAttempts) : null,
    };
    try {
      if (quizId) {
        await updateLessonQuiz(quizId, locked ? settings : { ...settings, questions });
        onSaved("Đã lưu bài kiểm tra.");
      } else {
        await createLessonQuiz(moduleId!, { ...settings, estimatedDurationMinutes: Number(minutes) || null, questions });
        onSaved("Đã thêm bài kiểm tra vào cuối chương.");
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (loading) return <p className="border-t border-slate-100 px-5 py-4 text-sm text-slate-500">Đang tải bài kiểm tra…</p>;

  return (
    <div className="space-y-4 border-t border-slate-100 bg-violet-50/40 px-5 py-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-sm font-bold text-violet-900">{quizId ? "Sửa bài kiểm tra" : "Bài kiểm tra mới"}</p>
        {locked && (
          <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
            Đã có học viên làm: câu hỏi bị khóa, vẫn sửa được tên và cài đặt
          </span>
        )}
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="text-xs font-semibold text-slate-600 sm:col-span-4">
          Tên bài kiểm tra
          <input value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} className={`${field} mt-1 w-full`} />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Điểm đạt (%)
          <input type="number" min={0} max={100} value={passing} onChange={(e) => setPassing(Number(e.target.value))} className={`${field} mt-1 w-full`} />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Thời gian (phút, trống = không giới hạn)
          <input type="number" min={1} max={600} value={time} onChange={(e) => setTime(e.target.value)} className={`${field} mt-1 w-full`} />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Số lần làm (trống = không giới hạn)
          <input type="number" min={1} max={100} value={maxAttempts} onChange={(e) => setMaxAttempts(e.target.value)} className={`${field} mt-1 w-full`} />
        </label>
        {!quizId && (
          <label className="text-xs font-semibold text-slate-600">
            Thời lượng ước tính (phút)
            <input type="number" min={1} max={1000} value={minutes} onChange={(e) => setMinutes(e.target.value)} className={`${field} mt-1 w-full`} />
          </label>
        )}
      </div>

      {questions.map((q, qi) => (
        <fieldset key={qi} disabled={locked} className="rounded-xl border border-slate-200 bg-white p-4 disabled:opacity-80">
          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-800">Câu {qi + 1}</span>
            <button type="button" disabled={locked || questions.length <= 1}
              onClick={() => setQuestions((old) => old.filter((_, i) => i !== qi))}
              className="ml-auto rounded p-1 text-slate-400 hover:text-red-600 disabled:opacity-30" aria-label={`Xóa câu ${qi + 1}`}>
              <Trash2 size={16} />
            </button>
          </div>
          <textarea value={q.questionText} maxLength={2000} rows={2} onChange={(e) => update(qi, { questionText: e.target.value })}
            placeholder="Nội dung câu hỏi" aria-label={`Nội dung câu ${qi + 1}`} className={`${field} mt-3 w-full`} />
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {q.options.map((option, oi) => (
              <div key={oi} className="flex items-center gap-2">
                <input type="radio" name={`lq-correct-${qi}`} checked={q.correctOptionIndex === oi}
                  onChange={() => update(qi, { correctOptionIndex: oi })} aria-label={`Đáp án đúng là lựa chọn ${oi + 1}, câu ${qi + 1}`} />
                <input value={option} maxLength={500} placeholder={`Lựa chọn ${oi + 1}`}
                  onChange={(e) => update(qi, { options: q.options.map((v, j) => (j === oi ? e.target.value : v)) })}
                  className={`${field} min-w-0 flex-1`} />
                {q.options.length > 2 && (
                  <button type="button" aria-label={`Xóa lựa chọn ${oi + 1}`}
                    onClick={() => update(qi, {
                      options: q.options.filter((_, j) => j !== oi),
                      correctOptionIndex: q.correctOptionIndex === oi ? 0 : q.correctOptionIndex > oi ? q.correctOptionIndex - 1 : q.correctOptionIndex,
                    })}
                    className="text-slate-300 hover:text-red-500">×</button>
                )}
              </div>
            ))}
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" disabled={q.options.length >= 8} onClick={() => update(qi, { options: [...q.options, ""] })}
              className="text-xs font-semibold text-violet-700 disabled:opacity-40">+ Thêm lựa chọn</button>
            <label className="ml-auto text-xs text-slate-600">
              Điểm
              <input type="number" min={1} max={1000} value={q.points} onChange={(e) => update(qi, { points: Number(e.target.value) })}
                className={`${field} ml-1 w-20`} />
            </label>
          </div>
        </fieldset>
      ))}

      <div className="flex flex-wrap gap-2">
        {!locked && (
          <button type="button" onClick={() => setQuestions((old) => [...old, blank()])}
            className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-white px-3 py-2 text-sm font-semibold text-violet-700">
            <Plus size={15} /> Thêm câu hỏi
          </button>
        )}
        <button type="button" disabled={busy || !title.trim() || (!locked && incomplete)} onClick={() => void save()}
          className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-50">
          {busy ? "Đang lưu…" : quizId ? "Lưu thay đổi" : "Tạo bài kiểm tra"}
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">
          Hủy
        </button>
      </div>
      {!locked && incomplete && <p className="text-xs text-slate-500">Điền nội dung cho mọi câu hỏi và lựa chọn để lưu.</p>}
    </div>
  );
}

const dateTime = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" }) : "—";

// Course staff: every student's attempts at a lesson quiz, newest first.
export function QuizAttemptsTable({ lessonId, onClose }: { lessonId: string; onClose: () => void }) {
  const [rows, setRows] = useState<StaffAttemptRow[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    void (async () => {
      try {
        const lesson = await getLesson(lessonId);
        if (!lesson.quizId) throw new Error("no quiz");
        setRows(await listQuizAttempts(lesson.quizId));
      } catch (err) {
        setError(getErrorMessage(err));
      }
    })();
  }, [lessonId]);

  const submitted = rows?.filter((r) => r.status === "Submitted") ?? [];
  const passRate = submitted.length ? Math.round((submitted.filter((r) => r.passed).length / submitted.length) * 100) : null;

  return (
    <div className="border-t border-slate-100 bg-slate-50/60 px-5 py-4">
      <div className="flex items-center gap-3">
        <p className="text-sm font-bold text-slate-900">Kết quả bài kiểm tra</p>
        {rows && (
          <span className="text-xs text-slate-500">
            {rows.length} lượt · {submitted.length} đã nộp{passRate !== null ? ` · ${passRate}% đạt` : ""}
          </span>
        )}
        <button type="button" onClick={onClose} className="ml-auto text-xs font-semibold text-slate-500 hover:underline">Đóng</button>
      </div>
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
      {rows && rows.length === 0 && <p className="mt-2 text-sm text-slate-500">Chưa có học viên làm bài.</p>}
      {rows && rows.length > 0 && (
        <div className="mt-3 max-h-80 overflow-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[560px] text-left text-sm">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500">
              <tr><th className="px-3 py-2">Học viên</th><th className="px-3 py-2">Trạng thái</th><th className="px-3 py-2">Điểm</th><th className="px-3 py-2">Bắt đầu</th><th className="px-3 py-2">Nộp lúc</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="px-3 py-2">{r.student.lastName} {r.student.firstName} <span className="text-xs text-slate-400">@{r.student.username}</span></td>
                  <td className="px-3 py-2">
                    {r.status === "InProgress" ? (
                      <span className="rounded-full bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700">Đang làm</span>
                    ) : r.passed ? (
                      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">Đạt</span>
                    ) : (
                      <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700">Chưa đạt</span>
                    )}
                  </td>
                  <td className="px-3 py-2">{r.score !== null ? `${r.score}/${r.maxScore}` : "—"}</td>
                  <td className="px-3 py-2 text-slate-500">{dateTime(r.startedAt)}</td>
                  <td className="px-3 py-2 text-slate-500">{dateTime(r.submittedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
