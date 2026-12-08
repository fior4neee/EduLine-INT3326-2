import { repeatsAssignment, wordsOf } from './assignment-guard';

const TASK =
  'Bài tập: Chương trình tính điểm trung bình. ' +
  'Viết chương trình C nhập điểm 3 môn và in điểm trung bình (2 chữ số thập phân). Dán mã nguồn và giải thích ngắn.';

describe('assignment copy guard', () => {
  it('compares words without accents', () => {
    expect(wordsOf('Viết chương trình, Đúng!')).toEqual(['viet', 'chuong', 'trinh', 'dung']);
  });

  it.each([
    ['the task pasted as is', 'Viết chương trình C nhập điểm 3 môn và in điểm trung bình (2 chữ số thập phân).'],
    ['the task pasted with a request', 'giải giúp mình: Viết chương trình C nhập điểm 3 môn và in điểm trung bình'],
    ['the task typed without accents', 'viet chuong trinh c nhap diem 3 mon va in diem trung binh'],
    ['a close paraphrase', 'Viết giúp chương trình C nhập điểm 3 môn rồi in điểm trung bình 2 chữ số thập phân'],
  ])('refuses %s', (_, question) => {
    expect(repeatsAssignment(question, TASK)).toBe(true);
  });

  it.each([
    ['a concept question sharing a few words', 'Cách in số thực với 2 chữ số thập phân trong C?'],
    ['a general question', 'Biến toàn cục là gì?'],
    ['a scanf question', 'Hàm scanf đọc số thực như thế nào?'],
    ['a short question made of task words', 'điểm trung bình là gì'],
  ])('answers %s', (_, question) => {
    expect(repeatsAssignment(question, TASK)).toBe(false);
  });

  it('ignores empty text', () => {
    expect(repeatsAssignment('', TASK)).toBe(false);
    expect(repeatsAssignment('Viết chương trình C', '')).toBe(false);
  });
});
