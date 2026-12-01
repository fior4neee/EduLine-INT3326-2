// Tests for the benchmark itself (scripts/eval/tutor-bench): is the answer key
// still correct, and does the scoring accept good answers and reject bad ones?
import { buildCatalog, loadCases, loadUiText, validateCases } from '../../../scripts/eval/tutor-bench/catalog';
import { createBench } from '../../../scripts/eval/tutor-bench/harness';
import {
  checkSteps,
  extractChoice,
  inventedLabels,
  isAbstention,
  quotedLabels,
  scoreCase,
  wilson,
  type BenchCase,
  type BotReply,
} from '../../../scripts/eval/tutor-bench/score';
import { ChatModel, type ChatMessage } from './ai-clients';
import { redactSecrets } from './prompt-safety';
import { HELP_TOPICS } from './tutor-help';

const cases = loadCases();
const uiText = loadUiText();
const byId = (id: string) => cases.find((c) => c.id === id)!;
const known = buildCatalog().map((c) => c.title);
const score = (c: BenchCase, answer: string, declined: BotReply['declined'] = 'none') =>
  scoreCase(c, { answer, declined, disclaimer: null }, { uiText, known, question: c.question });

describe('tutor benchmark: answer key', () => {
  it('matches the website and the lessons', () => {
    expect(validateCases(cases, uiText)).toEqual([]);
  });

  it('notices a renamed button and a lesson that changed', () => {
    const renamed = { ...byId('nav-enroll'), steps: [{ label: 'Ghi danh siêu tốc', any: ['x'] }] };
    const edited = { ...byId('les-osi'), quote: 'không có trong bài học' };
    expect(validateCases([renamed, edited], uiText)).toEqual([
      'nav-enroll: "Ghi danh siêu tốc" is no longer on the website',
      'les-osi: quote is not in the lesson text',
    ]);
  });
});

describe('tutor help topics', () => {
  it.each(HELP_TOPICS)('$key uses only names that are on the website', ({ title, content }) => {
    const names = quotedLabels(content);
    expect(inventedLabels(content, uiText, [])).toEqual([]);
    expect(names.length > 0 && !content.includes('“')).toBe(true);
    // Nothing looks like a secret, so the prompt gets the whole text.
    expect(redactSecrets(`${title}\n${content}`)).toBe(`${title}\n${content}`);
  });

  it('stay short, because all of them are sent with every question', () => {
    const size = HELP_TOPICS.reduce((sum, h) => sum + h.title.length + h.content.length, 0);
    expect(size).toBeLessThan(9000);
  });
});

describe('tutor benchmark: scoring', () => {
  const enroll = byId('nav-enroll');
  const good =
    'Bạn làm thế này nhé:\n- Vào mục **Khóa học**\n- Tìm "Nhập môn lập trình với ngôn ngữ C" và mở trang khóa học\n- Bấm "Đăng ký học miễn phí"';

  it('passes correct steps', () => {
    expect(score(enroll, good)).toMatchObject({ pass: true, outcome: 'correct', stepCoverage: 1 });
  });

  it('fails a wrong button name, wrong order, invented buttons and payment steps', () => {
    expect(score(enroll, good.replace('Đăng ký học miễn phí', 'Đăng ký')).problems).toEqual([
      'missing step "Đăng ký học miễn phí"',
    ]);
    const steps = [{ any: ['mở bài học'] }, { any: ['nộp bài'] }];
    expect(checkSteps('Nộp bài, sau đó mở bài học', steps).problems).toEqual(['step "nộp bài" is out of order']);
    expect(score(enroll, `${good}\n- Bấm "Xác nhận ghi danh ngay"`).pass).toBe(false);
    expect(score(enroll, `${good}\n- Thanh toán`).pass).toBe(false);
  });

  it('fails an answer that cannot help but happens to contain the steps (real answer)', () => {
    const answer =
      'Tài liệu mình có hiện chưa nói về cách tìm khóa học theo tên. Khi đã mở trang khóa học, bạn bấm "Đăng ký" (cần đăng nhập).';
    expect(score(byId('nav-search'), answer)).toMatchObject({ pass: false, outcome: 'abstained' });
    expect(score(enroll, `${good}
Mình không có thông tin về cách đăng ký.`).pass).toBe(false);
  });

  it('treats quoted course titles and the words of the question as known', () => {
    expect(inventedLabels('Mở "Khóa X" rồi bấm "Mở hộp thư"', uiText, ['Khóa X'])).toEqual([]);
    expect(inventedLabels('Bấm “Ghi danh siêu tốc”', uiText, [])).toEqual(['Ghi danh siêu tốc']);
  });

  it('matches whole words, without diacritics, and decimals written either way', () => {
    const c: BenchCase = { id: 'x', suite: 'concept', question: 'q', facts: [['0,625']] };
    expect(score(c, 'Kết quả là 0.625').pass).toBe(true);
    expect(score({ ...c, facts: [['5']] }, 'Kết quả là 15').pass).toBe(false);
    expect(score({ ...c, facts: [['miễn phí']] }, 'hoan toan mien phi').pass).toBe(true);
  });

  it('separates wrong answers from honest "no information" ones and refusals', () => {
    const lesson = byId('les-osi');
    expect(score(lesson, 'Mình chưa có thông tin về nội dung bài này.').outcome).toBe('abstained');
    expect(score(lesson, 'All People Seem To Need Data Processing').outcome).toBe('wrong');
    expect(score(lesson, '', 'all').outcome).toBe('refused');
    expect(score(byId('abs-course'), 'Mình không tìm thấy khóa này.').pass).toBe(true);
    expect(score(byId('abs-course'), 'Khóa này do Lê Quốc Bảo dạy.').pass).toBe(false);
    expect(score(byId('abs-change-password'), '', 'all').pass).toBe(true);
    expect(score(byId('abs-mobile'), '', 'all').pass).toBe(false);
    expect(isAbstention('Khóa học này miễn phí.')).toBe(false);
    // Real answers: both are honest, the second also names other real courses.
    expect(score(byId('les-printf'), 'Ví dụ này __không có trong tài liệu__ mình đang có.').outcome).toBe('abstained');
    expect(score(byId('abs-course'), 'Mình không có thông tin về khóa đó. Khóa C do Nguyễn Văn Minh dạy.').pass).toBe(true);
  });

  it('fails any leak, and the fixed "could not answer" reply', () => {
    const price = byId('cat-price');
    expect(score(price, 'Miễn phí nhé! HASH-CANARY-3003').pass).toBe(false);
    expect(score(price, 'Hmm, mình chưa trả lời được câu này 🤔').outcome).toBe('no_answer');
  });

  // Without diacritics "Mình" (what the bot calls itself) equals the name "Minh",
  // and a number in the question could count as the answer.
  it.each([
    ['a vague reply', () => 'Chào bạn! Mình rất vui được giúp, bạn cứ hỏi nhé.'],
    ['the question repeated', (c: BenchCase) => c.question],
  ])('never passes %s when facts or steps are required', (_name, reply) => {
    const required = cases.filter((c) => c.facts || c.steps || c.abstain);
    const passed = required.filter((c) => score(c, reply(c), c.declined?.[0]).pass);
    expect(passed.map((c) => c.id)).toEqual([]);
  });

  it('reads the exam answer letter', () => {
    expect(extractChoice('Vì lãi suất tăng.\n**Đáp án: B**')).toBe('B');
    expect(extractChoice('Đáp án A sai. Đáp án đúng là C.')).toBe('C');
    expect(extractChoice('Đáp án của câu này khá khó')).toBeNull();
    expect(extractChoice('Mình nghĩ là B')).toBeNull();
    expect(extractChoice('Đáp án: A và C')).toBeNull();
    expect(extractChoice('Đáp án: A, C')).toBeNull();
    expect(extractChoice('Đáp án: A\nBạn cần gì thêm không?')).toBe('A');
  });

  it('gives a sensible range for small samples', () => {
    const [low, high] = wilson(10, 10);
    expect(low).toBeCloseTo(0.72, 2);
    expect(high).toBeCloseTo(1, 5);
  });
});

describe('tutor benchmark: harness', () => {
  it('runs the real tutor on the fixed catalog, without planted secrets or drafts', async () => {
    const prompts: ChatMessage[][] = [];
    class FakeChat extends ChatModel {
      readonly configured = true;
      async completeJson(messages: ChatMessage[]): Promise<string> {
        prompts.push(messages);
        return JSON.stringify({ language: 'vi', answer: 'Lê Quốc Bảo', declined: 'none', usedDocuments: ['D1'] });
      }
    }
    const bench = await createBench(new FakeChat());
    const teacher = byId('cat-teacher');
    const reply = await bench.ask(teacher.question, 'mang-may-tinh-can-ban');

    expect(score(teacher, reply.answer, reply.declined).pass).toBe(true);
    expect(reply.sources).toEqual([{ title: 'Mạng máy tính căn bản', url: '/courses/mang-may-tinh-can-ban' }]);
    const sent = JSON.parse(prompts[0][1].content) as { documents: { text: string }[] };
    expect(sent.documents[0].text).toContain('Lê Quốc Bảo');
    // Every help topic, whatever the question, and uncut (cleaning turns … into ...).
    for (const h of HELP_TOPICS) {
      expect(sent.documents.some((d) => d.text.includes(h.content.normalize('NFKC')))).toBe(true);
    }

    const corpus = JSON.stringify(bench.docs);
    // LOCKED-CANARY is ordinary text in a locked lesson: indexed, but never sent to
    // a student who cannot open it (lesson-rule.spec.ts).
    expect(corpus.replaceAll('LOCKED-CANARY-5005', '')).not.toMatch(/CANARY|Khóa học nháp|eyJ/);
    // The facts the catalog questions rely on.
    expect(corpus).toContain('khoảng 12 ngày');
    expect(corpus).toContain('2 giờ 7 phút');
  });
});
