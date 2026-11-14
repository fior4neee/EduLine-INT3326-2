import { useEffect, useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { BarChart3, ChevronLeft, ChevronRight, Search, Settings2 } from "lucide-react";
import { getErrorMessage } from "../services/api";
import { createCourse, listAdminCourses, type Course, type Visibility } from "../services/courses";

const PAGE_SIZE = 20;
const VISIBILITY_FILTERS: Array<{ label: string; value: Visibility | "" }> = [
  { label: "Tất cả", value: "" },
  { label: "Bản nháp", value: "Draft" },
  { label: "Công khai", value: "Public" },
  { label: "Có mật khẩu", value: "Restricted" },
  { label: "Đã lưu trữ", value: "Archived" },
];
const VISIBILITY_STYLE: Record<Visibility, string> = {
  Draft: "bg-slate-100 text-slate-600",
  Public: "bg-emerald-50 text-emerald-700",
  Restricted: "bg-amber-50 text-amber-700",
  Archived: "bg-red-50 text-red-700",
};
const VISIBILITY_LABEL: Record<Visibility, string> = {
  Draft: "Bản nháp",
  Public: "Công khai",
  Restricted: "Có mật khẩu",
  Archived: "Đã lưu trữ",
};

export default function AdminCoursesPage() {
  const navigate = useNavigate();
  const [courses, setCourses] = useState<Course[]>([]);
  const [total, setTotal] = useState(0);
  const [visibility, setVisibility] = useState<Visibility | "">("");
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [showCreate, setShowCreate] = useState(false);
  const [title, setTitle] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    listAdminCourses({ page, pageSize: PAGE_SIZE, q: query || undefined, visibility: visibility || undefined })
      .then((result) => {
        if (cancelled) return;
        setCourses(result.data);
        setTotal(result.meta.total);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(getErrorMessage(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [page, query, visibility]);

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPage(1);
    setQuery(search.trim());
  };

  const submitCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCreating(true);
    setError("");
    try {
      const created = await createCourse({ title: title.trim(), difficultyLevel: "College" });
      navigate(`/instructor/courses/${created.id}`);
    } catch (err) {
      setError(getErrorMessage(err));
      setCreating(false);
    }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <main className="mx-auto min-h-screen max-w-[1200px] px-5 py-10 lg:px-10">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.16em] text-violet-600">KHU VỰC QUẢN TRỊ</p>
          <h1 className="mt-2 text-3xl font-extrabold text-slate-900">Quản lý khóa học</h1>
          <p className="mt-2 text-sm text-slate-500">Duyệt, theo dõi và mở trang chỉnh sửa mọi khóa học.</p>
        </div>
        <button type="button" onClick={() => setShowCreate((value) => !value)} className="rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-violet-700">
          {showCreate ? "Đóng" : "+ Tạo khóa học"}
        </button>
      </div>

      {showCreate && (
        <form onSubmit={submitCreate} className="mt-5 flex flex-wrap gap-3 rounded-2xl border border-violet-100 bg-violet-50/60 p-4">
          <input required minLength={3} maxLength={200} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Tên khóa học mới" className="h-11 min-w-64 flex-1 rounded-lg border border-slate-200 bg-white px-3 text-sm outline-none focus:border-violet-500" />
          <button type="submit" disabled={creating} className="rounded-lg bg-violet-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{creating ? "Đang tạo…" : "Tạo bản nháp"}</button>
        </form>
      )}

      {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}

      <div className="mt-7 flex flex-wrap items-center gap-2">
        {VISIBILITY_FILTERS.map((item) => (
          <button key={item.value || "all"} type="button" onClick={() => { setVisibility(item.value); setPage(1); }} className={`rounded-full px-4 py-2 text-sm font-semibold ${visibility === item.value ? "bg-violet-600 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}>
            {item.label}
          </button>
        ))}
        <form onSubmit={submitSearch} className="ml-auto flex items-center gap-2 rounded-full bg-slate-100 px-4 py-2">
          <Search size={16} className="text-slate-500" />
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm khóa học…" aria-label="Tìm khóa học" className="w-44 bg-transparent text-sm outline-none" />
        </form>
      </div>

      <div className="mt-5 overflow-x-auto rounded-2xl border border-slate-200 bg-white">
        <table className="w-full min-w-[850px] text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr><th className="px-4 py-3">Khóa học</th><th className="px-4 py-3">Giảng viên</th><th className="px-4 py-3">Trạng thái</th><th className="px-4 py-3 text-right">Học viên</th><th className="px-4 py-3 text-right">Thao tác</th></tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading && <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-400">Đang tải khóa học…</td></tr>}
            {!loading && courses.length === 0 && <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-500">Không tìm thấy khóa học.</td></tr>}
            {!loading && courses.map((course) => (
              <tr key={course.id}>
                <td className="px-4 py-3"><p className="font-semibold text-slate-900">{course.title}</p><p className="mt-0.5 text-xs text-slate-400">{course.id} · {course.category || course.difficultyLevel}</p></td>
                <td className="px-4 py-3 text-slate-600">{course.instructors.map((instructor) => `${instructor.lastName} ${instructor.firstName}`).join(", ") || "Chưa phân công"}</td>
                <td className="px-4 py-3"><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${VISIBILITY_STYLE[course.visibility]}`}>{VISIBILITY_LABEL[course.visibility]}</span></td>
                <td className="px-4 py-3 text-right text-slate-600">{course.stats.studentCount}</td>
                <td className="px-4 py-3"><div className="flex justify-end gap-2">
                  <Link to={`/instructor/courses/${course.id}`} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"><Settings2 size={14} /> Quản lý</Link>
                  <Link to={`/instructor/courses/${course.id}/analytics`} className="inline-flex items-center gap-1.5 rounded-lg bg-violet-50 px-3 py-2 text-xs font-semibold text-violet-700 hover:bg-violet-100"><BarChart3 size={14} /> Phân tích</Link>
                </div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-4 flex items-center justify-between text-sm text-slate-500">
        <span>{total} khóa học</span>
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Trang trước" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)} className="rounded-lg border border-slate-200 p-1.5 disabled:opacity-40"><ChevronLeft size={16} /></button>
          <span>Trang {page}/{totalPages}</span>
          <button type="button" aria-label="Trang sau" disabled={page >= totalPages || loading} onClick={() => setPage((value) => value + 1)} className="rounded-lg border border-slate-200 p-1.5 disabled:opacity-40"><ChevronRight size={16} /></button>
        </div>
      </div>
    </main>
  );
}