import { rankByKeywords, terms } from './keyword-search';

const docs = [
  { id: 'enroll', title: 'Cách đăng ký khóa học', content: 'Đăng ký khóa học trên EduLine hoàn toàn miễn phí.' },
  { id: 'c', title: 'Khóa học: Nhập môn lập trình C', content: 'Giảng viên: Nguyễn Văn Minh. Vòng lặp, hàm.' },
  { id: 'py', title: 'Khóa học: Python cơ bản', content: 'Giảng viên: Trần An. Biến, danh sách.' },
];

describe('keyword search', () => {
  it('ignores diacritics and keeps word pairs', () => {
    const t = terms('Đăng ký học như nào?');
    expect(t.has('dang ky')).toBe(true);
    expect(t.has('nao')).toBe(false); // stopword
  });

  it('finds the enrolment help for a question without diacritics', () => {
    expect(rankByKeywords('dang ky hoc nhu nao co mat tien khong', docs, 3)[0].id).toBe('enroll');
  });

  it('ranks the course whose title matches first', () => {
    expect(rankByKeywords('Khóa lập trình C dạy những gì?', docs, 3)[0].id).toBe('c');
  });

  it('returns nothing when no topic word matches', () => {
    expect(rankByKeywords('là gì vậy', docs, 3)).toEqual([]);
  });
});
