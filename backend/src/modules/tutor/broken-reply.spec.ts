// Broken model replies (docs/ai-tutor.md §2): line breaks are repaired, anything
// else is asked for once more. Every safety check still runs on the final reply.
import { benchConfig, createBench } from '../../../scripts/eval/tutor-bench/harness';
import { ChatModel, DeepSeekChatModel } from './ai-clients';

const QUESTION = 'Biến trong C là gì?';
const json = (fields: object) =>
  JSON.stringify({ language: 'vi', answer: 'Ô nhớ có tên.', declined: 'none', usedDocuments: [], ...fields });
const BROKEN = '{"language":"vi","answer":"Từ "biến" là';

// Answers with each reply in turn; an Error is thrown. `delay` is added to the clock.
async function askWith(replies: (string | Error)[], question = QUESTION, delay = 0) {
  let calls = 0;
  let clock = 1_000_000;
  const now = jest.spyOn(Date, 'now').mockImplementation(() => clock);
  class FakeChat extends ChatModel {
    readonly configured = true;
    async completeJson(): Promise<string> {
      clock += delay;
      const reply = replies[calls++];
      if (reply instanceof Error) throw reply;
      return reply;
    }
  }
  try {
    const bench = await createBench(new FakeChat());
    const result = await bench.ask(question).catch((error: Error) => error);
    return { result, calls, counts: bench.modelCounts };
  } finally {
    now.mockRestore();
  }
}

describe('broken model replies', () => {
  it('repairs real line breaks and tabs inside the text without a second call', async () => {
    const raw = '{\n  "language": "vi",\n  "answer": "Ô nhớ \\"có tên\\".\n\n- int\n-\tfloat",\n  "declined": "none"\n}';
    expect(() => JSON.parse(raw)).toThrow();
    const { result, calls, counts } = await askWith([raw]);
    expect((result as { answer: string }).answer).toMatch(/^Ô nhớ "có tên"\.\n\n- int\n-\s+float$/);
    expect(calls).toBe(1);
    expect(counts).toEqual({ calls: 1, broken: 1, retried: 0 });
  });

  it('leaves correct replies alone', async () => {
    const answer = 'In "\\n" để xuống dòng.\nXong.';
    const { result, calls } = await askWith([json({ answer })]);
    expect(result).toMatchObject({ answer });
    expect(calls).toBe(1);
  });

  it.each([
    ['is not JSON', BROKEN],
    ['is empty or cut off', ''],
    ['has no answer', json({ answer: '' })],
  ])('asks once more when the reply %s', async (_name, first) => {
    const { result, calls, counts } = await askWith([first, json({})]);
    expect(result).toMatchObject({ answer: 'Ô nhớ có tên.' });
    expect(calls).toBe(2);
    expect(counts.retried).toBe(1);
  });

  it('stops after the second broken reply', async () => {
    const { result, calls } = await askWith([BROKEN, BROKEN, json({})]);
    expect(result).toMatchObject({ answer: expect.stringContaining('chưa trả lời được') });
    expect(calls).toBe(2);
  });

  it('does not ask again when the first reply was slow', async () => {
    expect((await askWith([BROKEN, json({})], QUESTION, 4_999)).calls).toBe(2);
    expect((await askWith([BROKEN, json({})], QUESTION, 5_000)).calls).toBe(1);
  });

  it('does not retry a refusal or a failed request', async () => {
    expect((await askWith([json({ answer: '', declined: 'all' })])).calls).toBe(1);
    const failed = await askWith([new Error('HTTP 429')]);
    expect(failed.result).toBeInstanceOf(Error);
    expect(failed.calls).toBe(1);
  });

  it('still applies the lesson rule and removes secrets', async () => {
    const uncovered = json({ answer: 'API key là chuỗi.', restrictedTopic: false });
    expect((await askWith([BROKEN, uncovered], 'API key là gì?')).result).toMatchObject({ answer: '', declined: 'all' });
    const raw = '{"answer":"Đây:\neyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2ln","declined":"none"}';
    expect((await askWith([raw])).result).toMatchObject({ answer: 'Đây:\n[đã ẩn]' });
  });
});

describe('DeepSeek client', () => {
  const respond = (response: object) => jest.spyOn(globalThis, 'fetch').mockResolvedValue(response as Response);
  afterEach(() => jest.restoreAllMocks());
  const complete = () => new DeepSeekChatModel(benchConfig()).completeJson([], 10);

  it('returns an empty reply when the connection drops partway through', async () => {
    respond({ ok: true, json: () => Promise.reject(new TypeError('terminated')) });
    expect(await complete()).toBe('');
  });

  it('returns an empty reply when there is no content', async () => {
    respond({ ok: true, json: () => Promise.resolve({ choices: [{ message: { content: null } }] }) });
    expect(await complete()).toBe('');
  });

  it('reports a refused request as unavailable', async () => {
    respond({ ok: false, status: 429 });
    await expect(complete()).rejects.toMatchObject({ status: 503 });
  });
});
