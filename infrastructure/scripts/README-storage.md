# Storage runbook (M6)

Phạm vi: mục 6.1 và phần triển khai code 6.2 trong [cloud-data-plan.md](../../backend/docs/cloud-data-plan.md), theo [Storage, CDN and IAM Design](../../backend/docs/storage-cdn-iam.md). Tài liệu này bổ sung cho [Infrastructure README](../README.md) và [kế hoạch edge của M5](../edge/README.md); không thay thế quy trình deploy của M1.

## 1. Trạng thái bàn giao (15/11/2026, UTC+7)

| Hạng mục | Trạng thái / bằng chứng |
|---|---|
| `eduline-media`, `eduline-submissions` | Đã tạo tại `asia-southeast1`, STANDARD, UBLA bật, public access prevention enforced. `storage-provision.ps1 -Phase Verify` đã trả đúng metadata. |
| IAM | Cả hai bucket có `roles/storage.objectAdmin` cho `sa-api`; SA có `roles/iam.serviceAccountTokenCreator` trên chính nó. Binding cấp project trực tiếp của SA được kiểm tra là `roles/cloudsql.client`. Các binding legacy theo Owner/Editor/Viewer vẫn giữ nguyên; chưa phải kiểm tra toàn bộ quyền kế thừa. |
| CORS | Đã áp dụng cho `http://localhost:5173` trên cả hai bucket; PUT/GET/HEAD, Content-Type và hai header upload bên dưới. |
| Driver GCS + ký CDN | Đã triển khai code và kiểm thử mock: 32/32 test driver, 58/58 unit test backend, typecheck và build pass tại checkpoint `74572f80` (theo kết quả chạy local của M6). Kiểm thử lại sau khi đồng bộ develop. |
| Quyền runtime | Chưa nghiệm thu. Lệnh đọc bucket bằng impersonation từ tài khoản M6 bị từ chối ở `iam.serviceAccounts.getAccessToken`, chưa tới bước kiểm tra Storage. |
| CDN media | Chưa có backend bucket media, route và key thật. Terraform edge tại `402b31be` quản lý bucket web công khai; `/media/*` đang bị chuyển tới route không tồn tại. |
| Deploy | Chưa deploy code M6 lên Cloud Run; chưa kiểm thử API/GCS/CDN end-to-end, chưa cập nhật dữ liệu bài học/bài nộp trên Cloud SQL. |

## 2. Kiến trúc và quyền

Project `gen-lang-client-0192726533`, project number `1050071283478`, runtime `sa-api@gen-lang-client-0192726533.iam.gserviceaccount.com`.

- Media: `gs://eduline-media/`, object key do server sinh theo `courses/{courseId}/lessons/{lessonId}/{uuid}.{ext}`; tải qua Cloud CDN signed URL khi có hạ tầng media.
- Submission: `gs://eduline-submissions/`, key `assignments/{assignmentId}/{userId}/{uuid}.{ext}`; tải trực tiếp qua GCS V4 signed GET với attachment, không đi qua CDN.
- Không tạo JSON service-account key, không cấp quyền Storage Admin cấp project cho runtime. `iamcredentials.googleapis.com` đã được xác nhận bật.
- Bucket web của M5 và bucket Cloud Run source không thuộc script này. Soft delete của hai bucket M6 đang giữ mặc định 7 ngày; thay đổi chính sách/chi phí cần M1 duyệt.

## 3. Script provision (PowerShell, từ root repository)

Cần gcloud CLI, đăng nhập tài khoản được M1 cho phép, project đúng. Script kiểm tra project number, region và cấu hình private; dừng khi gặp lỗi. Các phase ghi vào Cloud cần M1 duyệt trước và nhập `YES`.

```powershell
gcloud config get-value project
.\infrastructure\scripts\storage-provision.ps1 -Phase Plan
.\infrastructure\scripts\storage-provision.ps1 -Phase Verify
```

`Plan` và `Verify` chỉ đọc. Hai bucket đã được tạo và cấu hình, không cần chạy lại các phase ghi chỉ để demo. Nếu phải dựng môi trường từ đầu theo phê duyệt của M1, dùng `-Phase Create` rồi `-Phase Configure` và `-Phase Verify`. `Configure` **thay thế toàn bộ cấu hình CORS** bằng `storage-cors.json`; đối chiếu origin mới trước khi chạy lại, tránh ghi đè cấu hình của nhóm. Script không triển khai Cloud Run, không bật DB, không tạo CDN, không xóa bucket.

## 4. Cấu hình backend

Xem `backend/.env.example`; local mặc định dùng `STORAGE_DRIVER=local`, production mặc định `gcs` nếu không chỉ định. Không commit `.env` thật.

| Biến | Giá trị / ý nghĩa |
|---|---|
| `STORAGE_DRIVER` | `local` (dev) hoặc `gcs` (Cloud) |
| `STORAGE_MEDIA_BUCKET` | `eduline-media` |
| `STORAGE_SUBMISSIONS_BUCKET` | `eduline-submissions` |
| `CDN_MEDIA_BASE_URL` | HTTPS endpoint bao gồm route media (ví dụ `https://example.invalid/media`, chỉ minh họa) |
| `CDN_SIGNING_KEY_NAME` | Tên signing key đã đăng ký trên media backend bucket |
| `CDN_SIGNING_KEY` | Secret base64url của khóa 128-bit, inject từ Secret Manager; không ghi giá trị vào Git/log/Terraform state |

Cả ba biến CDN có thể để trống cho rollout từng bước: upload GCS và download submission vẫn dùng GCS, media download trả `null`; không fallback sang URL GCS trực tiếp. Cấu hình CDN một phần hoặc không hợp lệ bị từ chối khi dùng GCS. Không bật cấu hình production hoặc deploy khi M1 chưa duyệt.

## 5. Hợp đồng upload/download

API cấp signed PUT V4 (15 phút) và trả `UploadTarget.headers`. Client phải gửi **đầy đủ và đúng giá trị** các header trong response khi PUT: `Content-Type`, `x-goog-if-generation-match: 0`, `x-goog-content-length-range: 1,<maxBytes>`. Điều kiện generation ngăn ghi đè object đang tồn tại, không bảo đảm URL chỉ được dùng đúng một lần nếu object bị xóa. Kiểm tra metadata/size và file signature ở luồng media `/complete` vẫn giữ nguyên. Submission cần phối hợp M2 để nghiệm thu xác thực nội dung và quyền truy cập.

TTL tải: video 7200 giây, resource 600 giây, submission 300 giây. Không lưu signed URL trong DB hoặc ghi signed URL/token/secret vào log hoặc bằng chứng. Driver xử lý 404 và lỗi đọc range rỗng; lỗi SDK được giới hạn thông tin để tránh log URL/credential thô.

S07 trong thiết kế cũ mong `/complete` trả 422 cho file quá lớn. Header giới hạn mới dự kiến từ chối ngay ở GCS (HTTP 400); cần kiểm thử thực tế và M1 thống nhất tiêu chí cập nhật, không bỏ kiểm tra `/complete`. Ghi đè object dự kiến HTTP 412. CORS hiện chỉ có localhost; phối hợp M4 về headers và thêm chính xác HTTPS origin thật sau khi được duyệt.

## 6. Kiểm thử local và điều kiện nghiệm thu Cloud

```powershell
cd backend
npm ci --no-audit --no-fund
npm run prisma:generate
npm run typecheck
npm test -- --runInBand --runTestsByPath src/common/storage/gcs-storage.driver.spec.ts
npm test -- --runInBand
npm run build
```

Các test unit dùng mock, không yêu cầu Cloud SQL hoặc quyền GCP. Không chạy `test:int`, seed hoặc migration trên DB chung để kiểm thử Storage.

Các mục còn lại:

- M1 duyệt phương án runtime test: impersonation tạm trên riêng `sa-api` hoặc kiểm thử trong môi trường runtime được duyệt. Không tự cấp thêm quyền cho tài khoản cá nhân. Nếu dùng impersonation, thu hồi quyền tạm sau test.
- Smoke test với object tổng hợp/key riêng: signed PUT/GET, metadata, range, giới hạn size, chống ghi đè, GET ẩn danh bị từ chối, xóa đúng object test, CORS preflight và kiểm tra quyền ngoài phạm vi. Không dùng dữ liệu thật hoặc in URL đã ký. Kết quả mock không thay thế kết quả GCS thật.
- M5 + M1 cấu hình media backend bucket, HTTPS route `/media/*` ánh xạ chính xác `courses/...`, đăng ký signing key, quyền `storage.objectViewer` cho CDN fill SA chỉ trên media, secret `cdn-signing-key` và `secretAccessor` cho `sa-api` trên secret đó. Kiểm thử CDN đúng chữ ký, sai path, hết hạn và playback/seek.
- M1 duyệt deploy; M6/M2/M4 nghiệm thu luồng upload/complete và quyền tải file, rồi mới làm dữ liệu demo 6.3 và nghiệm thu 6.4. Theo dõi checklist S01–S10 trong thiết kế; S06 (ingress) thuộc M5. Migration 7.3 là nhiệm vụ riêng.
