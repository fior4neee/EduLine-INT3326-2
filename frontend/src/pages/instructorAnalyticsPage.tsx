import { useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { Activity, ArrowLeft, BookOpen, CheckCircle2, ClipboardList, RefreshCw, Users } from "lucide-react";
import { getErrorMessage } from "../services/api";
import { getCourseAnalytics, getCourseAnalyticsStudents, type AnalyticsStudent, type CourseAnalytics } from "../services/analytics";
import { getCourse, type CourseDetail, type EnrollmentStatus } from "../services/courses";

const PAGE_SIZE = 10;
const STATUS_OPTIONS: Array<{ value: EnrollmentStatus; label: string }> = [
  { value: "Active", label: "Đang học" },
  { value: "Completed", label: "Đã hoàn thành" },
  { value: "Suspended", label: "Tạm ngưng" },
  { value: "Dropped", label: "Đã rời khóa" },
];
const STATUS_LABEL: Record<EnrollmentStatus, string> = {
  Active: "Đang học",
  Completed: "Hoàn thành",
  Suspended: "Tạm ngưng",
  Dropped: "Đã rời khóa",
};
const STATUS_STYLE: Record<EnrollmentStatus, string> = {
  Active: "bg-blue-50 text-blue-700",
  Completed: "bg-emerald-50 text-emerald-700",
  Suspended: "bg-amber-50 text-amber-700",
  Dropped: "bg-slate-100 text-slate-600",
};
const STATUS_COLOR: Record<EnrollmentStatus, string> = {
  Active: "bg-blue-600",
  Completed: "bg-emerald-500",
  Suspended: "bg-amber-500",
  Dropped: "bg-slate-400",
};
const percent = (value: number | null) => value === null ? "—" : `${value}%`;

export default function InstructorAnalyticsPage() {
  const { courseId = "" } = useParams();
  const [course, setCourse] = useState<CourseDetail | null>(null);
  const [overview, setOverview] = useState<CourseAnalytics | null>(null);
  const [students, setStudents] = useState<AnalyticsStudent[]>([]);
  const [totalStudents, setTotalStudents] = useState(0);
  const [status, setStatus] = useState<EnrollmentStatus | "">("");
  const [page, setPage] = useState(1);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [loadingStudents, setLoadingStudents] = useState(true);
  const [error, setError] = useState("");
  const [studentsError, setStudentsError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setLoadingOverview(true);
    setError("");
    Promise.all([getCourse(courseId), getCourseAnalytics(courseId)])
      .then(([courseData, analytics]) => {
        if (cancelled) return;
        setCourse(courseData);
        setOverview(analytics);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(getErrorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingOverview(false);
      });
    return () => { cancelled = true; };
  }, [courseId]);

  useEffect(() => {
    let cancelled = false;
    setLoadingStudents(true);
    setStudentsError("");
    getCourseAnalyticsStudents(courseId, { page, pageSize: PAGE_SIZE, status: status || undefined })
      .then((result) => {
        if (cancelled) return;
        setStudents(result.data);
        setTotalStudents(result.meta.total);
      })
      .catch((err: unknown) => {
        if (!cancelled) setStudentsError(getErrorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoadingStudents(false);
      });
    return () => { cancelled = true; };
  }, [courseId, page, status]);

  const totalEnrollments = overview
    ? Object.values(overview.enrollmentsByStatus).reduce((sum, count) => sum + count, 0)
    : 0;
  const totalPages = Math.max(1, Math.ceil(totalStudents / PAGE_SIZE));

  return (
    <main className="min-h-screen bg-[#f7f9fc]">
      <div className="mx-auto max-w-[1360px] px-5 py-8 sm:px-8 lg:px-10 lg:py-10">
        <Link to={`/instructor/courses/${courseId}`} className="inline-flex items-center gap-2 text-sm font-semibold text-blue-700 hover:text-blue-900">
          <ArrowLeft size={16} /> Quay lại quản lý khóa học
        </Link>
        <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-blue-600">PHÂN TÍCH KHÓA HỌC</p>
            <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900">{course?.title ?? "Dashboard giảng viên"}</h1>
            <p className="mt-2 text-sm text-slate-500">Theo dõi ghi danh, tiến độ học và kết quả bài tập.</p>
          </div>
          {course && <span className="rounded-full bg-white px-3 py-1.5 text-xs font-semibold text-slate-500 shadow-sm">{course.id}</span>}
        </div>

        {error && (
          <div role="alert" className="mt-7 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-100 bg-red-50 p-4 text-sm text-red-700">
            <span>{error}</span>
            <button type="button" onClick={() => window.location.reload()} className="inline-flex items-center gap-2 font-semibold hover:underline">
              <RefreshCw size={15} /> Tải lại
            </button>
          </div>
        )}

        {loadingOverview ? (
          <div className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{[1, 2, 3, 4].map((item) => <div key={item} className="h-32 animate-pulse rounded-2xl bg-white" />)}</div>
        ) : overview && (
          <>
            <section aria-label="Tổng quan" className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
              <MetricCard icon={<Users size={19} />} label="Đang học" value={overview.enrollmentsByStatus.Active} detail={`${totalEnrollments} lượt ghi danh`} tone="blue" />
              <MetricCard icon={<CheckCircle2 size={19} />} label="Tỷ lệ hoàn thành" value={percent(overview.completionRatePercentage)} detail={`${overview.enrollmentsByStatus.Completed} học viên hoàn tất`} tone="green" />
              <MetricCard icon={<BookOpen size={19} />} label="Tiến độ trung bình" value={percent(overview.averageProgressPercentage)} detail="Trên học viên đang học và đã hoàn thành" tone="violet" />
              <MetricCard icon={<Activity size={19} />} label="Hoạt động 7 ngày" value={overview.activeStudentsLast7Days} detail="Học viên có hoạt động gần đây" tone="orange" />
            </section>

            <section className="mt-7 grid gap-5 lg:grid-cols-2">
              <article className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
                <h2 className="text-lg font-bold text-slate-900">Trạng thái ghi danh</h2>
                <p className="mt-1 text-sm text-slate-500">Phân bố trên {totalEnrollments} lượt ghi danh.</p>
                <div className="mt-5 space-y-4">
                  {STATUS_OPTIONS.map(({ value, label }) => {
                    const count = overview.enrollmentsByStatus[value];
                    const width = totalEnrollments ? Math.round((count / totalEnrollments) * 100) : 0;
                    return (
                      <div key={value}>
                        <div className="mb-1.5 flex justify-between text-sm"><span className="text-slate-600">{label}</span><span className="font-semibold text-slate-800">{count} <span className="font-normal text-slate-400">({width}%)</span></span></div>
                        <div className="h-2.5 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${STATUS_COLOR[value]}`} style={{ width: `${width}%` }} /></div>
                      </div>
                    );
                  })}
                  {totalEnrollments === 0 && <p className="text-sm text-slate-500">Chưa có lượt ghi danh.</p>}
                </div>
              </article>

              <article className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
                <div className="flex items-center gap-2"><ClipboardList size={18} className="text-violet-600" /><h2 className="text-lg font-bold text-slate-900">Kết quả đánh giá</h2></div>
                <p className="mt-1 text-sm text-slate-500">Tổng hợp lượt làm quiz và bài nộp.</p>
                <div className="mt-5 space-y-5">
                  <div>
                    <h3 className="mb-2 text-sm font-semibold text-slate-700">Quiz</h3>
                    {overview.quizzes.length ? overview.quizzes.map((quiz) => (
                      <div key={quiz.quizId} className="mb-2 rounded-xl bg-slate-50 p-3">
                        <div className="flex flex-wrap justify-between gap-2"><span className="font-medium text-slate-800">{quiz.title}</span><span className="text-xs text-slate-500">{quiz.attempts} lượt làm</span></div>
                        <div className="mt-2 flex gap-4 text-xs text-slate-500"><span>Điểm TB: <b className="text-slate-700">{percent(quiz.averageScorePercentage)}</b></span><span>Tỷ lệ đạt: <b className="text-slate-700">{percent(quiz.passRatePercentage)}</b></span></div>
                      </div>
                    )) : <p className="text-sm text-slate-400">Chưa có dữ liệu quiz.</p>}
                  </div>
                  <div>
                    <h3 className="mb-2 text-sm font-semibold text-slate-700">Bài tập</h3>
                    {overview.assignments.length ? (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="text-xs text-slate-400"><tr><th className="pb-2 font-medium">Bài tập</th><th className="pb-2 text-right font-medium">Đã nộp</th><th className="pb-2 text-right font-medium">Đã chấm</th><th className="pb-2 text-right font-medium">Muộn</th></tr></thead>
                          <tbody className="divide-y divide-slate-100">{overview.assignments.map((assignment) => <tr key={assignment.assignmentId}><td className="max-w-48 truncate py-2 pr-3 font-medium text-slate-700">{assignment.title}</td><td className="py-2 text-right">{assignment.submitted}</td><td className="py-2 text-right">{assignment.graded}</td><td className="py-2 text-right">{assignment.late}</td></tr>)}</tbody>
                        </table>
                      </div>
                    ) : <p className="text-sm text-slate-400">Chưa có bài tập.</p>}
                  </div>
                </div>
              </article>
            </section>

            <section className="mt-7 rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div><h2 className="text-lg font-bold text-slate-900">Học viên</h2><p className="mt-1 text-sm text-slate-500">Tiến độ, hoạt động và kết quả theo từng học viên.</p></div>
                <label className="flex items-center gap-2 text-sm text-slate-600">Trạng thái
                  <select value={status} onChange={(event) => { setStatus(event.target.value as EnrollmentStatus | ""); setPage(1); }} className="rounded-lg border border-slate-200 bg-white px-3 py-2">
                    <option value="">Tất cả</option>
                    {STATUS_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                  </select>
                </label>
              </div>
              {studentsError && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">{studentsError}</p>}
              <div className="mt-5 overflow-x-auto">
                <table className="w-full min-w-[760px] text-left text-sm">
                  <thead className="border-b border-slate-100 text-xs uppercase tracking-wide text-slate-400"><tr><th className="pb-3 font-semibold">Học viên</th><th className="pb-3 font-semibold">Trạng thái</th><th className="pb-3 font-semibold">Tiến độ</th><th className="pb-3 font-semibold">Điểm quiz TB</th><th className="pb-3 font-semibold">Bài nộp</th><th className="pb-3 font-semibold">Hoạt động gần nhất</th></tr></thead>
                  <tbody className="divide-y divide-slate-100">
                    {loadingStudents ? <tr><td colSpan={6} className="py-8 text-center text-slate-400">Đang tải danh sách học viên…</td></tr> : students.map((row) => (
                      <tr key={row.student.id}>
                        <td className="py-3 pr-3"><p className="font-semibold text-slate-800">{row.student.firstName} {row.student.lastName}</p><p className="text-xs text-slate-400">@{row.student.username}</p></td>
                        <td className="py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${STATUS_STYLE[row.status]}`}>{STATUS_LABEL[row.status]}</span></td>
                        <td className="py-3"><div className="flex min-w-28 items-center gap-2"><div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-blue-600" style={{ width: `${Math.max(0, Math.min(100, row.progressPercentage))}%` }} /></div><span className="w-9 text-right text-xs font-semibold text-slate-600">{row.progressPercentage}%</span></div></td>
                        <td className="py-3 text-slate-600">{percent(row.quizAvgScorePercentage)}</td><td className="py-3 text-slate-600">{row.submissionsCount}</td><td className="py-3 text-slate-500">{row.lastActivityAt ? new Date(row.lastActivityAt).toLocaleString("vi-VN") : "Chưa có"}</td>
                      </tr>
                    ))}
                    {!loadingStudents && !studentsError && students.length === 0 && <tr><td colSpan={6} className="py-10 text-center text-slate-500">Không có học viên phù hợp với bộ lọc.</td></tr>}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4 text-sm text-slate-500">
                <span>{totalStudents} học viên</span>
                <div className="flex items-center gap-3"><button type="button" disabled={page <= 1 || loadingStudents} onClick={() => setPage((value) => value - 1)} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Trước</button><span>Trang {page}/{totalPages}</span><button type="button" disabled={page >= totalPages || loadingStudents} onClick={() => setPage((value) => value + 1)} className="rounded-lg border border-slate-200 px-3 py-1.5 disabled:opacity-40">Sau</button></div>
              </div>
            </section>
          </>
        )}
      </div>
    </main>
  );
}

function MetricCard({ icon, label, value, detail, tone }: { icon: ReactNode; label: string; value: string | number; detail: string; tone: string }) {
  const colors: Record<string, string> = { blue: "bg-blue-50 text-blue-600", green: "bg-emerald-50 text-emerald-600", violet: "bg-violet-50 text-violet-600", orange: "bg-orange-50 text-orange-600" };
  return (
    <article className="rounded-2xl border border-slate-100 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between"><span className="text-sm font-semibold text-slate-500">{label}</span><span className={`flex h-9 w-9 items-center justify-center rounded-xl ${colors[tone]}`}>{icon}</span></div>
      <p className="mt-4 text-3xl font-extrabold tracking-tight text-slate-900">{value}</p>
      <p className="mt-1 text-xs text-slate-400">{detail}</p>
    </article>
  );
}