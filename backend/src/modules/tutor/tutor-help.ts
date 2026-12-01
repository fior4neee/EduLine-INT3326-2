// How to use the website, written by us from frontend/src. Text in "double
// quotes" must be exactly what the website shows: tutor-bench.spec.ts checks it,
// so a renamed button fails a test. Describe only what students can do today.
export interface HelpTopic {
  key: string;
  title: string;
  content: string;
}

export const HELP_TOPICS: HelpTopic[] = [
  {
    key: 'enroll',
    title: 'Cách đăng ký khóa học',
    content: `Đăng ký khóa học trên EduLine hoàn toàn miễn phí, không mất tiền. Cần đăng nhập bằng tài khoản học viên.
1. Bấm "Khóa học" trên thanh menu, tìm khóa học rồi bấm vào khóa đó để mở trang khóa học.
2. Nếu chưa đăng nhập, bấm "Đăng nhập để đăng ký".
3. Nếu khóa học có mật khẩu (nhãn "Có mật khẩu"), nhập vào ô "Mật khẩu khóa học". Mật khẩu này do giảng viên cung cấp.
4. Chọn có nhận thông báo hay không ở ô "Nhận thông báo từ khóa học này".
5. Bấm "Đăng ký học miễn phí". Khóa học sẽ có trong "Khóa học của tôi".
Không đăng ký được khi khóa chưa mở hoặc đã hết hạn đăng ký, hoặc khi chưa hoàn thành khóa tiên quyết (ghi ở mục "Cần hoàn thành trước").`,
  },
  {
    key: 'find-course',
    title: 'Cách tìm khóa học và học thử',
    content: `Tìm khóa học:
1. Bấm "Khóa học" trên thanh menu.
2. Nhập tên khóa học vào ô "Tìm theo tên hoặc mô tả…" rồi nhấn Enter. Ô này không tìm theo tên giảng viên.
3. Có thể lọc theo trình độ ở ô "Mọi cấp độ" ("Tiểu học", "THCS", "THPT", "Đại học"), và sắp xếp theo "Mới nhất" hoặc "Theo tên A–Z".
4. Bấm vào một khóa học để mở trang khóa học.
Học thử trước khi đăng ký: trên trang khóa học, trong phần "Nội dung khóa học", bấm vào bài có nhãn "Học thử". Không phải khóa nào cũng có bài này. Bài có biểu tượng ổ khóa chỉ mở sau khi đăng ký. Tiến độ học thử không được lưu.`,
  },
  {
    key: 'my-courses',
    title: 'Khóa học của tôi, học tiếp và xem lại bài',
    content: `Xem các khóa đã đăng ký: bấm "Khóa học của tôi" trên thanh menu.
Học tiếp:
1. Bấm "Khóa học của tôi" trên thanh menu.
2. Bấm vào khóa học để mở trang khóa học.
3. Bấm "Tiếp tục học" (nếu chưa hoàn thành bài nào thì nút là "Bắt đầu học").
Xem lại sau khi hoàn thành khóa học: mở khóa học trong "Khóa học của tôi" rồi bấm "Xem lại bài học". Tiến độ lúc này không thay đổi nữa.`,
  },
  {
    key: 'drop',
    title: 'Cách hủy đăng ký và đăng ký lại khóa học',
    content: `Hủy đăng ký (chỉ khi khóa học đang ở trạng thái "Đang học"):
1. Bấm "Khóa học của tôi" trên thanh menu.
2. Bấm vào khóa học để mở trang khóa học.
3. Bấm "Hủy đăng ký", rồi bấm "Hủy đăng ký" lần nữa để xác nhận.
Khóa đã hoàn thành hoặc bị đình chỉ thì không hủy được. Khóa đã hủy không còn trong "Khóa học của tôi".
Đăng ký lại khóa đã hủy:
1. Bấm "Khóa học" trên thanh menu, tìm khóa đó rồi bấm vào để mở trang khóa học.
2. Nếu khóa có mật khẩu, nhập lại vào ô "Mật khẩu khóa học".
3. Bấm "Đăng ký lại". Các điều kiện đăng ký được kiểm tra lại như lần đầu.`,
  },
  {
    key: 'progress',
    title: 'Tiến độ học và hoàn thành khóa học',
    content: `Bài video hoàn thành khi xem ít nhất 90%. Bài đọc và tài liệu hoàn thành khi mở bài học và bấm "Đánh dấu hoàn thành" bên dưới nội dung. Bài kiểm tra hoàn thành khi làm đạt điểm yêu cầu. Bài tập hoàn thành khi nộp bài.
Khóa học hoàn thành khi mọi bài học đã hoàn thành. Phần trăm hoàn thành hiện ở "Khóa học của tôi" và trên trang khóa học.`,
  },
  {
    key: 'quizzes',
    title: 'Cách làm bài kiểm tra trong bài học',
    content: `1. Mở bài học có bài kiểm tra trong khóa đang học.
2. Bấm "Bắt đầu làm bài". Nếu đang làm dở, nút là "Tiếp tục làm bài".
3. Chọn câu trả lời. Câu trả lời được lưu tự động.
4. Bấm "Nộp bài" để nộp và xem điểm. Bài có giới hạn thời gian sẽ tự nộp khi hết giờ.
Làm lại: mở lại bài kiểm tra đó và bấm "Làm lại". Giảng viên có thể giới hạn số lượt làm. Hết lượt thì không làm lại được.`,
  },
  {
    key: 'final-quiz',
    title: 'Cách làm quiz tổng kết khóa học',
    content: `Chỉ làm được sau khi hoàn thành mọi bài học của khóa, và khi giảng viên đã tạo quiz tổng kết.
1. Bấm "Khóa học của tôi" trên thanh menu.
2. Bấm vào khóa học đã hoàn thành để mở trang khóa học.
3. Bấm "Làm quiz tổng kết".
4. Bấm "Bắt đầu làm quiz" (từ lần thứ hai, nút là "Làm lại quiz").
5. Chọn câu trả lời rồi bấm "Nộp bài".
Giảng viên có thể giới hạn số lượt làm.`,
  },
  {
    key: 'assignments',
    title: 'Cách nộp bài tập, xem điểm và nhận xét',
    content: `Nộp bài dạng văn bản:
1. Mở bài học có bài tập trong khóa đang học.
2. Nhập bài vào ô "Nhập bài làm…".
3. Bấm "Nộp bài".
Trang web chưa hỗ trợ nộp bài bằng tệp (như Word, PDF): chức năng này sẽ có trong bản cập nhật tới. Nếu bài tập chỉ nhận tệp, hãy hỏi giảng viên.
Nộp lại: khi bài chưa được chấm và còn nhận bài, nhập bài mới rồi bấm "Nộp lại". Bài mới thay bài cũ. Bài đã chấm thì không nộp lại được.
Nộp muộn: chỉ nộp được nếu giảng viên cho phép, và bài được đánh dấu "Nộp muộn".
Xem điểm và nhận xét: mở lại bài học có bài tập đó và xem khung "Bài nộp".
Trao đổi riêng với giảng viên về bài đã nộp: trong khung "Bài nộp", tìm phần "Bình luận", nhập vào ô "Viết bình luận…" rồi bấm nút gửi. Phần này chỉ có sau khi nộp bài.`,
  },
  {
    key: 'dashboard',
    title: 'Bảng điều khiển và bài tập sắp đến hạn',
    content: `Xem bài tập sắp đến hạn:
1. Bấm "Bảng điều khiển" trên thanh menu.
2. Xem phần "Bài tập sắp đến hạn": tối đa 5 bài chưa nộp có hạn trong 7 ngày tới. Bấm vào một bài để mở bài tập đó.
Bảng điều khiển còn có số khóa đang học và đã hoàn thành, tiến độ trung bình, các khóa đang học và gợi ý khóa học.`,
  },
  {
    key: 'notifications',
    title: 'Cách xem, đọc và xóa thông báo',
    content: `Xem tất cả thông báo:
1. Bấm biểu tượng chuông "Thông báo" trên thanh menu. Các thông báo mới nhất sẽ hiện ra.
2. Bấm "Mở hộp thư" để xem tất cả.
Trong hộp thư có thể lọc theo "Tất cả", "Chưa đọc", "Bài tập", "Khóa học" hoặc "Hệ thống".
Đánh dấu đã đọc: bấm vào một thông báo để đọc nó, hoặc bấm "Đánh dấu tất cả đã đọc" trong hộp thư. Muốn đổi lại, mở thông báo rồi bấm "Đánh dấu chưa đọc".
Xóa một thông báo: trong hộp thư, bấm vào thông báo đó, bấm biểu tượng thùng rác rồi bấm "Xóa" để xác nhận. Không thể hoàn tác.`,
  },
  {
    key: 'mute',
    title: 'Cách tắt hoặc bật thông báo của một khóa học',
    content: `1. Bấm "Khóa học của tôi" trên thanh menu.
2. Bấm vào khóa học để mở trang khóa học.
3. Bấm nút "Đang nhận thông báo khóa học". Nút đổi thành "Đã tắt thông báo khóa học" là đã tắt. Bấm lại để bật.
Tắt thông báo chỉ áp dụng cho bài tập mới và nhắc hạn nộp. Điểm và tin nhắn riêng luôn được gửi.`,
  },
  {
    key: 'account',
    title: 'Tạo tài khoản, đăng nhập, đăng xuất và menu trên điện thoại',
    content: `Tạo tài khoản:
1. Bấm "Đăng ký" trên thanh menu.
2. Điền họ, tên, tên đăng nhập, email, vai trò và mật khẩu theo yêu cầu trên trang.
3. Bấm "Tạo tài khoản". Tài khoản được đăng nhập ngay.
Đăng nhập: bấm "Đăng nhập" trên thanh menu, nhập tên đăng nhập hoặc email và mật khẩu, rồi bấm "Đăng nhập".
Xem thông tin tài khoản: bấm vào tên của bạn trên thanh menu để mở "Tài khoản của tôi".
Đăng xuất: bấm biểu tượng "Đăng xuất" trên thanh menu, hoặc nút "Đăng xuất" trong "Tài khoản của tôi".
Trên điện thoại: bấm nút ba gạch ở góc trên bên phải để mở menu. Trang tài khoản nằm ở nút "Tài khoản" có tên của bạn.`,
  },
  {
    key: 'instructor-request',
    title: 'Cách xin trở thành giảng viên',
    content: `Nếu đã có tài khoản học viên:
1. Bấm vào tên của bạn trên thanh menu để mở "Tài khoản của tôi".
2. Bấm "Gửi yêu cầu trở thành giảng viên".
3. Chờ Admin duyệt. Bấm "Kiểm tra lại" để xem trạng thái mới.
Nếu bị từ chối: mở "Tài khoản của tôi" và bấm "Gửi lại yêu cầu".
Nếu chưa có tài khoản: khi tạo tài khoản, chọn vai trò "Giảng viên (Instructor)". Trong lúc chờ Admin duyệt, bạn vẫn dùng được các chức năng của học viên.`,
  },
];
