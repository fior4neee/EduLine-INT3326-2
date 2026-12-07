// A real lecture video for the demo course (course C, lesson "Video: Giới thiệu
// khóa học"), so the recorded demo plays an actual lecture instead of the
// development sample. Run after seed:catalog (npm run demo:reset does it).
//
// Video: "Anatomy of a C program", EngMicroLectures, CC BY 3.0, via Wikimedia
// Commons. Downloaded once into backend/.demo-media/ (not committed), then put
// into local storage exactly where an instructor's upload would land.
//
// Local storage only (STORAGE_DRIVER=local, the default outside production). On
// the cloud, upload it through the course page instead (videos need the CDN).
import { PrismaClient } from '@prisma/client';
import { copyFileSync, createWriteStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

const VIDEO = {
  url: 'https://upload.wikimedia.org/wikipedia/commons/b/b3/Anatomy_of_a_C_program.webm',
  file: 'anatomy-of-a-c-program.webm',
  bytes: 22_460_000, // about; checked loosely below
  credit:
    'Video: “Anatomy of a C program”, EngMicroLectures, giấy phép CC BY 3.0, nguồn Wikimedia Commons ' +
    '(https://commons.wikimedia.org/wiki/File:Anatomy_of_a_C_program.webm).\n\n' +
    'Video giới thiệu cấu trúc của một chương trình C: chỉ thị #include, hàm main, câu lệnh và giá trị trả về. ' +
    'Xem xong, hãy chuyển sang bài “Chương trình C đầu tiên” để tự viết chương trình của mình.',
};
const COURSE_SLUG = 'nhap-mon-lap-trinh-c';
const CACHE_DIR = join(__dirname, '..', '.demo-media');

async function main() {
  const driver = process.env.STORAGE_DRIVER || (process.env.NODE_ENV === 'production' ? 'gcs' : 'local');
  if (driver !== 'local') {
    console.log('STORAGE_DRIVER is not local: upload the demo video through the course page instead. Skipped.');
    return;
  }
  const prisma = new PrismaClient();
  const course = await prisma.course.findUnique({ where: { slug: COURSE_SLUG } });
  const lesson = course
    ? await prisma.lesson.findFirst({ where: { courseId: course.id, type: 'Video' }, orderBy: { sortOrder: 'asc' } })
    : null;
  if (!course || !lesson) {
    console.log(`No Video lesson in ${COURSE_SLUG}. Run npm run seed:catalog first. Skipped.`);
    await prisma.$disconnect();
    return;
  }

  mkdirSync(CACHE_DIR, { recursive: true });
  const cached = join(CACHE_DIR, VIDEO.file);
  if (!existsSync(cached) || statSync(cached).size < VIDEO.bytes * 0.9) {
    console.log(`Downloading ${VIDEO.file} (about 22 MB, once)…`);
    const res = await fetch(VIDEO.url, { headers: { 'User-Agent': 'EduLineDemoSeed/1.0 (course project)' } });
    if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status}`);
    await pipeline(Readable.fromWeb(res.body as never), createWriteStream(cached));
  }

  // Where LessonMediaService puts an uploaded video: media/courses/<course>/lessons/<lesson>/…
  const key = `courses/${course.id}/lessons/${lesson.id}/${VIDEO.file}`;
  const target = resolve(process.env.STORAGE_LOCAL_DIR || 'uploads', 'media', ...key.split('/'));
  mkdirSync(join(target, '..'), { recursive: true });
  copyFileSync(cached, target);
  // The local driver keeps each file's type beside it, as an upload would.
  writeFileSync(`${target}.meta.json`, JSON.stringify({ contentType: 'video/webm' }));

  await prisma.lesson.update({
    where: { id: lesson.id },
    data: { videoKey: key, textContent: VIDEO.credit, estimatedDurationMinutes: 7 },
  });
  console.log(`Video attached to "${lesson.title}" in ${COURSE_SLUG}.`);
  await prisma.$disconnect();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
