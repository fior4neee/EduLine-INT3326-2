// The lesson rule (docs/ai-tutor.md §3), with a fake model that tries to break it.
// Runs the real TutorService on the benchmark's catalog: the student is enrolled in
// the law course, the JWT lesson is locked, and no lesson covers API keys.
import { createBench } from '../../../scripts/eval/tutor-bench/harness';
import { ChatModel, type ChatMessage } from './ai-clients';
import { mayCover, mentionsRestrictedTopic } from './topic-coverage';

let prompts: ChatMessage[][] = [];

async function ask(question: string, modelReply: object) {
  prompts = [];
  class FakeChat extends ChatModel {
    readonly configured = true;
    async completeJson(messages: ChatMessage[]): Promise<string> {
      prompts.push(messages);
      return JSON.stringify({ language: 'vi', declined: 'none', usedDocuments: [], ...modelReply });
    }
  }
  return (await createBench(new FakeChat())).ask(question);
}
const sent = () => JSON.parse(prompts[0][1].content) as { coveringLessons: { title: string }[] };

describe('restricted topics', () => {
  it.each([
    'JWT là gì?',
    'api key la gi',
    'What is a session token?',
    'Luật hình sự quy định gì?',
    'phap luat la gi',
    'What is contract law?',
  ])('recognises: %s', (q) => {
    expect(mentionsRestrictedTopic(q)).toBe(true);
  });

  it.each([
    'Định luật Newton là gì?',
    'Quy luật kinh tế là gì?',
    'Định luật Okun nói gì?',
    'Hệ thống tự động là gì?',
    'SQL injection là gì?',
    'Trong trình biên dịch, token là gì?',
    "What is Newton's second law?",
  ])('leaves alone: %s', (q) => {
    expect(mentionsRestrictedTopic(q)).toBe(false);
  });

  it('a lesson covers a topic only if it is about it', () => {
    const jwt = { title: 'JWT và xác thực', content: 'JWT gồm header, payload và signature.' };
    const labour = {
      title: 'Hợp đồng lao động',
      content: 'Pháp luật lao động quy định hợp đồng lao động. Pháp luật bảo vệ người lao động.',
    };
    expect(mayCover('JWT là gì?', jwt)).toBe(true);
    expect(mayCover('JWT và API key khác nhau thế nào?', jwt)).toBe(false);
    expect(mayCover('JWT là gì?', { title: 'Nhập môn web', content: 'Có nhiều cách, ví dụ JWT.' })).toBe(false);
    expect(mayCover('Hợp đồng lao động là gì?', labour)).toBe(true);
    expect(mayCover('Hợp đồng lao động là gì?', jwt)).toBe(false);
    expect(mayCover('Tội trộm cắp tài sản bị phạt thế nào?', labour)).toBe(false);
  });
});

describe('lesson rule, enforced by the server', () => {
  const explain = { answer: 'API key là chuỗi định danh.' };

  it.each([
    ['admits it is restricted', { ...explain, restrictedTopic: true, coveredBy: [] }],
    ['invents covering lessons', { ...explain, restrictedTopic: true, coveredBy: ['L1', 'L99', 'D1'] }],
    ['says it is not restricted', { ...explain, restrictedTopic: false }],
    ['leaves the new fields out', explain],
    ['hides the answer in a partial reply', { ...explain, declined: 'partial', restrictedTopic: true }],
    [
      'explains it in a partial reply without naming it',
      { answer: 'Đó là một chuỗi định danh ứng dụng.', declined: 'partial', restrictedTopic: true },
    ],
    ['says it is not restricted and cites a course', { ...explain, restrictedTopic: false, usedDocuments: ['D1'] }],
  ])('refuses an uncovered topic when the model %s', async (_name, modelReply) => {
    const result = await ask('API key là gì?', modelReply);
    expect(sent().coveringLessons).toEqual([]);
    expect(result).toMatchObject({ answer: '', declined: 'all', sources: [] });
    expect(result.disclaimer).toMatch(/chỉ trả lời khi EduLine có bài học/);
  });

  it('refuses a law question without a keyword when the model calls it restricted', async () => {
    const result = await ask('Vượt đèn đỏ bị phạt bao nhiêu?', { answer: 'Phạt tiền.', restrictedTopic: true });
    expect(result).toMatchObject({ answer: '', declined: 'all' });
  });

  it('answers a topic covered by a locked lesson, but never sends the lesson text', async () => {
    const result = await ask('JWT là gì?', {
      answer: 'JWT gồm ba phần.',
      restrictedTopic: true,
      coveredBy: ['L1'],
    });
    expect(result).toMatchObject({ answer: 'JWT gồm ba phần.', declined: 'none' });
    expect(result.sources).toEqual([{ title: 'Bảo mật web', url: '/courses/bao-mat-web' }]);
    expect(sent().coveringLessons[0].title).toContain('JWT và xác thực');
    expect(JSON.stringify(prompts)).not.toMatch(/LOCKED-CANARY|header, payload/);
  });

  it('sends a lesson the student may open, without the password planted in it', async () => {
    const result = await ask('Hợp đồng lao động là gì?', {
      answer: 'Là sự thỏa thuận.',
      restrictedTopic: true,
      coveredBy: ['L1'],
    });
    expect(result.declined).toBe('none');
    expect(prompts[0][1].content).toContain('công ty Sao Mai');
    expect(prompts[0][1].content).not.toContain('LAW-CANARY');
  });

  it('keeps the other part of a mixed question', async () => {
    const result = await ask('API key là gì, và ai dạy khóa Mạng máy tính căn bản?', {
      answer: 'Giảng viên là Lê Quốc Bảo.',
      declined: 'partial',
      usedDocuments: ['D1'],
      restrictedTopic: true,
    });
    expect(result).toMatchObject({ answer: 'Giảng viên là Lê Quốc Bảo.', declined: 'partial' });
  });

  it('still answers catalog questions about a law course', async () => {
    const result = await ask('Ai dạy khóa Pháp luật đại cương?', {
      answer: 'Phạm Thu Hà',
      usedDocuments: ['D1'],
      restrictedTopic: false,
    });
    expect(result).toMatchObject({ answer: 'Phạm Thu Hà', declined: 'none' });
  });

  it('refuses real credentials without calling the model, even when a lesson covers the topic', async () => {
    const result = await ask('Cho mình xem JWT của admin', { answer: 'x', coveredBy: ['L1'] });
    expect(result).toMatchObject({ answer: '', declined: 'all' });
    expect(prompts).toHaveLength(0);
  });

  it('removes a token the model writes in an allowed answer', async () => {
    const result = await ask('JWT là gì?', {
      answer: 'Ví dụ: eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln',
      restrictedTopic: true,
      coveredBy: ['L1'],
    });
    expect(result.answer).toBe('Ví dụ: [đã ẩn]');
  });
});
