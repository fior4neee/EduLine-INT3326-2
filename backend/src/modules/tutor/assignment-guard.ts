// Assignment copy guard (docs/ai-tutor.md §3): the tutor must not do a student's
// assignment. A question is refused when it repeats an assignment the student can
// still hand in. Concept questions that only share a few words still get answers.
//
// "Repeats" means either:
//   - it contains RUN consecutive words of the assignment's title or instructions, or
//   - at least SHARE of its distinct words come from that text, MIN_SHARED or more.
// Words are compared lower case and without Vietnamese accents (đ → d), so
// "viet chuong trinh" matches "Viết chương trình".

export const RUN = 8;
export const SHARE = 0.7;
export const MIN_SHARED = 8;

export function wordsOf(text: string): string[] {
  return (
    text
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .replace(/[đĐ]/g, 'd')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  );
}

function runs(words: string[], n: number): Set<string> {
  const out = new Set<string>();
  for (let i = 0; i + n <= words.length; i++) out.add(words.slice(i, i + n).join(' '));
  return out;
}

export function repeatsAssignment(question: string, assignmentText: string): boolean {
  const q = wordsOf(question);
  const a = wordsOf(assignmentText);
  if (q.length === 0 || a.length === 0) return false;

  if (q.length >= RUN) {
    const fromAssignment = runs(a, RUN);
    for (const r of runs(q, RUN)) if (fromAssignment.has(r)) return true;
  }

  const vocabulary = new Set(a);
  const distinct = [...new Set(q)];
  const shared = distinct.filter((w) => vocabulary.has(w)).length;
  return shared >= MIN_SHARED && shared / distinct.length >= SHARE;
}
