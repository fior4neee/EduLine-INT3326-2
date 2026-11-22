import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getErrorMessage } from '../services/api';
import { getCourse } from '../services/courses';
import { getFinalQuiz, saveFinalQuizAnswers, startFinalQuiz, submitFinalQuiz, type FinalQuiz, type FinalQuizAttempt } from '../services/finalQuiz';

export default function CourseFinalQuizPage() {
  const { idOrSlug = '' } = useParams();
  const [courseTitle, setCourseTitle] = useState('');
  const [courseId, setCourseId] = useState('');
  const [quiz, setQuiz] = useState<FinalQuiz | null>(null);
  const [attempt, setAttempt] = useState<FinalQuizAttempt | null>(null);
  const [answers, setAnswers] = useState<Record<string, number | null>>({});
  const [result, setResult] = useState<{ score: number; maxScore: number; passed: boolean } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);

  const load = useCallback(async () => {
    try {
      const course = await getCourse(idOrSlug);
      setCourseTitle(course.title); setCourseId(course.id);
      const data = await getFinalQuiz(course.id);
      setQuiz(data);
    } catch (e) { setError(getErrorMessage(e)); }
    finally { setLoaded(true); }
  }, [idOrSlug]);

  useEffect(() => { void load(); }, [load]);

  const begin = async () => {
    if (!courseId) return;
    setBusy(true); setError('');
    try {
      const current = await startFinalQuiz(courseId);
      setAttempt(current);
      setAnswers(Object.fromEntries(current.questions.map(q => [q.id, q.selectedOptionIndex])));
    } catch (e) { setError(getErrorMessage(e)); }
    finally { setBusy(false); }
  };

  const submit = async () => {
    if (!attempt) return;
    setBusy(true); setError('');
    try {
      const submitted = await submitFinalQuiz(attempt.attemptId, attempt.questions.map(q => ({ questionId: q.id, selectedOptionIndex: answers[q.id] ?? null })));
      setResult({ score: submitted.score, maxScore: submitted.maxScore, passed: submitted.passed });
      setAttempt(null);
      await load();
    } catch (e) { setError(getErrorMessage(e)); }
    finally { setBusy(false); }
  };

  const chooseAnswer = async (questionId: string, selectedOptionIndex: number) => {
    if (!attempt) return;
    setAnswers(old => ({ ...old, [questionId]: selectedOptionIndex }));
    try {
      await saveFinalQuizAnswers(attempt.attemptId, [{ questionId, selectedOptionIndex }]);
    } catch (e) { setError(getErrorMessage(e)); }
  };

  if (!loaded) return <main className="mx-auto max-w-3xl px-6 py-16 text-slate-500">Äang táº£i quiz tá»•ng káº¿tâ€¦</main>;
  return <main className="mx-auto max-w-3xl px-5 py-10 sm:px-8">
    <Link to={`/courses/${idOrSlug}`} className="text-sm font-semibold text-blue-600 hover:underline">â† {courseTitle || 'KhÃ³a há»c'}</Link>
    <div className="mt-5 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-8">
      {error && <p role="alert" className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      {!quiz ? <><h1 className="text-2xl font-bold text-slate-900">ChÆ°a cÃ³ quiz tá»•ng káº¿t</h1><p className="mt-2 text-slate-600">Giáº£ng viÃªn chÆ°a táº¡o bÃ i quiz tá»•ng káº¿t cho khÃ³a há»c nÃ y.</p></> : <>
        <p className="text-xs font-bold uppercase tracking-wide text-violet-700">Quiz tá»•ng káº¿t khÃ³a há»c</p>
        <h1 className="mt-2 text-2xl font-bold text-slate-900">{quiz.title}</h1>
        <p className="mt-2 text-sm text-slate-600">{quiz.questions.length} cÃ¢u há»i Â· Äiá»ƒm Ä‘áº¡t {quiz.passingScorePercentage}%{quiz.timeLimitMinutes ? ` Â· ${quiz.timeLimitMinutes} phÃºt` : ''}</p>
        {result && <div className={`mt-5 rounded-xl p-4 ${result.passed ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-50 text-amber-800'}`}><p className="font-bold">{result.passed ? 'Báº¡n Ä‘Ã£ Ä‘áº¡t bÃ i quiz!' : 'Báº¡n chÆ°a Ä‘áº¡t Ä‘iá»ƒm yÃªu cáº§u.'}</p><p className="mt-1 text-sm">Äiá»ƒm: {result.score}/{result.maxScore}</p></div>}
        {attempt ? <div className="mt-6 space-y-5">{attempt.questions.map((q, i) => <fieldset key={q.id} className="rounded-xl border border-slate-200 p-4"><legend className="px-1 font-semibold text-slate-900">CÃ¢u {i + 1}. {q.questionText}</legend><div className="mt-2 space-y-2">{q.options.map((option, oi) => <label key={oi} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm text-slate-700 hover:bg-slate-50"><input type="radio" name={q.id} checked={answers[q.id] === oi} onChange={() => void chooseAnswer(q.id, oi)} />{option}</label>)}</div></fieldset>)}<button type="button" disabled={busy} onClick={() => void submit()} className="rounded-lg bg-violet-600 px-5 py-2.5 font-semibold text-white disabled:opacity-50">{busy ? 'Äang ná»™pâ€¦' : 'Ná»™p bÃ i'}</button></div> : <div className="mt-6"><p className="text-sm text-slate-600">Sá»‘ láº§n Ä‘Ã£ lÃ m: {quiz.attemptsUsed ?? 0}{quiz.maxAttempts ? `/${quiz.maxAttempts}` : ''}{quiz.attemptsRemaining !== null && quiz.attemptsRemaining !== undefined ? ` Â· CÃ²n ${quiz.attemptsRemaining} lÆ°á»£t` : ''}</p>{quiz.latestResult && !result && <p className="mt-2 text-sm text-slate-600">Láº§n gáº§n nháº¥t: {quiz.latestResult.score}/{quiz.latestResult.maxScore} Â· {quiz.latestResult.passed ? 'Äáº¡t' : 'ChÆ°a Ä‘áº¡t'}</p>}<button type="button" disabled={busy || quiz.attemptsRemaining === 0} onClick={() => void begin()} className="mt-4 rounded-lg bg-violet-600 px-5 py-2.5 font-semibold text-white disabled:opacity-50">{busy ? 'Äang má»Ÿ quizâ€¦' : quiz.attemptsUsed ? 'LÃ m láº¡i quiz' : 'Báº¯t Ä‘áº§u lÃ m quiz'}</button></div>}
      </>}
    </div>
  </main>;
}

