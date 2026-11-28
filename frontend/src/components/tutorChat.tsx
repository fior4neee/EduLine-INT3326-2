import { useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import { Bot, Send, X } from "lucide-react";
import { useAuth } from "../auth/auth-context";
import { getErrorMessage } from "../services/api";
import TutorRichText from "./tutorRichText";
import { askTutor, MAX_QUESTION_LENGTH, type TutorAnswer } from "../services/tutor";

// Starter questions shown before the first message.
const SUGGESTIONS = ["Đăng ký khóa học có mất phí không?", "Khóa học này học trong bao lâu?", "Ai là giảng viên của khóa này?"];

type Message = { role: "user"; text: string } | { role: "tutor"; reply: TutorAnswer } | { role: "error"; text: string };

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

  // /courses/<slug> or /courses/<slug>/lessons/<id>
  const course = /^\/courses\/([^/]+)/.exec(pathname)?.[1];

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [messages, busy]);

  if (!user) return null;

  const ask = async (raw: string) => {
    const text = raw.trim();
    if (!text || busy) return;
    setQuestion("");
    setMessages((m) => [...m, { role: "user", text }]);
    setBusy(true);
    try {
      const reply = await askTutor(text, course);
      setMessages((m) => [...m, { role: "tutor", reply }]);
    } catch (err) {
      setMessages((m) => [...m, { role: "error", text: getErrorMessage(err) }]);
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
        aria-label="Mở trợ lý AI"
        className="fixed bottom-5 right-5 z-50 inline-flex items-center gap-2 rounded-full bg-violet-600 px-4 py-3 text-sm font-semibold text-white shadow-lg hover:bg-violet-700"
      >
        <Bot size={20} /> Trợ lý AI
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
        {messages.length === 0 && (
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
          placeholder="Nhập câu hỏi…"
          aria-label="Câu hỏi cho trợ lý AI"
          className="h-10 flex-1 rounded-lg border border-slate-200 px-3 outline-none focus:border-violet-500"
        />
        <button
          type="submit"
          disabled={busy || !question.trim()}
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
