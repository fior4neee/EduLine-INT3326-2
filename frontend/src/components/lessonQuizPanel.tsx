import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Clock, XCircle } from "lucide-react";
import { getErrorMessage } from "../services/api";
import {
  getLessonQuiz,
  getQuizAttempt,
  saveQuizAnswers,
  startQuizAttempt,
  submitQuizAttempt,
  type LessonQuiz,
  type QuizAttempt,
} from "../services/lessonQuiz";

// "09:05"
function formatRemaining(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

// A Quiz lesson: summary, start/resume, answering (saved as you go), a countdown
// for timed quizzes, submit, and the result. Staff see the answer key instead.
export default function LessonQuizPanel({
  quizId,
  isStaff,
  onPassed,
}: {
  quizId: string;
  isStaff: boolean;
  // Called after a passing submit, so the page refreshes the lesson checkmark.
  onPassed: () => void;
}) {
  const [quiz, setQuiz] = useState<LessonQuiz | null>(null);
  const [attempt, setAttempt] = useState<QuizAttempt | null>(null);
  const [answers, setAnswers] = useState<Record<string, number | null>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(async () => {
    try {
      setQuiz(await getLessonQuiz(quizId));
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }, [quizId]);

  useEffect(() => {
    void load();
  }, [load]);

  const open = (a: QuizAttempt) => {
    setAttempt(a);
    setAnswers(Object.fromEntries(a.questions.map((q) => [q.id, q.selectedOptionIndex])));
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const begin = () => run(async () => open(await startQuizAttempt(quizId)));

  const submitting = useRef(false);
  const submit = useCallback(async () => {
    if (!attempt || submitting.current) return;
    submitting.current = true;
    await run(async () => {
      const done = await submitQuizAttempt(
        attempt.id,
        attempt.questions.map((q) => ({ questionId: q.id, selectedOptionIndex: answers[q.id] ?? null })),
      );
      setAttempt(done);
      if (done.result?.passed) onPassed();
      await load();
    });
    submitting.current = false;
  }, [attempt, answers, load, onPassed]);

  // Each choice is saved right away, so closing the tab loses nothing.
  const choose = (questionId: string, selectedOptionIndex: number) => {
    if (!attempt || attempt.status !== "InProgress") return;
    setAnswers((old) => ({ ...old, [questionId]: selectedOptionIndex }));
    saveQuizAnswers(attempt.id, [{ questionId, selectedOptionIndex }]).catch((err) => setError(getErrorMessage(err)));
  };

  // Countdown for timed quizzes; submits by itself when time is up.
  const expiresAt = attempt?.status === "InProgress" && attempt.expiresAt ? new Date(attempt.expiresAt).getTime() : null;
  useEffect(() => {
    if (expiresAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  useEffect(() => {
    if (expiresAt !== null && now >= expiresAt) void submit();
  }, [expiresAt, now, submit]);

  if (error && !quiz) {
    return <p className="rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">{error}</p>;
  }
  if (!quiz) return <p className="rounded-2xl border border-slate-200 p-6 text-slate-400">Đang tải bài kiểm tra…</p>;

  const meta = [
    `${quiz.questionCount} câu hỏi`,
    `Điểm đạt ${quiz.passingScorePercentage}%`,
    quiz.timeLimitMinutes ? `${quiz.timeLimitMinutes} phút` : "Không giới hạn thời gian",
    quiz.maxAttempts ? `Tối đa ${quiz.maxAttempts} lượt` : "Không giới hạn số lượt",
  ].join(" · ");

  const header = (
    <>
      <p className="text-xs font-bold uppercase tracking-wide text-violet-700">Bài kiểm tra</p>
      <h2 className="mt-1 text-xl font-bold text-slate-900">{quiz.title}</h2>
      <p className="mt-1 text-sm text-slate-600">{meta}</p>
      {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    </>
  );

  // Course staff: read-only answer key.
  if (isStaff && quiz.questions) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6">
        {header}
        <p className="mt-4 rounded-lg bg-slate-100 p-3 text-sm text-slate-600">Bạn đang xem đáp án với vai trò giảng viên/Admin.</p>
        <ol className="mt-5 space-y-4">
          {quiz.questions.map((q, i) => (
            <li key={q.id} className="rounded-xl border border-slate-200 p-4">
              <p className="font-semibold text-slate-900">
                Câu {i + 1}. {q.questionText} <span className="text-xs font-normal text-slate-500">({q.points} điểm)</span>
              </p>
              <ul className="mt-2 space-y-1 text-sm">
                {q.options.map((o, oi) => (
                  <li key={oi} className={oi === q.correctOptionIndex ? "font-semibold text-emerald-700" : "text-slate-700"}>
                    {oi === q.correctOptionIndex ? "✓ " : "• "}
                    {o}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      </div>
    );
  }

  // Taking the quiz, or looking at the result of the attempt just submitted.
  if (attempt) {
    const submitted = attempt.status === "Submitted";
    const unanswered = attempt.questions.filter((q) => answers[q.id] == null).length;
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6">
        {header}
        {expiresAt !== null && (
          <p className={`mt-4 inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold ${expiresAt - now < 60_000 ? "bg-red-50 text-red-700" : "bg-slate-100 text-slate-700"}`}>
            <Clock size={16} /> Còn lại {formatRemaining(expiresAt - now)}
          </p>
        )}
        {submitted && attempt.result && (
          <div className={`mt-4 rounded-xl p-4 ${attempt.result.passed ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800"}`}>
            <p className="font-bold">{attempt.result.passed ? "Bạn đã đạt bài kiểm tra!" : "Bạn chưa đạt điểm yêu cầu."}</p>
            <p className="mt-1 text-sm">
              Điểm: {attempt.result.score}/{attempt.result.maxScore}
            </p>
          </div>
        )}
        <div className="mt-5 space-y-4">
          {attempt.questions.map((q, i) => (
            <fieldset key={q.id} disabled={submitted || busy} className="rounded-xl border border-slate-200 p-4">
              <legend className="flex items-center gap-2 px-1 font-semibold text-slate-900">
                {submitted &&
                  (q.correct ? (
                    <CheckCircle2 size={18} className="text-emerald-600" aria-label="Đúng" />
                  ) : (
                    <XCircle size={18} className="text-red-500" aria-label="Sai" />
                  ))}
                Câu {i + 1}. {q.questionText}
              </legend>
              <div className="mt-2 space-y-1">
                {q.options.map((option, oi) => (
                  <label key={oi} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-50">
                    <input type="radio" name={q.id} checked={answers[q.id] === oi} onChange={() => choose(q.id, oi)} />
                    {option}
                  </label>
                ))}
              </div>
            </fieldset>
          ))}
        </div>
        <div className="mt-5 flex flex-wrap items-center gap-3">
          {submitted ? (
            <>
              {quiz.canStart && (
                <button type="button" disabled={busy} onClick={() => void begin()}
                  className="rounded-lg bg-violet-600 px-5 py-2.5 font-semibold text-white hover:bg-violet-700 disabled:opacity-50">
                  Làm lại
                </button>
              )}
              <button type="button" onClick={() => setAttempt(null)} className="rounded-lg px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">
                Đóng
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (unanswered > 0 && !window.confirm(`Còn ${unanswered} câu chưa trả lời. Vẫn nộp bài?`)) return;
                  void submit();
                }}
                className="rounded-lg bg-violet-600 px-5 py-2.5 font-semibold text-white hover:bg-violet-700 disabled:opacity-50"
              >
                {busy ? "Đang nộp…" : "Nộp bài"}
              </button>
              <span className="text-sm text-slate-500">Câu trả lời được lưu tự động.</span>
            </>
          )}
        </div>
      </div>
    );
  }

  // Summary: attempts so far, best score, start or resume.
  const canTake = quiz.canStart;
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-6">
      {header}
      {quiz.passed && (
        <p className="mt-4 inline-flex items-center gap-2 rounded-lg bg-emerald-50 px-3 py-1.5 text-sm font-semibold text-emerald-700">
          <CheckCircle2 size={16} /> Đã đạt
        </p>
      )}
      <p className="mt-4 text-sm text-slate-600">
        Số lượt đã làm: {quiz.attemptsUsed ?? 0}
        {quiz.maxAttempts ? `/${quiz.maxAttempts}` : ""}
        {quiz.bestResult && ` · Điểm cao nhất: ${quiz.bestResult.score}/${quiz.bestResult.maxScore}`}
      </p>
      {quiz.attempts && quiz.attempts.length > 0 && (
        <ul className="mt-3 space-y-1 text-sm">
          {quiz.attempts.map((a, i) => (
            <li key={a.attemptId}>
              <button type="button" onClick={() => void run(async () => open(await getQuizAttempt(a.attemptId)))}
                className="text-blue-600 hover:underline">
                Lượt {i + 1}: {a.score}/{a.maxScore} · {a.passed ? "Đạt" : "Chưa đạt"}
              </button>
            </li>
          ))}
        </ul>
      )}
      {canTake ? (
        <button type="button" disabled={busy} onClick={() => void begin()}
          className="mt-5 rounded-lg bg-violet-600 px-5 py-2.5 font-semibold text-white hover:bg-violet-700 disabled:opacity-50">
          {busy ? "Đang mở…" : quiz.openAttempt ? "Tiếp tục làm bài" : quiz.attemptsUsed ? "Làm lại" : "Bắt đầu làm bài"}
        </button>
      ) : (
        <p className="mt-5 text-sm text-slate-500">
          {quiz.attemptsRemaining === 0 ? "Bạn đã dùng hết số lượt làm bài." : "Chỉ học viên đang học khóa này mới làm được bài kiểm tra."}
        </p>
      )}
    </div>
  );
}
