import type { Tx } from '../../common/database/prisma.service';
import { slugify } from '../courses/slug';

// A slug for a new lesson that is free in its course: "vong-lap", "vong-lap-2", …
export async function uniqueLessonSlug(tx: Tx, courseId: number, title: string): Promise<string> {
  const taken = new Set(
    (await tx.lesson.findMany({ where: { courseId }, select: { slug: true } })).map((l) => l.slug),
  );
  const base = slugify(title);
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  return slug;
}
