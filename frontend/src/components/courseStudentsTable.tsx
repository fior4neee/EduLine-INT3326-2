import { useMemo, useState } from "react";
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from "lucide-react";
import { ENROLLMENT_BADGE, ENROLLMENT_LABEL, formatDate } from "../lib/course-format";
import type { CourseStudent } from "../services/courses";

type Status = CourseStudent["enrollment"]["status"];
type SortKey = "name" | "status" | "times" | "enrolledAt" | "action";
type Sort = { key: SortKey; dir: "asc" | "desc" } | null;

// Status order when sorting by "Trạng thái" (A→Z): still learning first.
const STATUS_ORDER: Status[] = ["Active", "Suspended", "Completed", "Dropped"];

// What the "Thao tác" column offers for a status (same rule as the buttons).
const actionOf = (status: Status): "suspend" | "unsuspend" | null =>
  status === "Suspended" ? "unsuspend" : status !== "Completed" ? "suspend" : null;
const ACTION_RANK = { suspend: 0, unsuspend: 1, none: 2 } as const;

// Lower case, no Vietnamese accents: "Đặng" and "dang" match.
const fold = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase();

// Vietnamese names sort by given name (tên), then family and middle name (họ).
const byName = (a: CourseStudent, b: CourseStudent) =>
  a.student.firstName.localeCompare(b.student.firstName, "vi", { sensitivity: "base" }) ||
  a.student.lastName.localeCompare(b.student.lastName, "vi", { sensitivity: "base" }) ||
  a.student.username.localeCompare(b.student.username);

function compare(key: SortKey, a: CourseStudent, b: CourseStudent): number {
  switch (key) {
    case "name":
      return byName(a, b);
    case "status":
      return STATUS_ORDER.indexOf(a.enrollment.status) - STATUS_ORDER.indexOf(b.enrollment.status);
    case "times":
      return a.enrollment.timesEnrolled - b.enrollment.timesEnrolled;
    case "enrolledAt":
      return new Date(a.enrollment.enrolledAt).getTime() - new Date(b.enrollment.enrolledAt).getTime();
    case "action":
      return ACTION_RANK[actionOf(a.enrollment.status) ?? "none"] - ACTION_RANK[actionOf(b.enrollment.status) ?? "none"];
  }
}

// Students of a course for its instructor: sort by any column (click the header,
// again to reverse), filter by status and search by name, username or email.
// Everything happens in the browser on the list already loaded.
export default function CourseStudentsTable({
  students,
  busy,
  onSetStatus,
}: {
  students: CourseStudent[];
  busy: boolean;
  onSetStatus: (enrollmentId: string, status: "Active" | "Suspended") => void;
}) {
  const [sort, setSort] = useState<Sort>(null);
  const [status, setStatus] = useState<Status | "all">("all");
  const [query, setQuery] = useState("");

  const counts = useMemo(() => {
    const c = new Map<Status, number>();
    for (const s of students) c.set(s.enrollment.status, (c.get(s.enrollment.status) ?? 0) + 1);
    return c;
  }, [students]);

  const rows = useMemo(() => {
    const q = fold(query.trim());
    const shown = students.filter(
      (s) =>
        (status === "all" || s.enrollment.status === status) &&
        (!q ||
          fold(`${s.student.lastName} ${s.student.firstName} ${s.student.username} ${s.student.email}`).includes(q)),
    );
    if (!sort) return shown;
    const sign = sort.dir === "asc" ? 1 : -1;
    // Ties keep a stable, readable order: by name.
    return [...shown].sort((a, b) => sign * compare(sort.key, a, b) || byName(a, b));
  }, [students, status, query, sort]);

  const toggle = (key: SortKey) =>
    setSort((s) => (s?.key !== key ? { key, dir: "asc" } : s.dir === "asc" ? { key, dir: "desc" } : null));

  const header = (key: SortKey, label: string, hint: string, align = "") => {
    const active = sort?.key === key;
    const Icon = !active ? ArrowUpDown : sort.dir === "asc" ? ArrowUp : ArrowDown;
    return (
      <th className={`px-4 py-3 ${align}`} aria-sort={!active ? "none" : sort.dir === "asc" ? "ascending" : "descending"}>
        <button type="button" onClick={() => toggle(key)} title={hint}
          className={`inline-flex items-center gap-1 uppercase hover:text-slate-900 ${active ? "text-slate-900" : ""}`}>
          {label} <Icon size={13} className={active ? "" : "opacity-40"} />
        </button>
      </th>
    );
  };

  const chip = (value: Status | "all", label: string, count: number) => (
    <button key={value} type="button" onClick={() => setStatus(value)} disabled={value !== "all" && count === 0}
      aria-pressed={status === value}
      className={`rounded-full px-3 py-1 text-xs font-semibold disabled:opacity-40 ${
        status === value ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"
      }`}>
      {label} ({count})
    </button>
  );

  return (
    <section>
      <h2 className="text-xl font-bold text-slate-900">Học viên ({students.length})</h2>
      <p className="mt-1 text-sm text-slate-500">
        Chỉ đình chỉ được học viên đã đăng ký từ 2 lần trở lên và chưa hoàn thành khóa học. Bấm tiêu đề cột để sắp
        xếp, bấm lần nữa để đảo chiều.
      </p>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {chip("all", "Tất cả", students.length)}
        {STATUS_ORDER.map((s) => chip(s, ENROLLMENT_LABEL[s], counts.get(s) ?? 0))}
        <label className="relative ml-auto">
          <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} maxLength={100}
            placeholder="Tìm theo tên, username, email" aria-label="Tìm học viên"
            className="h-9 w-64 rounded-lg border border-slate-200 bg-white pl-8 pr-3 text-sm outline-none focus:border-blue-500" />
        </label>
      </div>
      {rows.length !== students.length && (
        <p className="mt-2 text-xs text-slate-500">
          Đang hiển thị {rows.length} / {students.length} học viên.
        </p>
      )}

      <div className="mt-3 overflow-x-auto rounded-2xl border border-slate-200">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="bg-slate-50 text-xs font-semibold text-slate-500">
            <tr>
              {header("name", "Học viên", "Sắp xếp theo tên (A–Z, rồi Z–A)")}
              {header("status", "Trạng thái", "Đang học → Bị đình chỉ → Đã hoàn thành → Đã hủy")}
              {header("times", "Số lần đăng ký", "Sắp xếp theo số lần đăng ký")}
              {header("enrolledAt", "Ngày đăng ký", "Cũ nhất trước, bấm lần nữa để mới nhất trước")}
              {header("action", "Thao tác", "Nhóm theo việc có thể làm: đình chỉ, gỡ đình chỉ, không có", "text-right")}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                  {students.length === 0 ? "Chưa có học viên." : "Không có học viên nào khớp bộ lọc."}
                </td>
              </tr>
            )}
            {rows.map(({ enrollment, student }) => {
              const action = actionOf(enrollment.status);
              return (
                <tr key={enrollment.id}>
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{student.lastName} {student.firstName}</div>
                    <div className="text-xs text-slate-500">@{student.username} · {student.email}</div>
                  </td>
                  <td className="px-4 py-3">
                    <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${ENROLLMENT_BADGE[enrollment.status]}`}>
                      {ENROLLMENT_LABEL[enrollment.status]}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-700">{enrollment.timesEnrolled}</td>
                  <td className="px-4 py-3 text-slate-500">{formatDate(enrollment.enrolledAt)}</td>
                  <td className="px-4 py-3 text-right">
                    {action === "unsuspend" ? (
                      <button type="button" disabled={busy} onClick={() => onSetStatus(enrollment.id, "Active")}
                        className="rounded-lg bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100">
                        Gỡ đình chỉ
                      </button>
                    ) : action === "suspend" ? (
                      <button type="button" disabled={busy} onClick={() => onSetStatus(enrollment.id, "Suspended")}
                        className="rounded-lg bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100">
                        Đình chỉ
                      </button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
