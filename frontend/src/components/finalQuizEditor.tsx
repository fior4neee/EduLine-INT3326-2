import { useCallback, useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { getErrorMessage } from '../services/api';
import { getFinalQuizForEditor, saveFinalQuiz, type FinalQuiz, type FinalQuizQuestion } from '../services/finalQuiz';

type DraftQuestion = { questionText: string; options: string[]; correctOptionIndex: number; points: number };
const blankQuestion = (): DraftQuestion => ({ questionText: '', options: ['', '', '', ''], correctOptionIndex: 0, points: 10 });
const field = 'rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-violet-500';

export default function FinalQuizEditor({ courseId }: { courseId: string }) {
  const [quiz, setQuiz] = useState<FinalQuiz | null>(null);
  const [title, setTitle] = useState('Bài quiz tổng kết khóa học');
  const [passing, setPassing] = useState(70);
  const [time, setTime] = useState('');
  const [maxAttempts, setMaxAttempts] = useState('');
  const [questions, setQuestions] = useState<DraftQuestion[]>([blankQuestion()]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const load = useCallback(async () => {
    try {
      const item = await getFinalQuizForEditor(courseId);
      setQuiz(item);
      if (item) {
        setTitle(item.title);
        setPassing(item.passingScorePercentage);
        setTime(item.timeLimitMinutes?.toString() ?? '');
        setMaxAttempts(item.maxAttempts?.toString() ?? '');
        setQuestions(item.questions.map((q: FinalQuizQuestion) => ({ questionText: q.questionText, options: q.options, correctOptionIndex: q.correctOptionIndex ?? 0, points: q.points })));
      }
    } catch (e) { setError(getErrorMessage(e)); }
    finally { setLoading(false); }
  }, [courseId]);

  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    setBusy(true); setError(''); setMessage('');
    try {
      const result = await saveFinalQuiz(courseId, { title: title.trim(), passingScorePercentage: passing,
        timeLimitMinutes: time ? Number(time) : null, maxAttempts: maxAttempts ? Number(maxAttempts) : null, questions });
      setQuiz(result); setMessage('Đã lưu bài quiz tổng kết.');
    } catch (e) { setError(getErrorMessage(e)); }
    finally { setBusy(false); }
  };

  if (loading) return <section className="mt-8 rounded-2xl border border-slate-200 p-6 text-sm text-slate-500">Đang tải quiz tổng kết…</section>;

  return <section className="mt-8 rounded-2xl border border-violet-200 bg-violet-50/40 p-5 sm:p-6">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><h2 className="text-xl font-bold text-slate-900">Quiz tổng kết khóa học</h2>
        <p className="mt-1 text-sm text-slate-600">Học viên chỉ làm được sau khi hoàn thành toàn bộ khóa học.</p></div>
      {quiz?.locked && <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">Đã có lượt làm, nội dung bị khóa</span>}
    </div>
    {error && <p role="alert" className="mt-4 rounded-lg bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {message && <p className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-700">{message}</p>}
    <div className="mt-5 grid gap-3 sm:grid-cols-3">
      <label className="text-xs font-semibold text-slate-600 sm:col-span-3">Tên quiz<input disabled={quiz?.locked} value={title} onChange={e => setTitle(e.target.value)} maxLength={200} className={`${field} mt-1 w-full`} /></label>
      <label className="text-xs font-semibold text-slate-600">Điểm đạt (%)<input disabled={quiz?.locked} type="number" min={0} max={100} value={passing} onChange={e => setPassing(Number(e.target.value))} className={`${field} mt-1 w-full`} /></label>
      <label className="text-xs font-semibold text-slate-600">Thời gian (phút, tùy chọn)<input disabled={quiz?.locked} type="number" min={1} max={600} value={time} onChange={e => setTime(e.target.value)} className={`${field} mt-1 w-full`} /></label>
      <label className="text-xs font-semibold text-slate-600">Số lần làm (để trống = không giới hạn)<input disabled={quiz?.locked} type="number" min={1} max={100} value={maxAttempts} onChange={e => setMaxAttempts(e.target.value)} className={`${field} mt-1 w-full`} /></label>
    </div>
    <div className="mt-5 space-y-4">
      {questions.map((q, qi) => <div key={qi} className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center gap-2"><span className="font-semibold text-slate-800">Câu {qi + 1}</span><button type="button" disabled={quiz?.locked || questions.length <= 1} onClick={() => setQuestions(old => old.filter((_, i) => i !== qi))} className="ml-auto rounded p-1 text-slate-400 hover:text-red-600 disabled:opacity-30" aria-label={`Xóa câu ${qi + 1}`}><Trash2 size={16}/></button></div>
        <input disabled={quiz?.locked} required value={q.questionText} onChange={e => setQuestions(old => old.map((x, i) => i === qi ? { ...x, questionText: e.target.value } : x))} placeholder="Nội dung câu hỏi" className={`${field} mt-3 w-full`} />
        <div className="mt-3 grid gap-2 sm:grid-cols-2">{q.options.map((option, oi) => <div key={oi} className="flex items-center gap-2">
          <input type="radio" name={`correct-${qi}`} disabled={quiz?.locked} checked={q.correctOptionIndex === oi} onChange={() => setQuestions(old => old.map((x, i) => i === qi ? { ...x, correctOptionIndex: oi } : x))} aria-label={`Chọn đáp án đúng ${oi + 1} câu ${qi + 1}`} />
          <input disabled={quiz?.locked} required value={option} onChange={e => setQuestions(old => old.map((x, i) => i === qi ? { ...x, options: x.options.map((v, j) => j === oi ? e.target.value : v) } : x))} placeholder={`Đáp án ${oi + 1}`} className={`${field} min-w-0 flex-1`} />
        </div>)}</div>
        <div className="mt-3 flex flex-wrap items-center gap-3"><button type="button" disabled={quiz?.locked || q.options.length >= 8} onClick={() => setQuestions(old => old.map((x, i) => i === qi ? { ...x, options: [...x.options, ''] } : x))} className="text-xs font-semibold text-violet-700">+ Thêm lựa chọn</button><label className="ml-auto text-xs text-slate-600">Điểm <input disabled={quiz?.locked} type="number" min={1} max={1000} value={q.points} onChange={e => setQuestions(old => old.map((x, i) => i === qi ? { ...x, points: Number(e.target.value) } : x))} className={`${field} ml-1 w-20`} /></label></div>
      </div>)}
    </div>
    {!quiz?.locked && <div className="mt-4 flex flex-wrap gap-2"><button type="button" onClick={() => setQuestions(old => [...old, blankQuestion()])} className="inline-flex items-center gap-1 rounded-lg border border-violet-200 bg-white px-3 py-2 text-sm font-semibold text-violet-700"><Plus size={15}/> Thêm câu hỏi</button><button type="button" disabled={busy || !title.trim() || questions.some(q => !q.questionText.trim() || q.options.length < 2 || q.options.some(o => !o.trim()))} onClick={() => void save()} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? 'Đang lưu…' : quiz ? 'Lưu thay đổi' : 'Tạo quiz tổng kết'}</button></div>}
  </section>;
}
