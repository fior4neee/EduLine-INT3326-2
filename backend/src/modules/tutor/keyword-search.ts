// Keyword retrieval, used when the embedding service is unavailable (no token,
// no credits, outage). The tutor's corpus is small (one chunk per course and
// instructor, a few per text lesson), so ranking it in memory is cheap.

// Words that say nothing about the topic (Vietnamese without diacritics, English).
const STOPWORDS = new Set(
  (
    'la gi nao nhu the co khong ko cua cho va voi cac nhung mot nay do kia toi minh ban em anh chi ' +
    'thi ma o tai de duoc bi se da dang roi a nhe nha vay sao bao nhieu hay hoac neu khi ' +
    'is are the a an of to in on for and or what how who which do does can i my me you your this that it'
  ).split(' '),
);

// Lowercase, no diacritics (đ → d), words of 2+ characters.
export function words(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 2);
}

// Content words plus pairs of neighbouring words: Vietnamese words are often two
// syllables ("dang ky", "giang vien"), so pairs match much better than syllables.
export function terms(text: string): Set<string> {
  const ws = words(text);
  const out = new Set<string>();
  ws.forEach((w, i) => {
    if (!STOPWORDS.has(w)) out.add(w);
    if (i > 0) out.add(`${ws[i - 1]} ${w}`);
  });
  return out;
}

export interface KeywordDoc {
  title: string;
  content: string;
}

// Rank by shared terms, weighted by rarity (a word in every course says little)
// and doubled for title matches. Only documents sharing at least one term.
export function rankByKeywords<T extends KeywordDoc>(question: string, docs: T[], limit: number): (T & { score: number })[] {
  const q = terms(question);
  if (q.size === 0 || docs.length === 0) return [];
  const indexed = docs.map((d) => ({ doc: d, title: terms(d.title), body: terms(d.content) }));
  const df = new Map<string, number>();
  for (const t of q) df.set(t, indexed.filter((d) => d.title.has(t) || d.body.has(t)).length);

  return indexed
    .map(({ doc, title, body }) => {
      let score = 0;
      for (const t of q) {
        if (!title.has(t) && !body.has(t)) continue;
        const idf = Math.log(1 + docs.length / (df.get(t) ?? 1));
        score += idf * (title.has(t) ? 2 : 1) * (t.includes(' ') ? 1.5 : 1);
      }
      return { ...doc, score };
    })
    .filter((d) => d.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
