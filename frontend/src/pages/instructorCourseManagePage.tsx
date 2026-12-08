import { Fragment, useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { Archive, ArrowDown, ArrowUp, BarChart3, ClipboardList, Eye, FileQuestion, Globe, KeyRound, ListChecks, Lock, MessageSquareHeart, Pencil, Plus, RotateCcw, Trash2 } from "lucide-react";
import { formatDuration, VISIBILITY_BADGE, VISIBILITY_LABEL } from "../lib/course-format";
import { useAuth } from "../auth/auth-context";
import { getErrorMessage } from "../services/api";
import {
  archiveCourse,
  createLesson,
  createModule,
  deleteLesson,
  deleteModule,
  getCourse,
  listStudents,
  publishCourse,
  reorderLessons,
  reorderModules,
  setEnrollmentStatus,
  updateCourse,
  updateModule,
  type CourseDetail,
  type CourseStudent,
  type LessonInput,
} from "../services/courses";
import {
  createAssignment,
  deleteAssignment,
  formatDateTime,
  fromLocalInput,
  listCourseAssignments,
  publishAssignment,
  toLocalInput,
  updateAssignment,
  type Assignment,
  type AssignmentInput,
  type SubmissionType,
} from "../services/assignments";
import CourseStudentsTable from "../components/courseStudentsTable";
import FinalQuizEditor from "../components/finalQuizEditor";
import { useSectionOrder } from "../lib/useSectionOrder";
import LessonEditor from "../components/lessonEditor";
import { LessonQuizEditor, QuizAttemptsTable } from "../components/lessonQuizEditor";

// The list with item i moved one place up (-1) or down (+1).
function moved(ids: string[], i: number, step: -1 | 1): string[] {
  const next = [...ids];
  [next[i], next[i + step]] = [next[i + step], next[i]];
  return next;
}

// Sections of this page the instructor can move up and down (useSectionOrder).
type SectionId = "password" | "welcome" | "finalQuiz" | "content" | "students";
const DEFAULT_SECTION_ORDER: readonly SectionId[] = ["password", "welcome", "finalQuiz", "content", "students"];
const SECTION_LABEL: Record<SectionId, string> = {
  password: "Mật khẩu khóa học",
  welcome: "Lời chào mừng",
  finalQuiz: "Quiz tổng kết",
  content: "Nội dung",
  students: "Học viên",
};

const iconButton =
  "rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30 disabled:hover:bg-transparent";

const inputClass =
  "h-10 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-blue-500";

export default function InstructorCourseManagePage() {
  const { courseId = "" } = useParams();
  const { user } = useAuth();
  const isAdmin = user?.accountType === "Admin";
  const [course, setCourse] = useState<CourseDetail | null>(null);
  const [students, setStudents] = useState<CourseStudent[]>([]);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");
  const [moduleTitle, setModuleTitle] = useState("");
  const [assignments, setAssignments] = useState<Map<string, Assignment>>(new Map());
  const [welcome, setWelcome] = useState<string | null>(null);
  const [addingAssignmentTo, setAddingAssignmentTo] = useState<string | null>(null);
  const [editingAssignment, setEditingAssignment] = useState<string | null>(null);
  // At most one editor open at a time, so the page stays readable.
  const [renamingModule, setRenamingModule] = useState<string | null>(null);
  const [moduleDraft, setModuleDraft] = useState("");
  const [editingLesson, setEditingLesson] = useState<string | null>(null);
  const [quizEditor, setQuizEditor] = useState<{ moduleId?: string; lessonId?: string } | null>(null);
  const [resultsFor, setResultsFor] = useState<string | null>(null);
  const layout = useSectionOrder<SectionId>(`eduline.courseManage.sections.${user?.id ?? "anon"}`, DEFAULT_SECTION_ORDER);
  const closeEditors = () => {
    setRenamingModule(null);
    setEditingLesson(null);
    setQuizEditor(null);
    setResultsFor(null);
    setAddingAssignmentTo(null);
    setEditingAssignment(null);
  };
  const saved = async (message: string) => {
    closeEditors();
    setError("");
    setMessage(message);
    await load();
  };

  const load = useCallback(async () => {
    try {
      const [c, s] = await Promise.all([getCourse(courseId), listStudents(courseId)]);
      const list = await listCourseAssignments(c.id);
      setAssignments(new Map(list.map((a) => [a.lessonId, a])));
      setWelcome((w) => w ?? c.welcomeMessage ?? "");
      setCourse(c);
      setStudents(s.data);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  }, [courseId]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      setMessage(success);
      await load();
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (!course) {
    return (
      <main className="mx-auto max-w-5xl px-6 py-16 text-slate-500">
        {error ? <p className="rounded-xl bg-red-50 p-4 text-red-600">{error}</p> : "Đang tải…"}
      </main>
    );
  }

  const onAddModule = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    void run(async () => {
      await createModule(course.id, moduleTitle.trim());
      setModuleTitle("");
    }, "Đã thêm chương.");
  };

  const sectionNodes: Record<SectionId, ReactNode> = {
    password: (
          <section className="rounded-2xl border border-slate-200 p-5">
            <h2 className="flex items-center gap-2 font-bold text-slate-900"><KeyRound size={18} /> Mật khẩu khóa học</h2>
            <p className="mt-1 text-sm text-slate-500">
              Cần có trước khi “Xuất bản có mật khẩu”. Học viên nhập mật khẩu này một lần khi đăng ký.
            </p>
            <form
              className="mt-3 flex flex-wrap gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                void run(async () => {
                  await updateCourse(course.id, { coursePassword: password });
                  setPassword("");
                }, "Đã lưu mật khẩu khóa học.");
              }}
            >
              <input type="password" required minLength={4} maxLength={64} value={password}
                onChange={(e) => setPassword(e.target.value)} placeholder="4–64 ký tự" className={inputClass} />
              <button type="submit" disabled={busy}
                className="rounded-lg bg-slate-900 px-4 text-sm font-semibold text-white disabled:opacity-60">
                Lưu mật khẩu
              </button>
            </form>
          </section>
    ),
    welcome: (
          <section className="rounded-2xl border border-slate-200 p-5">
            <h2 className="flex items-center gap-2 font-bold text-slate-900"><MessageSquareHeart size={18} /> Lời chào mừng</h2>
            <p className="mt-1 text-sm text-slate-500">
              Gửi đến mỗi học viên dưới dạng thông báo khi họ đăng ký khóa học. Để trống nếu không cần.
            </p>
            <form
              className="mt-3"
              onSubmit={(e) => {
                e.preventDefault();
                void run(() => updateCourse(course.id, { welcomeMessage: (welcome ?? "").trim() || null }), "Đã lưu lời chào mừng.");
              }}
            >
              <textarea value={welcome ?? ""} onChange={(e) => setWelcome(e.target.value)} rows={3} maxLength={2000}
                placeholder="Ví dụ: Chào mừng các bạn! Hãy bắt đầu với Chương 1 và đặt câu hỏi bất cứ lúc nào."
                className="w-full rounded-lg border border-slate-200 p-3 text-sm outline-none focus:border-blue-500" />
              <button type="submit" disabled={busy}
                className="mt-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">
                Lưu lời chào mừng
              </button>
            </form>
          </section>
    ),
    finalQuiz: <FinalQuizEditor courseId={course.id} />,
    content: (
          <section>
            <h2 className="text-xl font-bold text-slate-900">Nội dung</h2>
            <p className="mt-1 text-sm text-slate-500">Dùng mũi tên để đổi thứ tự, bút chì để sửa hoặc tải video/PDF lên.</p>
            <div className="mt-4 space-y-4">
              {course.modules.map((m, mi) => (
                <div key={m.id} className="rounded-2xl border border-slate-200">
                  <div className="flex items-center gap-1 bg-slate-50 px-5 py-3">
                    {renamingModule === m.id ? (
                      <form className="flex flex-1 gap-2"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void run(async () => {
                            await updateModule(m.id, moduleDraft.trim());
                            setRenamingModule(null);
                          }, "Đã đổi tên chương.");
                        }}>
                        <input autoFocus required maxLength={200} value={moduleDraft} onChange={(e) => setModuleDraft(e.target.value)}
                          aria-label="Tên chương" className={`${inputClass} flex-1`} />
                        <button type="submit" disabled={busy} className="rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white">Lưu</button>
                        <button type="button" onClick={() => setRenamingModule(null)} className="px-2 text-xs font-semibold text-slate-500">Hủy</button>
                      </form>
                    ) : (
                      <h3 className="mr-auto font-semibold text-slate-900">{m.title}</h3>
                    )}
                    <button type="button" disabled={busy || mi === 0} aria-label={`Đưa ${m.title} lên`} className={iconButton}
                      onClick={() => run(() => reorderModules(course.id, moved(course.modules.map((x) => x.id), mi, -1)), "Đã đổi thứ tự chương.")}>
                      <ArrowUp size={16} />
                    </button>
                    <button type="button" disabled={busy || mi === course.modules.length - 1} aria-label={`Đưa ${m.title} xuống`} className={iconButton}
                      onClick={() => run(() => reorderModules(course.id, moved(course.modules.map((x) => x.id), mi, 1)), "Đã đổi thứ tự chương.")}>
                      <ArrowDown size={16} />
                    </button>
                    <button type="button" disabled={busy} aria-label={`Đổi tên ${m.title}`} className={iconButton}
                      onClick={() => {
                        closeEditors();
                        setModuleDraft(m.title);
                        setRenamingModule(m.id);
                      }}>
                      <Pencil size={15} />
                    </button>
                    <button type="button" disabled={busy} aria-label={`Xóa ${m.title}`}
                      onClick={() => {
                        if (!window.confirm(`Xóa “${m.title}” và mọi bài học trong chương?`)) return;
                        void run(() => deleteModule(m.id), "Đã xóa chương.");
                      }}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600">
                      <Trash2 size={16} />
                    </button>
                  </div>
                  <ul className="divide-y divide-slate-100">
                    {m.lessons.map((l, li) => {
                      const a = assignments.get(l.id);
                      const lessonIds = m.lessons.map((x) => x.id);
                      return (
                      <Fragment key={l.id}>
                      <li className="flex flex-wrap items-center gap-3 px-5 py-2.5 text-sm">
                        <span className="flex flex-col">
                          <button type="button" disabled={busy || li === 0} aria-label={`Đưa ${l.title} lên`} className={iconButton}
                            onClick={() => run(() => reorderLessons(m.id, moved(lessonIds, li, -1)), "Đã đổi thứ tự bài học.")}>
                            <ArrowUp size={13} />
                          </button>
                          <button type="button" disabled={busy || li === m.lessons.length - 1} aria-label={`Đưa ${l.title} xuống`} className={iconButton}
                            onClick={() => run(() => reorderLessons(m.id, moved(lessonIds, li, 1)), "Đã đổi thứ tự bài học.")}>
                            <ArrowDown size={13} />
                          </button>
                        </span>
                        <span className="w-16 text-xs font-semibold text-slate-400">{l.type === "Assignment" ? "Bài tập" : l.type === "Quiz" ? "Kiểm tra" : l.type}</span>
                        <Link to={`/courses/${course.slug}/lessons/${l.id}`} className="text-slate-800 hover:text-blue-600 hover:underline">{l.title}</Link>
                        {a && (
                          <>
                            <span className={`rounded-md px-2 py-0.5 text-xs font-semibold ${a.isPublished ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>
                              {a.isPublished ? "Đã đăng" : "Nháp"}
                            </span>
                            <span className="text-xs text-slate-500">Hạn {formatDateTime(a.dueAt)}</span>
                            {!a.isPublished && (
                              <button type="button" disabled={busy}
                                onClick={() => run(() => publishAssignment(a.id), "Đã đăng bài tập. Học viên sẽ nhận được thông báo.")}
                                className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-700">
                                Đăng
                              </button>
                            )}
                            <Link to={`/instructor/assignments/${a.id}`}
                              className="rounded-lg bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-700 hover:bg-violet-100">
                              Chấm bài
                            </Link>
                            <button type="button" disabled={busy}
                              onClick={() => {
                                setAddingAssignmentTo(null);
                                setEditingAssignment(editingAssignment === a.id ? null : a.id);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200">
                              <Pencil size={12} /> Sửa
                            </button>
                            <button type="button" disabled={busy}
                              onClick={() => {
                                if (!window.confirm(`Xóa bài tập “${a.title}”? Toàn bộ bài nộp, điểm và nhận xét của học viên cũng sẽ bị xóa.`)) return;
                                void run(async () => {
                                  await deleteAssignment(a.id);
                                  setEditingAssignment(null);
                                }, "Đã xóa bài tập.");
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-red-50 px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-100">
                              <Trash2 size={12} /> Xóa
                            </button>
                          </>
                        )}
                        {l.type === "Quiz" && (
                          <>
                            <button type="button" disabled={busy}
                              onClick={() => {
                                closeEditors();
                                setQuizEditor({ lessonId: l.id });
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-700 hover:bg-violet-100">
                              <FileQuestion size={12} /> Câu hỏi
                            </button>
                            <button type="button" disabled={busy}
                              onClick={() => {
                                closeEditors();
                                setResultsFor(l.id);
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-200">
                              <ListChecks size={12} /> Kết quả
                            </button>
                          </>
                        )}
                        {l.isPreview && (
                          <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-emerald-700">Học thử</span>
                        )}
                        <span className="ml-auto text-xs text-slate-400">
                          {l.estimatedDurationMinutes ? `${l.estimatedDurationMinutes} phút` : ""}
                        </span>
                        {/* Assignment rows use the "Xóa" button above, which also warns about submissions. */}
                        {!a && (
                          <button type="button" disabled={busy} aria-label={`Sửa ${l.title}`} className={iconButton}
                            onClick={() => {
                              closeEditors();
                              setEditingLesson(l.id);
                            }}>
                            <Pencil size={14} />
                          </button>
                        )}
                        {!a && (
                          <button type="button" disabled={busy} aria-label={`Xóa ${l.title}`}
                            onClick={() => {
                              if (!window.confirm(`Xóa bài “${l.title}”?${l.type === "Quiz" ? " Bài kiểm tra và kết quả của học viên cũng bị xóa." : ""}`)) return;
                              void run(() => deleteLesson(l.id), "Đã xóa bài học.");
                            }}
                            className="rounded-lg p-1 text-slate-400 hover:bg-red-50 hover:text-red-600">
                            <Trash2 size={14} />
                          </button>
                        )}
                      </li>
                      {editingLesson === l.id && (
                        <li>
                          <LessonEditor lessonId={l.id} modules={course.modules} onSaved={(msg) => void saved(msg)} onCancel={closeEditors} />
                        </li>
                      )}
                      {quizEditor?.lessonId === l.id && (
                        <li>
                          <LessonQuizEditor lessonId={l.id} onSaved={(msg) => void saved(msg)} onCancel={closeEditors} />
                        </li>
                      )}
                      {resultsFor === l.id && (
                        <li>
                          <QuizAttemptsTable lessonId={l.id} onClose={closeEditors} />
                        </li>
                      )}
                      {a && editingAssignment === a.id && (
                        <li>
                          <AssignmentForm
                            initial={a}
                            busy={busy}
                            onCancel={() => setEditingAssignment(null)}
                            onSave={(input) =>
                              run(async () => {
                                await updateAssignment(a.id, input);
                                setEditingAssignment(null);
                              }, "Đã lưu thay đổi bài tập.")
                            }
                          />
                        </li>
                      )}
                      </Fragment>
                      );
                    })}
                  </ul>
                  <AddLessonForm busy={busy} onAdd={(input) => run(() => createLesson(m.id, input), "Đã thêm bài học.")} />
                  {quizEditor?.moduleId === m.id ? (
                    <LessonQuizEditor moduleId={m.id} onSaved={(msg) => void saved(msg)} onCancel={closeEditors} />
                  ) : (
                    <button type="button"
                      onClick={() => {
                        closeEditors();
                        setQuizEditor({ moduleId: m.id });
                      }}
                      className="flex w-full items-center gap-1.5 border-t border-slate-100 px-5 py-3 text-xs font-semibold text-blue-700 hover:bg-blue-50">
                      <FileQuestion size={14} /> Thêm bài kiểm tra
                    </button>
                  )}
                  {addingAssignmentTo === m.id ? (
                    <AssignmentForm
                      busy={busy}
                      onCancel={() => setAddingAssignmentTo(null)}
                      onSave={(input) =>
                        run(async () => {
                          await createAssignment(m.id, input);
                          setAddingAssignmentTo(null);
                        }, "Đã tạo bài tập (bản nháp). Bấm “Đăng” để giao cho học viên.")
                      }
                    />
                  ) : (
                    <button type="button"
                      onClick={() => {
                        closeEditors();
                        setAddingAssignmentTo(m.id);
                      }}
                      className="flex w-full items-center gap-1.5 border-t border-slate-100 px-5 py-3 text-xs font-semibold text-violet-700 hover:bg-violet-50">
                      <ClipboardList size={14} /> Thêm bài tập
                    </button>
                  )}
                </div>
              ))}
            </div>
            <form onSubmit={onAddModule} className="mt-4 flex flex-wrap gap-2">
              <input required maxLength={200} value={moduleTitle} onChange={(e) => setModuleTitle(e.target.value)}
                placeholder="Tên chương mới, ví dụ: Chương 1: Giới thiệu" className={`${inputClass} min-w-[280px] flex-1`} />
              <button type="submit" disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-60">
                <Plus size={16} /> Thêm chương
              </button>
            </form>
          </section>
    ),
    students: (
      <CourseStudentsTable
        students={students}
        busy={busy}
        onSetStatus={(enrollmentId, status) =>
          run(
            () => setEnrollmentStatus(enrollmentId, status),
            status === "Active" ? "Đã gỡ đình chỉ." : "Đã đình chỉ học viên.",
          )
        }
      />
    ),
  };

  return (
    <main className="mx-auto max-w-[1100px] px-6 py-10 lg:px-10">
      <Link to={isAdmin ? "/admin/courses" : "/instructor/courses"} className="text-sm font-semibold text-blue-600 hover:underline">
        ← Khóa học tôi dạy
      </Link>

      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div>
          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${VISIBILITY_BADGE[course.visibility]}`}>
            {VISIBILITY_LABEL[course.visibility]}
          </span>
          <h1 className="mt-3 text-3xl font-extrabold text-slate-900">{course.title}</h1>
          <p className="mt-1 text-sm text-slate-500">
            {course.id} · {course.stats.lessonCount} bài học · {formatDuration(course.stats.totalDurationMinutes)} ·{" "}
            {course.stats.studentCount} học viên
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to={`/courses/${course.slug}`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            <Eye size={16} /> Xem trang khóa học
          </Link>
          <Link to={`/instructor/courses/${course.id}/analytics`}
            className="inline-flex items-center gap-1.5 rounded-xl bg-violet-50 px-3 py-2 text-sm font-semibold text-violet-700 hover:bg-violet-100">
            <BarChart3 size={16} /> Phân tích
          </Link>
          {course.visibility !== "Public" && (
            <button type="button" disabled={busy}
              onClick={() => run(() => publishCourse(course.id, "Public"), "Đã xuất bản công khai.")}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-60">
              <Globe size={16} /> Xuất bản công khai
            </button>
          )}
          {course.visibility !== "Restricted" && (
            <button type="button" disabled={busy}
              onClick={() => run(() => publishCourse(course.id, "Restricted"), "Đã xuất bản (cần mật khẩu).")}
              className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2 text-sm font-semibold text-white hover:bg-amber-600 disabled:opacity-60">
              <Lock size={16} /> Xuất bản có mật khẩu
            </button>
          )}
          {course.visibility !== "Archived" && (
            <button type="button" disabled={busy}
              onClick={() => run(() => archiveCourse(course.id), "Đã lưu trữ khóa học.")}
              className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 px-3 py-2 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60">
              <Archive size={16} /> Lưu trữ
            </button>
          )}
        </div>
      </div>

      {message && <p className="mt-5 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
      {error && <p className="mt-5 whitespace-pre-line rounded-xl bg-red-50 p-3 text-sm text-red-600">{error}</p>}

      <div className="mt-8 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
        <p>Dùng nút ↑ ↓ phía trên mỗi mục để sắp xếp trang theo ý bạn. Thứ tự được lưu trên trình duyệt này.</p>
        {!layout.isDefault && (
          <button type="button" onClick={layout.reset}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold text-blue-600 hover:bg-blue-50">
            <RotateCcw size={12} /> Thứ tự mặc định
          </button>
        )}
      </div>
      <div className="mt-2 space-y-6">
        {layout.order.map((id, i) => (
          <div key={id} className="[&>section]:mt-0">
            <div className="mb-1.5 flex items-center justify-end gap-1 text-xs text-slate-400">
              <span className="mr-1">{SECTION_LABEL[id]}</span>
              <button type="button" disabled={i === 0} onClick={() => layout.move(id, -1)}
                aria-label={`Đưa mục ${SECTION_LABEL[id]} lên`} title="Đưa lên" className={iconButton}>
                <ArrowUp size={14} />
              </button>
              <button type="button" disabled={i === layout.order.length - 1} onClick={() => layout.move(id, 1)}
                aria-label={`Đưa mục ${SECTION_LABEL[id]} xuống`} title="Đưa xuống" className={iconButton}>
                <ArrowDown size={14} />
              </button>
            </div>
            {sectionNodes[id]}
          </div>
        ))}
      </div>
    </main>
  );
}

function AddLessonForm({ busy, onAdd }: { busy: boolean; onAdd: (input: LessonInput) => Promise<void> }) {
  const [title, setTitle] = useState("");
  const [type, setType] = useState<LessonInput["type"]>("Text");
  const [minutes, setMinutes] = useState("10");
  const [isPreview, setIsPreview] = useState(false);

  return (
    <form
      className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-5 py-3"
      onSubmit={async (e) => {
        e.preventDefault();
        await onAdd({
          title: title.trim(),
          type,
          estimatedDurationMinutes: Number(minutes) || undefined,
          isPreview,
        });
        setTitle("");
        setIsPreview(false);
      }}
    >
      <input required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)}
        placeholder="Tên bài học mới" aria-label="Tên bài học mới" className={`${inputClass} min-w-[200px] flex-1`} />
      <select value={type} onChange={(e) => setType(e.target.value as LessonInput["type"])} aria-label="Loại bài học" className={inputClass}>
        <option value="Text">Văn bản</option>
        <option value="Video">Video</option>
        <option value="Document">Tài liệu</option>
      </select>
      <input type="number" min={1} max={1000} value={minutes} onChange={(e) => setMinutes(e.target.value)}
        aria-label="Số phút" className={`${inputClass} w-20`} />
      <span className="text-xs text-slate-500">phút</span>
      <label className="flex items-center gap-1.5 text-xs text-slate-600">
        <input type="checkbox" checked={isPreview} onChange={(e) => setIsPreview(e.target.checked)} /> Học thử
      </label>
      <button type="submit" disabled={busy}
        className="inline-flex items-center gap-1 rounded-lg border border-blue-200 px-3 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:opacity-60">
        <Plus size={14} /> Thêm bài
      </button>
    </form>
  );
}

// Create or edit an assignment: title, instructions, due date, points, accepted
// submission types and file extensions, "available from", and whether late work
// is accepted. With `initial`, the fields start from that assignment (edit mode).
function AssignmentForm({
  initial,
  busy,
  onSave,
  onCancel,
}: {
  initial?: Assignment;
  busy: boolean;
  onSave: (input: AssignmentInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(initial?.title ?? "");
  const [instructions, setInstructions] = useState(initial?.instructions ?? "");
  const [dueAt, setDueAt] = useState(toLocalInput(initial?.dueAt ?? null));
  const [unlockAt, setUnlockAt] = useState(toLocalInput(initial?.unlockAt ?? null));
  const [maxPoints, setMaxPoints] = useState(String(initial?.maxPoints ?? 100));
  const [types, setTypes] = useState<SubmissionType[]>(initial?.submissionTypes ?? ["TextEntry", "FileUpload"]);
  const [extensions, setExtensions] = useState(initial?.allowedExtensions.join(", ") ?? "");
  const [allowLate, setAllowLate] = useState(initial?.allowLateSubmissions ?? true);

  const toggleType = (t: SubmissionType) =>
    setTypes((cur) => (cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]));
  const field = "rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500";

  return (
    <form
      className="space-y-3 border-t border-slate-100 bg-violet-50/40 px-5 py-4"
      onSubmit={async (e) => {
        e.preventDefault();
        await onSave({
          title: title.trim(),
          instructions,
          maxPoints: Number(maxPoints),
          submissionTypes: types,
          allowedExtensions: extensions.split(",").map((x) => x.trim()).filter(Boolean),
          dueAt: fromLocalInput(dueAt),
          unlockAt: fromLocalInput(unlockAt),
          allowLateSubmissions: allowLate,
        });
      }}
    >
      <p className="text-sm font-bold text-violet-900">{initial ? "Sửa bài tập" : "Bài tập mới"}</p>
      <input required maxLength={200} value={title} onChange={(e) => setTitle(e.target.value)}
        placeholder="Tên bài tập" aria-label="Tên bài tập" className={`${field} w-full`} />
      <textarea required maxLength={20000} rows={4} value={instructions} onChange={(e) => setInstructions(e.target.value)}
        placeholder="Mô tả / yêu cầu bài tập" aria-label="Mô tả bài tập" className={`${field} w-full`} />
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-xs font-semibold text-slate-600">
          Hạn nộp
          <input type="datetime-local" value={dueAt} onChange={(e) => setDueAt(e.target.value)} className={`${field} mt-1 w-full`} />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Mở từ (tùy chọn)
          <input type="datetime-local" value={unlockAt} onChange={(e) => setUnlockAt(e.target.value)} className={`${field} mt-1 w-full`} />
        </label>
        <label className="text-xs font-semibold text-slate-600">
          Điểm tối đa
          <input type="number" min={0} max={10000} required value={maxPoints} onChange={(e) => setMaxPoints(e.target.value)}
            className={`${field} mt-1 w-full`} />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-4 text-sm text-slate-700">
        <span className="text-xs font-semibold text-slate-600">Hình thức nộp:</span>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={types.includes("TextEntry")} onChange={() => toggleType("TextEntry")} /> Văn bản
        </label>
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={types.includes("FileUpload")} onChange={() => toggleType("FileUpload")} /> Tải tệp
        </label>
        {types.includes("FileUpload") && (
          <input value={extensions} onChange={(e) => setExtensions(e.target.value)} placeholder=".pdf, .docx (trống = mọi loại)"
            aria-label="Loại tệp cho phép" className={`${field} min-w-[200px] flex-1`} />
        )}
      </div>
      <label className="flex items-center gap-1.5 text-sm text-slate-700">
        <input type="checkbox" checked={allowLate} onChange={(e) => setAllowLate(e.target.checked)} />
        Nhận bài nộp muộn (đánh dấu “muộn”)
      </label>
      <div className="flex gap-2">
        <button type="submit" disabled={busy || types.length === 0}
          className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white hover:bg-violet-700 disabled:opacity-60">
          {initial ? "Lưu thay đổi" : "Tạo bài tập"}
        </button>
        <button type="button" onClick={onCancel} className="rounded-lg px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">
          Hủy
        </button>
      </div>
      {types.length === 0 && <p className="text-xs text-red-600">Chọn ít nhất một hình thức nộp.</p>}
    </form>
  );
}
