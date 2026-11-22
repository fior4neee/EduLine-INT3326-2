import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  COURSE_PLACEHOLDER_IMAGE,
  VISIBILITY_BADGE,
  VISIBILITY_LABEL,
} from "../lib/course-format";
import { getErrorMessage } from "../services/api";
import { listTeachingCourses, type Course } from "../services/courses";

export default function InstructorCoursesPage() {
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    listTeachingCourses()
      .then((result) => setCourses(result.data))
      .catch((err) => setError(getErrorMessage(err)));
  }, []);

  return (
    <main className="mx-auto max-w-[1100px] px-6 py-10 lg:px-10">
      <div>
        <h1 className="text-3xl font-extrabold text-slate-900">Khóa học tôi dạy</h1>
        <p className="mt-2 text-slate-500">Các khóa học được phân công cho bạn. Liên hệ quản trị viên nếu cần tạo khóa học mới.</p>
      </div>

      {error && <p role="alert" className="mt-6 whitespace-pre-line rounded-xl bg-red-50 p-4 text-sm text-red-600">{error}</p>}
      {!courses && !error && <p className="mt-8 text-slate-400">Đang tải…</p>}
      {courses?.length === 0 && <p className="mt-8 text-slate-500">Bạn chưa được phân công khóa học nào.</p>}

      <div className="mt-8 space-y-3">
        {courses?.map((course) => (
          <Link key={course.id} to={`/instructor/courses/${course.id}`}
            className="flex items-center gap-4 rounded-2xl border border-slate-200 bg-white p-4 transition hover:border-blue-200 hover:shadow-md">
            <img src={course.thumbnailUrl ?? COURSE_PLACEHOLDER_IMAGE} alt="" loading="lazy" className="aspect-video w-32 shrink-0 rounded-lg object-cover" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${VISIBILITY_BADGE[course.visibility]}`}>
                  {VISIBILITY_LABEL[course.visibility]}
                </span>
                <span className="text-xs text-slate-400">{course.id}</span>
              </div>
              <h2 className="mt-1 truncate font-bold text-slate-900">{course.title}</h2>
              <p className="text-sm text-slate-500">
                {course.stats.lessonCount} bài học · {course.stats.studentCount} học viên
              </p>
            </div>
          </Link>
        ))}
      </div>
    </main>
  );
}
