// Week 10 demo data (root README §15): 20 students with a month of activity in
// three full courses, so the student dashboard, instructor analytics, gradebook,
// notifications and the AI tutor's "average completion time" all show real
// numbers. Run after seed, seed:demo and seed:catalog (npm run demo:reset does all).
//
//   students student01 … student20 / Student#2026
//   course C ("nhap-mon-lap-trinh-c"): 8 completed, the rest part way, 1 suspended,
//     1 dropped; quiz attempts scored with the real answer key; a final quiz
//   ReactJS and Cloud courses: part way
//   one published assignment per course, with submissions, some graded
//   student.demo: half way through course C (shows progress and "continue")
//
// Safe to run more than once: skipped when student01 is already enrolled in course C.
import { Prisma, PrismaClient } from '@prisma/client';
import { hashSecret } from '../src/common/security/hashing';

const prisma = new PrismaClient();
const STUDENT_PASSWORD = 'Student#2026';
const DAY = 86_400_000;
const COURSES = ['nhap-mon-lap-trinh-c', 'lap-trinh-web-hien-dai-voi-reactjs', 'nhap-mon-dien-toan-dam-may'];
const FIRST_NAMES = ['An', 'Bình', 'Chi', 'Dũng', 'Giang', 'Hải', 'Hương', 'Khánh', 'Lan', 'Long', 'Mai', 'Nam', 'Ngọc', 'Phúc', 'Quân', 'Thảo', 'Trang', 'Tuấn', 'Vy', 'Yến'];
const LAST_NAMES = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Vũ', 'Đặng', 'Bùi', 'Đỗ', 'Ngô'];

// Deterministic "random", so every reset gives the same demo.
let state = 20261203;
const rand = () => ((state = (state * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648);
const ago = (days: number) => new Date(Date.now() - days * DAY);

type CourseFull = Prisma.CourseGetPayload<{
  include: {
    modules: { include: { lessons: { include: { quizzes: { include: { questions: true } } } } } };
    instructors: true;
  };
}>;

async function loadCourse(slug: string): Promise<CourseFull> {
  const course = await prisma.course.findUnique({
    where: { slug },
    include: {
      modules: {
        orderBy: { sortOrder: 'asc' },
        include: { lessons: { orderBy: { sortOrder: 'asc' }, include: { quizzes: { include: { questions: { orderBy: { sortOrder: 'asc' } } } } } } },
      },
      instructors: true,
    },
  });
  if (!course) throw new Error(`Course ${slug} is missing. Run npm run seed:demo and npm run seed:catalog first.`);
  return course;
}

// One published assignment at the end of the course's last module.
async function ensureAssignment(course: CourseFull, title: string, instructions: string) {
  const existing = await prisma.assignment.findFirst({ where: { courseId: course.id, title } });
  if (existing) return existing;
  const last = course.modules.at(-1)!;
  const lesson = await prisma.lesson.create({
    data: {
      moduleId: last.id,
      courseId: course.id,
      title,
      slug: `bai-tap-${course.id}-${last.lessons.length + 1}`,
      type: 'Assignment',
      sortOrder: (last.lessons.at(-1)?.sortOrder ?? 0) + 1,
      estimatedDurationMinutes: 60,
    },
  });
  return prisma.assignment.create({
    data: {
      lessonId: lesson.id,
      courseId: course.id,
      title,
      instructions,
      maxPoints: 10,
      submissionTypes: ['TextEntry'],
      dueAt: new Date(Date.now() + 7 * DAY),
      publishedAt: ago(20),
    },
  });
}

// A Submitted attempt with answers right with probability `skill`, scored like ScoringService.
async function quizAttempt(userId: string, quiz: CourseFull['modules'][number]['lessons'][number]['quizzes'][number], skill: number, at: Date) {
  const answers = quiz.questions.map((q) => {
    const right = rand() < skill;
    const choice = right ? q.correctOptionIndex : (q.correctOptionIndex + 1) % q.options.length;
    return { questionId: q.id, selectedOptionIndex: choice, pointsAwarded: right ? q.points : 0 };
  });
  const score = answers.reduce((s, a) => s + a.pointsAwarded, 0);
  const maxScore = quiz.questions.reduce((s, q) => s + q.points, 0);
  const passed = maxScore > 0 && score * 100 >= quiz.passingScorePercentage * maxScore;
  await prisma.quizAttempt.create({
    data: {
      quizId: quiz.id,
      userId,
      status: 'Submitted',
      score,
      maxScore,
      passed,
      startedAt: new Date(at.getTime() - 15 * 60_000),
      submittedAt: at,
      answers: { create: answers },
    },
  });
  return passed;
}

async function main(): Promise<void> {
  const courses = await Promise.all(COURSES.map(loadCourse));
  const [cCourse] = courses;

  const passwordHash = await hashSecret(STUDENT_PASSWORD);
  const students = [];
  for (let i = 1; i <= 20; i++) {
    const username = `student${String(i).padStart(2, '0')}`;
    students.push(
      (await prisma.user.findUnique({ where: { username } })) ??
        (await prisma.user.create({
          data: {
            username,
            email: `${username}@eduline.local`,
            firstName: FIRST_NAMES[i - 1],
            lastName: LAST_NAMES[(i * 3) % LAST_NAMES.length],
            accountType: 'Student',
            passwordHash,
            isVerified: true,
          },
        })),
    );
  }
  if (await prisma.enrollment.findUnique({ where: { userId_courseId: { userId: students[0].id, courseId: cCourse.id } } })) {
    console.log('Activity already seeded (student01 is enrolled in course C). Nothing to do.');
    return;
  }

  const assignments = await Promise.all([
    ensureAssignment(courses[0], 'Bài tập: Chương trình tính điểm trung bình', 'Viết chương trình C nhập điểm 3 môn và in điểm trung bình (2 chữ số thập phân). Dán mã nguồn và giải thích ngắn.'),
    ensureAssignment(courses[1], 'Bài tập: Ứng dụng danh sách việc cần làm', 'Dùng useState để thêm, đánh dấu và xóa việc. Dán đường dẫn repo hoặc mã component chính.'),
    ensureAssignment(courses[2], 'Bài tập: So sánh IaaS, PaaS và SaaS', 'Mỗi mô hình nêu một ví dụ dịch vụ thật và một tình huống nên dùng (tối đa 300 từ).'),
  ]);
  // Reload so each course includes its new assignment lesson.
  const fresh = await Promise.all(COURSES.map(loadCourse));

  const demoStudent = await prisma.user.findUnique({ where: { username: 'student.demo' } });
  let completions = 0;

  for (const [ci, course] of fresh.entries()) {
    const lessons = course.modules.flatMap((m) => m.lessons);
    const assignment = assignments[ci];
    const instructorId = course.instructors[0].instructorId;
    const roster = ci === 0 ? students : students.filter((_, i) => i % (ci + 1) === 0);

    for (const [si, student] of roster.entries()) {
      const enrolledAt = ago(30 - si);
      // Course C: the first 8 finish; others go part way. Other courses: part way.
      const finished = ci === 0 && si < 8;
      const share = finished ? 1 : 0.15 + rand() * 0.7;
      const doneCount = finished ? lessons.length : Math.floor(lessons.length * share);
      const status = ci === 0 && si === 18 ? 'Suspended' : ci === 0 && si === 19 ? 'Dropped' : finished ? 'Completed' : 'Active';
      const completedAt = finished ? new Date(enrolledAt.getTime() + (4 + si * 2) * DAY) : null;

      await prisma.enrollment.create({
        data: { userId: student.id, courseId: course.id, status, enrolledAt, completedAt, timesEnrolled: status === 'Suspended' ? 2 : 1 },
      });
      await prisma.notification.create({
        data: {
          recipientId: student.id,
          type: 'CourseWelcome',
          title: `Chào mừng đến với ${course.title}`,
          messageBody: 'Chúc bạn học tốt! Bắt đầu với bài học đầu tiên nhé.',
          actionUrl: `/courses/${course.slug}`,
          isRead: true,
          createdAt: enrolledAt,
        },
      });

      const skill = 0.55 + rand() * 0.45;
      for (const [li, lesson] of lessons.slice(0, doneCount).entries()) {
        const at = new Date(enrolledAt.getTime() + ((li + 1) / (doneCount + 1)) * ((completedAt ?? new Date()).getTime() - enrolledAt.getTime()));
        const quiz = lesson.quizzes[0];
        if (quiz?.lessonId) {
          // Completing a quiz lesson needs a pass: a first try may fail.
          if (!(await quizAttempt(student.id, quiz, skill, new Date(at.getTime() - DAY)))) {
            await quizAttempt(student.id, quiz, 1, at);
          }
        }
        if (lesson.type === 'Assignment') {
          const graded = si % 3 !== 2;
          await prisma.submission.create({
            data: {
              assignmentId: assignment.id,
              userId: student.id,
              textBody: 'Bài làm của em (dữ liệu demo).',
              submittedAt: at,
              status: graded ? 'Graded' : 'Submitted',
              score: graded ? 6 + Math.floor(rand() * 5) : null,
              feedback: graded ? 'Bài làm tốt, chú ý đặt tên biến rõ ràng hơn.' : null,
              gradedById: graded ? instructorId : null,
              gradedAt: graded ? new Date(at.getTime() + DAY) : null,
            },
          });
          if (graded) {
            await prisma.notification.create({
              data: {
                recipientId: student.id,
                type: 'AssignmentGraded',
                title: `Bài tập đã được chấm: ${assignment.title}`,
                messageBody: 'Giảng viên đã chấm bài và để lại nhận xét.',
                actionUrl: `/courses/${course.slug}/lessons/les_${lesson.id}`,
                createdAt: new Date(at.getTime() + DAY),
              },
            });
          }
        }
        await prisma.lessonProgress.create({
          data: { userId: student.id, lessonId: lesson.id, courseId: course.id, percent: 100, lastPositionSeconds: 0, completedAt: at, updatedAt: at },
        });
      }
      // The next lesson is half watched / opened, so "continue" has somewhere to go.
      const next = lessons[doneCount];
      if (next && status === 'Active') {
        await prisma.lessonProgress.create({
          data: { userId: student.id, lessonId: next.id, courseId: course.id, percent: 40, lastPositionSeconds: 180, updatedAt: ago(rand() * 5) },
        });
      }
      if (finished) {
        completions++;
        await prisma.notification.create({
          data: {
            recipientId: student.id,
            type: 'CourseCompleted',
            title: `Chúc mừng! Bạn đã hoàn thành ${course.title}`,
            messageBody: 'Bạn có thể làm bài kiểm tra cuối khóa ngay bây giờ.',
            actionUrl: `/courses/${course.slug}/final-quiz`,
            createdAt: completedAt!,
          },
        });
      }
    }
  }

  // student.demo: half way through course C.
  if (demoStudent && !(await prisma.enrollment.findUnique({ where: { userId_courseId: { userId: demoStudent.id, courseId: cCourse.id } } }))) {
    const lessons = fresh[0].modules.flatMap((m) => m.lessons).filter((l) => l.type !== 'Quiz' && l.type !== 'Assignment');
    await prisma.enrollment.create({ data: { userId: demoStudent.id, courseId: cCourse.id, enrolledAt: ago(6) } });
    for (const [i, lesson] of lessons.slice(0, Math.floor(lessons.length / 2)).entries()) {
      await prisma.lessonProgress.create({
        data: { userId: demoStudent.id, lessonId: lesson.id, courseId: cCourse.id, percent: 100, completedAt: ago(5 - i * 0.3), updatedAt: ago(5 - i * 0.3) },
      });
    }
  }

  // Final quiz for course C: five questions from the course's own quiz.
  const source = fresh[0].modules.flatMap((m) => m.lessons).flatMap((l) => l.quizzes).find((q) => q.questions.length >= 5);
  if (source && !(await prisma.quiz.findUnique({ where: { finalCourseId: cCourse.id } }))) {
    await prisma.quiz.create({
      data: {
        courseId: cCourse.id,
        finalCourseId: cCourse.id,
        title: 'Kiểm tra cuối khóa: Nhập môn lập trình C',
        passingScorePercentage: 60,
        maxAttempts: 3,
        timeLimitMinutes: 15,
        questions: {
          create: source.questions.slice(0, 5).map((q, i) => ({
            questionText: q.questionText,
            options: q.options,
            correctOptionIndex: q.correctOptionIndex,
            points: 20,
            sortOrder: i + 1,
          })),
        },
      },
    });
  }

  console.log(`20 students, ${completions} course completions, 3 assignments with submissions, a final quiz for ${cCourse.slug}.`);
  console.log(`Log in as student01 … student20 or student.demo with ${STUDENT_PASSWORD}.`);
}

main()
  .catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
