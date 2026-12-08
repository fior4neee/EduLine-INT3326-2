import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { Bot, Lock, Send, X } from "lucide-react";
import { useAuth } from "../auth/auth-context";
import { getErrorMessage } from "../services/api";
import TutorRichText from "./tutorRichText";
import { askTutor, MAX_QUESTION_LENGTH, tutorLock, type TutorAnswer, type TutorLock } from "../services/tutor";
import { useTutorPageLock } from "../services/tutorPageLock";

// Starter questions shown before the first message.
const SUGGESTIONS = ["Đăng ký khóa học có mất phí không?", "Khóa học này học trong bao lâu?", "Ai là giảng viên của khóa này?"];

// "Bài tập: X" → "X", since the sentence already says "bài tập".
const shortTitle = (t: string) => t.replace(/^bài tập\s*:\s*/i, "") || t;

type Message =
  | { role: "user"; text: string }
  | { role: "tutor"; reply: TutorAnswer }
  | { role: "error"; text: string }
  | ({ role: "locked" } & TutorLock);

// Floating AI tutor for logged-in users. On a course or lesson page it sends the
// course, so "this course" works. Answers use only light formatting rendered as
// React elements (tutorRichText.tsx): no HTML is ever rendered.
export default function TutorChat() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [busy, setBusy] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  const pageLock = useTutorPageLock();

  // /courses/<slug> or /courses/<slug>/lessons/<id>
  const course = /^\/courses\/([^/]+)/.exec(pathname)?.[1];

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages, busy]);

  if (!user) return null;

  const ask = async (raw: string) => {
    const text = raw.trim();
    if (!text || busy || pageLock) return;
    setQuestion("");
    setMessages((m) => [...m, { role: "user", text }]);
    setBusy(true);
    try {
      const reply = await askTutor(text, course);
      setMessages((m) => [...m, { role: "tutor", reply }]);
    } catch (err) {
      const locked = tutorLock(err);
      setMessages((m) => [...m, locked ? { role: "locked", ...locked } : { role: "error", text: getErrorMessage(err) }]);
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    void ask(question);
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={pageLock ? "Trợ lý AI tạm nghỉ trên trang này" : "Mở trợ lý AI"}
        className={`fixed bottom-5 right-5 z-50 inline-flex items-center gap-2 rounded-full px-4 py-3 text-sm font-semibold shadow-lg ${
          pageLock ? "bg-slate-200 text-slate-600 hover:bg-slate-300" : "bg-violet-600 text-white hover:bg-violet-700"
        }`}
      >
        {pageLock ? <Lock size={18} /> : <Bot size={20} />} Trợ lý AI
      </button>
    );
  }

  return (
    <section
      aria-label="Trợ lý AI"
      className="fixed bottom-5 right-5 z-50 flex h-[min(560px,80vh)] w-[min(380px,calc(100vw-2.5rem))] flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
    >
      <header className="flex items-center justify-between bg-violet-600 px-4 py-3 text-white">
        <p className="flex items-center gap-2 font-semibold">
          <Bot size={18} /> Trợ lý AI EduLine
        </p>
        <button type="button" onClick={() => setOpen(false)} aria-label="Đóng" className="rounded p-1 hover:bg-violet-700">
          <X size={18} />
        </button>
      </header>

      <div className="flex-1 space-y-3 overflow-y-auto p-4 text-sm">
        <p className="rounded-xl bg-slate-50 p-3 text-slate-600">
          Chào bạn! 👋 Mình là trợ lý AI của EduLine. Cứ hỏi mình về khóa học, giảng viên, thời gian học hay bất kỳ kiến
          thức nào bạn đang học nhé, mình rất vui được giúp!
        </p>
        {pageLock && (
          <p role="status" className="rounded-xl bg-amber-50 p-3 text-amber-800">
            Trợ lý AI tạm nghỉ trên trang bài tập <strong>{shortTitle(pageLock.title)}</strong>, để bài làm là của chính bạn nhé. ✍️
            Bạn vẫn có thể hỏi mình về kiến thức chung ở các trang khác, nhưng mình sẽ không làm hộ đề bài đâu!
          </p>
        )}
        {!pageLock && messages.length === 0 && (
          <div className="flex flex-wrap gap-2">
            {SUGGESTIONS.filter((s) => course || !/khóa (học )?này/i.test(s)).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => void ask(s)}
                className="rounded-full border border-violet-200 bg-violet-50 px-3 py-1 text-xs text-violet-700 hover:bg-violet-100"
              >
                {s}
              </button>
            ))}
          </div>
        )}
        {messages.map((m, i) =>
          m.role === "user" ? (
            <p key={i} className="ml-8 whitespace-pre-wrap rounded-xl bg-violet-600 p-3 text-white">
              {m.text}
            </p>
          ) : m.role === "locked" ? (
            <LockedMessage key={i} lock={m} pathname={pathname} onNavigate={() => setOpen(false)} />
          ) : m.role === "error" ? (
            <p key={i} role="alert" className="mr-8 rounded-xl bg-red-50 p-3 text-red-700">
              {m.text}
            </p>
          ) : (
            <div key={i} className="mr-8 space-y-2 rounded-xl bg-slate-100 p-3 text-slate-800">
              {m.reply.answer && <TutorRichText text={m.reply.answer} />}
              {m.reply.disclaimer && (
                <p className="rounded-lg bg-amber-50 p-2 text-xs text-amber-800">{m.reply.disclaimer}</p>
              )}
              {m.reply.sources.length > 0 && (
                <p className="text-xs text-slate-500">
                  Nguồn:{" "}
                  {m.reply.sources.map((s, si) => (
                    <span key={s.url}>
                      {si > 0 && ", "}
                      <Link to={s.url} className="font-semibold text-blue-600 hover:underline">
                        {s.title}
                      </Link>
                    </span>
                  ))}
                </p>
              )}
            </div>
          ),
        )}
        {busy && <p className="mr-8 rounded-xl bg-slate-100 p-3 text-slate-400">Mình đang suy nghĩ…</p>}
        <div ref={bottom} />
      </div>

      <form onSubmit={onSubmit} className="flex gap-2 border-t border-slate-200 p-3">
        <input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          maxLength={MAX_QUESTION_LENGTH}
          disabled={Boolean(pageLock)}
          placeholder={pageLock ? "Trợ lý AI tạm nghỉ trên trang bài tập" : "Nhập câu hỏi…"}
          aria-label="Câu hỏi cho trợ lý AI"
          className="h-10 flex-1 rounded-lg border border-slate-200 px-3 outline-none focus:border-violet-500"
        />
        <button
          type="submit"
          disabled={busy || !question.trim() || Boolean(pageLock)}
          aria-label="Gửi"
          className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-violet-600 text-white hover:bg-violet-700 disabled:opacity-50"
        >
          <Send size={16} />
        </button>
      </form>
      <p className="px-3 pb-2 text-[11px] text-slate-400">
        Câu hỏi được gửi tới dịch vụ AI bên ngoài (DeepSeek). Đừng nhập thông tin cá nhân.
      </p>
    </section>
  );
}

// Why the tutor refused: the open quiz or quizzes (newest first), or the assignment
// the question repeats, each with a link back unless it is the current page.
function LockedMessage({ lock, pathname, onNavigate }: { lock: TutorLock; pathname: string; onNavigate: () => void }) {
  const linkFor = (url: string, label: string) =>
    url === pathname ? (
      <span className="text-amber-700">(trang này)</span>
    ) : (
      <Link to={url} onClick={onNavigate} className="font-semibold text-blue-600 hover:underline">
        {label}
      </Link>
    );
  const [first] = lock.items;

  if (lock.kind === "assignment") {
    return (
      <p role="alert" className="mr-8 rounded-xl bg-amber-50 p-3 text-amber-800">
        Câu này giống đề bài tập <strong>{shortTitle(first.title)}</strong> mà bạn chưa hoàn thành, nên mình không làm hộ được
        nhé. ✍️ Bạn cứ hỏi mình từng khái niệm bạn còn vướng, mình giải thích ngay! {linkFor(first.url, "Mở bài tập")}
      </p>
    );
  }
  if (lock.items.length === 1) {
    return (
      <p role="alert" className="mr-8 rounded-xl bg-amber-50 p-3 text-amber-800">
        Bạn đang làm dở bài <strong>{first.title}</strong>
        {first.courseTitle && <> ({first.courseTitle})</>}, nên trợ lý AI tạm nghỉ để bài làm công bằng nhé. 📝 Nộp bài xong
        là mình quay lại giúp bạn ngay! {first.url !== pathname && linkFor(first.url, "Quay lại bài kiểm tra")}
      </p>
    );
  }
  return (
    <div role="alert" className="mr-8 space-y-2 rounded-xl bg-amber-50 p-3 text-amber-800">
      <p>
        Bạn đang làm dở <strong>{lock.items.length} bài kiểm tra</strong>, nên trợ lý AI tạm nghỉ để bài làm công bằng nhé.
        📝 Nộp hết các bài này là mình quay lại giúp bạn ngay!
      </p>
      <ul className="list-disc space-y-1 pl-5">
        {lock.items.map((q) => (
          <li key={q.url}>
            <strong>{q.title}</strong>
            {q.courseTitle && <span className="text-amber-700"> · {q.courseTitle}</span>} {linkFor(q.url, "Mở")}
          </li>
        ))}
      </ul>
    </div>
  );
}
