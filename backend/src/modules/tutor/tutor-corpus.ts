import type { PrismaClient } from '@prisma/client';
import { redactSecrets, sanitizeUntrusted } from './prompt-safety';

export interface CorpusDoc {
  sourceKey: string;
  // A lesson may be locked: never give its text to the model without checking that
  // the student may open it (tutor.service.ts).
  // Help topics are not stored: tutor.service.ts adds them to every question.
  kind: 'course' | 'instructor' | 'help' | 'lesson';
  courseId: number | null;
  title: string;
  content: string;
  // Course link shown under an answer that used this text.
  url: string | null;
}

// Average completion time is shown only once this many students have finished,
// so it is meaningful and cannot single out one student.
export const MIN_COMPLETIONS_FOR_AVERAGE = 5;

const DIFFICULTY: Record<string, string> = {
  Elementary: 'Tiểu học',
  MiddleSchool: 'Trung học cơ sở',
  HighSchool: 'Trung học phổ thông',
  College: 'Đại học',
};

const LESSON_TYPE: Record<string, string> = {
  Video: 'video',
  Text: 'bài đọc',
  Document: 'tài liệu',
  Quiz: 'bài kiểm tra',
  Assignment: 'bài tập',
};

// Longest piece of lesson text in one chunk.
const LESSON_CHUNK = 2000;

// Splits lesson text between lines, so chunks stay readable. Longer lines are cut.
export function splitLesson(text: string): string[] {
  const chunks: string[] = [];
  let current = '';
  for (const line of text.split('\n').flatMap((l) => l.match(/.{1,2000}/gu) ?? [''])) {
    if (current.length + line.length > LESSON_CHUNK) {
      chunks.push(current.trim());
      current = '';
    }
    current += `${line}\n`;
  }
  chunks.push(current.trim());
  return chunks.filter(Boolean);
}

// "lesson:12:0" → 12
export const lessonIdOf = (sourceKey: string): number => Number(sourceKey.split(':')[1]);

const vnDate = (d: Date) =>
  new Intl.DateTimeFormat('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' }).format(d);

function formatMinutes(total: number): string {
  if (total <= 0) return 'chưa có thông tin';
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h ? `${h} giờ${m ? ` ${m} phút` : ''}` : `${m} phút`;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

// Builds the tutor's knowledge from an ALLOWLIST of public fields, read straight
// from the database (never from files). Only Public and Restricted courses, and
// only instructors teaching them. Text lessons are included, with credentials
// removed. Never read here: emails, usernames, password or course-password
// hashes, sessions, tokens, welcome messages, quiz questions and answers,
// assignments, uploaded files, or anything about individual students.
export async function buildCorpus(prisma: PrismaClient): Promise<CorpusDoc[]> {
  const courses = await prisma.course.findMany({
    where: { visibility: { in: ['Public', 'Restricted'] } },
    orderBy: { id: 'asc' },
    select: {
      id: true,
      title: true,
      slug: true,
      shortSummary: true,
      category: true,
      difficultyLevel: true,
      visibility: true,
      hasCertificate: true,
      enrollmentOpensAt: true,
      enrollmentClosesAt: true,
      instructors: { select: { instructor: { select: { id: true, firstName: true, lastName: true, description: true } } } },
      prerequisites: { select: { prerequisiteCourse: { select: { title: true, visibility: true } } } },
      modules: {
        orderBy: { sortOrder: 'asc' },
        select: {
          title: true,
          lessons: { orderBy: { sortOrder: 'asc' }, select: { id: true, title: true, type: true, estimatedDurationMinutes: true, textContent: true } },
        },
      },
      finalQuiz: { select: { id: true } },
    },
  });
  const ids = courses.map((c) => c.id);
  const [completions, learners] = await Promise.all([
    prisma.enrollment.findMany({
      where: { courseId: { in: ids }, status: 'Completed', completedAt: { not: null } },
      select: { courseId: true, enrolledAt: true, completedAt: true },
    }),
    prisma.enrollment.groupBy({
      by: ['courseId'],
      where: { courseId: { in: ids }, status: { in: ['Active', 'Completed'] } },
      _count: { _all: true },
    }),
  ]);
  const learnerCount = new Map(learners.map((l) => [l.courseId, l._count._all]));
  const daysByCourse = new Map<number, number[]>();
  for (const e of completions) {
    const days = (e.completedAt!.getTime() - e.enrolledAt.getTime()) / 86_400_000;
    daysByCourse.set(e.courseId, [...(daysByCourse.get(e.courseId) ?? []), days]);
  }

  const name = (i: { firstName: string; lastName: string }) =>
    sanitizeUntrusted(`${i.lastName} ${i.firstName}`, 120);
  const docs: CorpusDoc[] = [];
  const taught = new Map<string, { person: { firstName: string; lastName: string; description: string | null }; titles: string[] }>();

  for (const c of courses) {
    const title = sanitizeUntrusted(c.title, 200);
    const lessons = c.modules.flatMap((m) => m.lessons);
    const counts = Object.entries(
      lessons.reduce<Record<string, number>>((acc, l) => ({ ...acc, [l.type]: (acc[l.type] ?? 0) + 1 }), {}),
    ).map(([type, n]) => `${n} ${LESSON_TYPE[type] ?? type}`);
    const minutes = lessons.reduce((s, l) => s + (l.estimatedDurationMinutes ?? 0), 0);
    const days = daysByCourse.get(c.id) ?? [];
    const average =
      days.length >= MIN_COMPLETIONS_FOR_AVERAGE
        ? `khoảng ${Math.max(1, Math.round(median(days)))} ngày (trung vị của ${days.length} học viên đã hoàn thành)`
        : `chưa đủ dữ liệu (cần ít nhất ${MIN_COMPLETIONS_FOR_AVERAGE} học viên hoàn thành)`;
    const instructorNames = c.instructors.map((i) => name(i.instructor));
    const prerequisites = c.prerequisites
      .filter((p) => p.prerequisiteCourse.visibility === 'Public' || p.prerequisiteCourse.visibility === 'Restricted')
      .map((p) => sanitizeUntrusted(p.prerequisiteCourse.title, 200));
    const window =
      c.enrollmentOpensAt || c.enrollmentClosesAt
        ? `${c.enrollmentOpensAt ? `từ ${vnDate(c.enrollmentOpensAt)}` : ''}${c.enrollmentClosesAt ? ` đến ${vnDate(c.enrollmentClosesAt)}` : ''}`.trim()
        : 'không giới hạn';

    docs.push({
      sourceKey: `course:${c.id}`,
      kind: 'course',
      courseId: c.id,
      title,
      url: `/courses/${c.slug}`,
      content: [
        `Khóa học: ${title}`,
        c.category ? `Danh mục: ${sanitizeUntrusted(c.category, 100)}` : null,
        `Trình độ: ${DIFFICULTY[c.difficultyLevel] ?? c.difficultyLevel}`,
        c.shortSummary ? `Giới thiệu: ${sanitizeUntrusted(c.shortSummary, 1200)}` : null,
        `Giảng viên: ${instructorNames.join(', ') || 'chưa có thông tin'}`,
        `Khóa học tiên quyết: ${prerequisites.join(', ') || 'không có'}`,
        `Đăng ký: ${c.visibility === 'Restricted' ? 'cần mật khẩu khóa học do giảng viên cung cấp' : 'mở cho mọi học viên'}; thời gian đăng ký: ${window}`,
        `Nội dung: ${c.modules.length} chương, ${lessons.length} bài học${counts.length ? ` (${counts.join(', ')})` : ''}${c.finalQuiz ? ', có quiz tổng kết cuối khóa' : ''}`,
        `Thời lượng học ước tính: ${formatMinutes(minutes)}`,
        `Thời gian hoàn thành trung bình: ${average}`,
        `Số học viên đang học hoặc đã hoàn thành: ${learnerCount.get(c.id) ?? 0}`,
        `Chứng chỉ: ${c.hasCertificate ? 'có' : 'không'}`,
        `Chương trình: ${c.modules
          .map((m, i) => `Chương ${i + 1} "${sanitizeUntrusted(m.title, 150)}": ${m.lessons.map((l) => sanitizeUntrusted(l.title, 150)).join('; ')}`)
          .join(' | ')}`,
      ]
        .filter(Boolean)
        .join('\n')
        .slice(0, 4000),
    });

    for (const l of lessons) {
      if (l.type !== 'Text' || !l.textContent) continue;
      // After this line come the source credits (links), not lesson content.
      const body = l.textContent.replace(/\r\n/g, '\n').split('\n———\n')[0];
      for (const [i, content] of splitLesson(redactSecrets(sanitizeUntrusted(body, 50_000))).entries()) {
        docs.push({
          sourceKey: `lesson:${l.id}:${i}`,
          kind: 'lesson',
          courseId: c.id,
          title: redactSecrets(`Bài học "${sanitizeUntrusted(l.title, 150)}" (khóa ${title})`),
          url: `/courses/${c.slug}`,
          content,
        });
      }
    }

    for (const { instructor } of c.instructors) {
      const entry = taught.get(instructor.id) ?? { person: instructor, titles: [] };
      entry.titles.push(title);
      taught.set(instructor.id, entry);
    }
  }

  for (const [id, { person, titles }] of taught) {
    docs.push({
      sourceKey: `instructor:${id}`,
      kind: 'instructor',
      courseId: null,
      title: `Giảng viên ${name(person)}`,
      url: null,
      content: [
        `Giảng viên: ${name(person)}`,
        person.description ? `Giới thiệu: ${sanitizeUntrusted(person.description, 1000)}` : null,
        `Đang dạy: ${titles.join(', ')}`,
      ]
        .filter(Boolean)
        .join('\n'),
    });
  }

  return docs;
}
