import { terms, words } from './keyword-search';

// Restricted study topics (docs/ai-tutor.md §3): law, and login or credential
// technology such as JWT and API keys. The tutor explains them only when a
// published lesson covers what was asked.
//
// Every pattern here runs on plainText(): lowercase ASCII without diacritics, so
// "mật khẩu", "mat khau" and "Mật Khẩu" are the same.

export function plainText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/đ/gi, 'd')
    .toLowerCase();
}

const CREDENTIAL_TERMS: [name: string, pattern: RegExp][] = [
  ['jwt', /\b(?:jwts?|json web tokens?)\b/g],
  ['api key', /\bapi[\s_-]?keys?\b|\bkhoa api\b/g],
  ['session', /\bsession[\s_-]?(?:tokens?|ids?|cookies?|keys?)\b|\b(?:token|ma|cookie) phien\b/g],
  ['access token', /\b(?:access|refresh|bearer|auth)[\s_-]?tokens?\b|\btoken (?:truy cap|dang nhap|xac thuc)\b/g],
  ['secret key', /\bsecret[\s_-]?keys?\b|\bkhoa bi mat\b/g],
];

// "định luật" and "quy luật" (laws of nature or economics) are not law.
const LAW =
  /\b(?:phap luat|phap ly|bo luat|hien phap|nghi dinh|dieu luat)\b|(?<!\b(?:dinh|quy) )\bluat (?:hinh su|dan su|lao dong|doanh nghiep|dat dai|giao thong|hon nhan|so huu|giao duc|can bo|dau tu|thuong mai|thue|cong chuc|an ninh mang|hanh chinh)\b|\b(?:criminal|civil|labou?r|contract|constitutional|copyright|traffic|business) law\b|\b(?:legislation|statutes?|legal)\b/g;

const count = (text: string, pattern: RegExp): number => text.match(pattern)?.length ?? 0;

export function credentialTerms(text: string): string[] {
  const plain = plainText(text);
  return CREDENTIAL_TERMS.filter(([, pattern]) => count(plain, pattern) > 0).map(([name]) => name);
}

export const mentionsRestrictedTopic = (text: string): boolean =>
  credentialTerms(text).length > 0 || count(plainText(text), LAW) > 0;

// Asks about a course, lesson or instructor ("who teaches the law course?").
// "Khóa" also means "key", so "khóa API" and "khóa bí mật" do not count.
export const asksAboutCatalog = (question: string): boolean =>
  /\b(?:khoa(?! (?:api|bi mat)\b)|giang vien|bai hoc|courses?|lessons?|instructors?|teach(?:es)?)\b/.test(
    plainText(question),
  );

export interface LessonText {
  title: string;
  content: string;
}

// A topic in the title, or at least twice in the text: one passing mention in a
// lesson about something else is not coverage.
const isAbout = (lesson: LessonText, pattern: RegExp): boolean =>
  count(plainText(lesson.title), pattern) > 0 || count(plainText(lesson.content), pattern) >= 2;

// Could this lesson cover a restricted question? This first check is strict about
// the topic and loose about the wording. The model then picks the lessons that
// really cover the question, and it can only pick from the ones that pass here.
export function mayCover(question: string, lesson: LessonText): boolean {
  const asked = credentialTerms(question);
  if (asked.length) {
    // "JWT and API keys" needs a lesson about both.
    return CREDENTIAL_TERMS.filter(([name]) => asked.includes(name)).every(([, p]) => isAbout(lesson, p));
  }
  if (!isAbout(lesson, LAW) && !CREDENTIAL_TERMS.some(([, p]) => isAbout(lesson, p))) return false;

  const inLesson = terms(`${lesson.title}\n${lesson.content}`);
  const inQuestion = [...terms(question)];
  const single = inQuestion.filter((t) => !t.includes(' '));
  const pairs = inQuestion.filter((t) => t.includes(' '));
  const shared = single.filter((t) => inLesson.has(t)).length;
  return words(question).length > 0 && shared >= single.length * 0.5 && pairs.some((t) => inLesson.has(t));
}
