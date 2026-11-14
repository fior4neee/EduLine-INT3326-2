# Kế hoạch HTTPS, Cloud CDN và Cloud Armor cho EduLine

**Bản kế hoạch HTTPS trước triển khai.** Phiên lab được duyệt sau đó dùng IPv4 và cổng 80, cùng hai fixture công khai. Xem [quy trình HTTP, thu bằng chứng và teardown](http-lab.md). Trạng thái dưới đây là kết quả khảo sát ban đầu.

**Chờ phê duyệt.** Khảo sát khoảng 13:20–13:25 ngày 14/11/2026 (UTC+7), nhánh `develop` tại `61c45243`, project `gen-lang-client-0192726533`, region `asia-southeast1`. Nhóm chưa có domain. Bước kế tiếp có thể duyệt riêng là bật Compute Engine API và kiểm kê lại. Nên chờ có subdomain mới và lịch demo trước khi tạo các tài nguyên tính phí.

## Kết quả khảo sát chỉ đọc

| Thành phần | Quan sát trong project | Ý nghĩa triển khai |
|---|---|---|
| Billing và API | Project `ACTIVE`, billing liên kết. Run, SQL Admin, IAM, IAM Credentials, Secret Manager, Pub/Sub, Scheduler, Logging và Service Usage đã bật. Storage liệt kê bucket thành công. | Billing liên kết chưa xác nhận số credit hay budget 50/80/100%. Liêm kiểm tra budget trước khi tạo tài nguyên tính phí. |
| API | Cloud Run `api-00003-mjx` nhận 100% traffic tại `https://api-ziqtauotba-as.a.run.app`, ingress `all`, `allUsers` có `roles/run.invoker`, runtime `sa-api`. | Mắc LB song song với URL hiện tại. JWT/RBAC vẫn do ứng dụng xử lý. |
| Worker và Pub/Sub | `worker-00001-l52` nhận 100%, ingress `all`, chỉ `sa-pubsub-push` có binding invoker trên service. Topic `notifications` → subscription `notifications-worker` → `https://worker-ziqtauotba-as.a.run.app/pubsub/notifications`, OIDC audience là URL gốc của worker. Ack 60 giây, tối đa 5 lần chuyển `notifications-dlq`, có `notifications-dlq-sub`. | Worker riêng tư qua IAM. Đường push, audience, retry và DLQ nằm ngoài cấu hình edge. |
| Scheduler | `outbox-flush` mỗi phút và `assignment-reminders` mỗi 15 phút, cùng **PAUSED**, múi giờ `Asia/Ho_Chi_Minh`. Cả hai POST tới URL mặc định của API trong cùng project, lần lượt tại `/api/v1/internal/outbox/flush` và `/api/v1/internal/jobs/assignment-reminders`. | Đọc bằng GET Scheduler với field mask phía server chỉ lấy name/state/schedule/timeZone/httpMethod/uri. Giữ header hiện có. |
| Cloud SQL | `eduline-db` ở Singapore, **STOPPED**, activation policy `NEVER`. | Endpoint health thực hiện `SELECT 1`. Chờ buổi demo có DB chạy để đo baseline và nghiệm thu; không dùng tình trạng hiện tại để kết luận LB lỗi. |
| Storage | Bucket duy nhất được liệt kê là `run-sources-gen-lang-client-0192726533-asia-southeast1` (UBLA). Project thiếu bucket web, media và submissions theo thiết kế. | Tạo riêng bucket build web công khai. Bucket source chứa mã build, không dùng làm origin. |
| LB, CDN, Armor | `compute.googleapis.com` không có trong danh sách enabled. Lệnh liệt kê global forwarding rules trả `403 SERVICE_DISABLED`. | Chưa xác minh được IP, NEG, backend service/bucket, CDN, URL map, proxy, certificate, forwarding rule hay policy. Kiểm kê lại ngay sau khi bật API, trước khi tạo bất cứ tài nguyên edge nào. |
| Domain và DNS | Chủ dự án xác nhận chưa có domain. Cloud DNS và Certificate Manager API chưa bật. | Cần một hostname công khai do nhóm kiểm soát. Có thể xin subdomain của trường/nhóm hoặc đăng ký domain. DNS có thể đặt ở nhà cung cấp hiện hữu. |

Các lệnh chính có thể chạy lại từ PowerShell. Mỗi truy vấn chỉ in metadata cần thiết. Với Scheduler, tránh dump job, header, body hoặc log HTTP; nếu cần xác minh lại, sử dụng `GET https://cloudscheduler.googleapis.com/v1/projects/PROJECT/locations/REGION/jobs` với tham số `fields=nextPageToken,jobs(name,state,schedule,timeZone,httpTarget(httpMethod,uri))` ngay trên server, qua client đã xác thực; chỉ hiển thị host/path của URI.

```powershell
$p = 'gen-lang-client-0192726533'
$r = 'asia-southeast1'
$env:CLOUDSDK_CORE_DISABLE_PROMPTS = '1'
$env:CLOUDSDK_CORE_LOG_HTTP = 'false'
$env:CLOUDSDK_CORE_DISABLE_FILE_LOGGING = 'true'
gcloud services list --enabled --project=$p --format='value(config.name)'
gcloud run services list --project=$p --region=$r --format="table(metadata.name,metadata.annotations.'run.googleapis.com/ingress',status.latestReadyRevisionName,status.url)"
gcloud run services get-iam-policy worker --project=$p --region=$r --flatten='bindings[].members' --filter='bindings.role=roles/run.invoker' --format='table(bindings.members)'
gcloud pubsub subscriptions list --project=$p --format='table(name.basename(),topic.basename(),pushConfig.oidcToken.serviceAccountEmail,deadLetterPolicy.deadLetterTopic.basename())'
gcloud storage buckets list --project=$p --format='table(name,location)'
gcloud sql instances list --project=$p --format='table(name,region,state,settings.activationPolicy)'
```

Review tuần 8 ghi nhận SA có key dài hạn, quyền Owner/Editor rộng và budget chưa kiểm chứng. Nhánh này đã chuyển Cloud Build sang `sa-build`. Danh tính khảo sát hiện có các binding rộng ở project, gồm Editor, Project IAM Admin và Service Usage Admin. Quyền thực thi cần được đối chiếu với danh tính **thực sự dùng cho Terraform**. Việc thu hồi key hoặc thay role cũ do chủ sở hữu xử lý độc lập. [Review tuần 8](../../backend/docs/security-review-week8.md) · [Runbook demo C5](../README.md)

## Kiến trúc và quyền truy cập

| Đường vào | Đích và hành vi |
|---|---|
| HTTP :80, HTTPS :443 | Hai forwarding rule dùng chung global IPv4 Premium. HTTP chuyển tới HTTPS, giữ path/query. HTTPS kết thúc TLS tại Google với chứng chỉ Google-managed cho hostname mới và một URL map. |
| `/api`, `/api/*` | Backend service global `EXTERNAL_MANAGED` → serverless NEG tại Singapore → Cloud Run `api`. Giữ nguyên prefix, gồm `/api/v1`, Swagger `/api/docs` và tài nguyên đi kèm. **CDN tắt** với cả API, kể cả catalog có response phụ thuộc người dùng. Serverless NEG không dùng health check Compute, VM, proxy-only subnet hoặc firewall rule mới. |
| `/api/v1/internal[/…]`, `/media[/…]` trên LB | URL map ưu tiên ánh xạ hai namespace tới đường dẫn chưa đăng ký ở API (404). Hai job hiện hữu tiếp tục gọi trực tiếp controller trên `run.app`. Chưa có origin media nào ở URL map. |
| Web | Bucket Standard Singapore riêng `gen-lang-client-0192726533-eduline-web`, UBLA, chỉ chứa bản build Vite công khai. Backend bucket + Cloud CDN dùng cache header từ origin. File có hash cache 1 năm, ảnh tên cố định 5 phút, HTML đặt `no-store`. React Router cần tải lại trực tiếp deep link với HTTP 200. Một file JS thiếu phải trả lỗi thật. |
| Cloud Armor | Policy **backend** Standard gắn vào backend service API. Các rule WAF SQLi/XSS và throttle IP cho POST auth bắt đầu ở **preview**. Default allow. Chỉ chuyển từng rule sang enforce khi đối chiếu legitimate traffic, NAT của lớp học và log rule priority. Sau khi giới hạn ingress, request Internet tới API phải qua LB. |
| Web công khai và media riêng | Policy backend của API không bao phủ cache hit trên web. Web chỉ phục vụ file công khai; nếu cần lọc cả cache hit, dùng policy loại **edge** gắn riêng vào backend bucket và tính giá riêng. Worker, submission và bucket mã nguồn không phải backend của LB. |

Cloud Scheduler vẫn có thể gọi URL `run.app` mặc định của Cloud Run khi đổi ingress sang `internal-and-cloud-load-balancing` nếu cùng project hoặc perimeter hợp lệ. Giữ default URL hoạt động để hai job dùng đường này. Kiểm tra điều kiện đó bằng một lượt chạy thật cho mỗi job; đừng suy từ status của request xuất phát từ laptop. [Cloud Run ingress](https://docs.cloud.google.com/run/docs/securing/ingress) · [Serverless NEG](https://docs.cloud.google.com/load-balancing/docs/negs/serverless-neg-concepts) · [Phạm vi policy Cloud Armor](https://docs.cloud.google.com/armor/docs/security-policy-overview)

**Media riêng là một đợt sau.** GCS driver trong source hiện trả `501 STORAGE_NOT_CONFIGURED` khi upload và `null` cho download. Chỉ thêm backend bucket media sau khi M6 có driver hoạt động, bucket riêng với UBLA + public access prevention enforced, Secret Manager và quy trình quản lý khóa. Khi đó `/media/courses/…` cần ánh xạ đúng object key `courses/…`. API kiểm tra enrollment trước khi ký URL ngoài cho video ≥2 giờ/PDF 10 phút. CDN fill service account chỉ được đọc bucket media. Request thiếu chữ ký có thể tới origin nên origin phải chặn đọc ẩn danh. Submission ở bucket riêng, API cấp GCS V4 signed GET 5 phút và tải dưới dạng attachment. Không đưa key, token hay URL đã ký vào Git, Terraform state, CLI transcript hoặc bằng chứng test. [Thiết kế storage](../../backend/docs/storage-cdn-iam.md) · [GCS driver trong source](../../backend/src/common/storage/gcs-storage.driver.ts) · [Cloud CDN signed URLs](https://docs.cloud.google.com/cdn/docs/using-signed-urls)

### API, IAM và dependency

- **Kích hoạt.** Đợt 1 chỉ cần duyệt bật `compute.googleapis.com` cho LB, CDN và Armor Standard. Cloud Run và Cloud Storage đã truy vấn được. Chứng chỉ Compute Google-managed sử dụng Compute API. Chỉ cần `dns.googleapis.com` khi chọn Cloud DNS, `certificatemanager.googleapis.com` khi chọn Certificate Manager. API Cloud Billing Budget là tùy chọn nếu chủ billing muốn quản lý cảnh báo bằng API.
- **Người triển khai.** Quyền `serviceusage.services.enable` dành cho người duyệt bật API. Cho người lập kế hoạch quyền xem Compute, Run và metadata bucket. Cho người tạo edge các quyền trên IP global, forwarding rule, target proxy, URL map, SSL cert/policy, backend service/bucket và NEG regional; rà `roles/compute.loadBalancerAdmin` và phần quyền NEG còn thiếu. Cho người quản lý policy quyền tạo/sửa rule, `compute.securityPolicies.use` và quyền gắn policy `compute.backendServices.setSecurityPolicy`. Có thể tách người quản trị Armor với `roles/compute.securityAdmin`. Chỉ bổ sung đúng permission bị thiếu trên phạm vi project/tài nguyên liên quan. [LB IAM](https://docs.cloud.google.com/load-balancing/docs/access-control) · [Armor IAM](https://docs.cloud.google.com/armor/docs/configure-security-policies)
- **Storage, DNS và ingress.** Tạo bucket cần `storage.buckets.create` trên project. Gán `allUsers:roles/storage.objectViewer` chỉ trên **bucket web mới** cần quyền get/set IAM tại bucket. Người publish cần `storage.buckets.get` để xác minh project sở hữu và quyền đọc, tạo, ghi đè object trên bucket web. Nếu org policy chặn public access hoặc domain-restricted sharing, dừng phần web và thống nhất origin thay thế. Chủ DNS chỉ cần quyền sửa record của hostname. Người siết ingress cần `run.services.get/update` trên `api` và `iam.serviceAccounts.actAs` trên `sa-api` nếu quy trình yêu cầu. Worker và build SA giữ các quyền hiện có.
- **Danh tính và trạng thái Terraform.** Dùng ADC người dùng hoặc impersonation/WIF đã cấp quyền, không dùng JSON key. `gcloud` đọc được project không đảm bảo Terraform có ADC. Kiểm tra quota global IP, forwarding rules, backend, NEG, policy/rule và propagation sau khi bật Compute. Khi gặp 403, phân biệt `SERVICE_DISABLED`, IAM, org policy và billing/quota theo lỗi cụ thể; không grant Owner/Editor để tiếp tục.

## Ước tính chi phí

USD, 730 giờ/tháng, một hostname, IPv4, viewer tại APAC, Armor Standard; chưa trừ credit hoặc thuế. Chi phí dưới đây tăng thêm vào môi trường hiện tại.

| Khoản | Giả định và cách tính |
|---|---|
| Frontend LB | 1–5 global forwarding rule đầu tiên tính theo nhóm 0,025 USD/giờ = **18,25 USD/tháng**. Hai rule 80/443 nằm trong nhóm nếu project còn đủ chỗ. Các rule tiếp theo 0,01 USD/giờ/rule. IPv4 gắn forwarding rule không thu riêng; IP đã giữ nhưng chưa gắn có phí. [LB](https://cloud.google.com/load-balancing/pricing) · [IP](https://cloud.google.com/vpc/network-pricing) |
| Xử lý LB | Tại Singapore, khoảng 0,009 USD/GiB mỗi chiều trên số byte phải tính phí. Tính Internet egress API riêng theo đích. [SKU theo region](https://cloud.google.com/load-balancing/pricing-announce) |
| Armor Standard | Khoảng 5 USD/policy + 1 USD/rule/tháng, kể cả default, cộng 0,75 USD/triệu request áp dụng policy global. Rule ở preview vẫn cần dự trù. [Cloud Armor](https://cloud.google.com/armor/pricing) |
| CDN | Dưới 10 TiB/tháng tới APAC khoảng 0,09 USD/GiB cache transfer out, 0,02 USD/GiB fill nội vùng APAC, 0,0075 USD/10.000 GET/HEAD lookup. Áp dụng đúng trường hợp hit/miss và cacheable theo bảng giá. [Cloud CDN](https://cloud.google.com/cdn/pricing) |

Ví dụ với 1 policy, 4 rule (SQLi, XSS, throttle, default), 1 triệu API request, 100.000 CDN lookup, 10 GiB delivery, 1 GiB fill, tổng 2 GiB xử lý LB tính phí tại Singapore: **29,01 USD/tháng** = 18,25 + 5 + 4 + 0,75 + 0,075 + 0,90 + 0,02 + 0,018. Nếu thêm rule, cộng khoảng 1 USD/rule/tháng. Chi phí còn phụ thuộc dung lượng/operations GCS, logging, Internet egress, thời gian thực chạy Cloud Run/SQL, mua domain và DNS. Có thể dùng DNS hiện có; Cloud DNS tính từ khoảng 0,20 USD/zone/tháng cộng truy vấn. Tắt DB giữa buổi demo vẫn để lại phí cố định của edge. [Cloud DNS](https://cloud.google.com/dns/pricing)

## Trình tự triển khai để duyệt

1. **Cho phép bật Compute và kiểm kê lại.** Đây là phê duyệt độc lập, chưa bao gồm tạo LB. Người có quyền bật API rồi chạy [inspect-edge.ps1](../scripts/inspect-edge.ps1). Đối chiếu tất cả IP, backend, policy, rule, DNS và chứng chỉ hiện hữu với state. Nếu tên trùng, xác định chủ sở hữu và cấu hình; chỉ import đúng ID vào đúng state sau khi thống nhất. Nếu resource khác tên nhưng cùng chức năng, điều chỉnh cấu hình để dùng lại trước khi tạo.
2. **Chọn hostname và phiên demo.** Chờ nhóm kiểm soát một hostname công khai *mới*, access DNS, quyền IAM, quota và ngân sách. Nếu thay hostname đang phục vụ, cần kế hoạch riêng cho cert cấp trước bằng DNS authorization, TTL và revert; cách Compute-managed dưới đây dành cho hostname mới. Chốt nơi giữ hai state có khóa, riêng tư và ngoài OneDrive/Git. Dùng một người apply cho local state hoặc backend GCS riêng tư có versioning cho nhiều người. Không đặt state trong bucket web.
3. **Duyệt plan origins.** Thư mục [origins](origins/) tạo global IP, NEG, backend/API + Armor, bucket web, binding read công khai trên đúng bucket và backend bucket CDN. Không áp dụng nếu plan có xóa/thay tài nguyên đang chạy. Kiểm tra bucket đích thực sự dành cho public web, rồi build Vite với `VITE_API_BASE_URL=/api/v1` và chạy [publish-edge-web.ps1](../scripts/publish-edge-web.ps1) ở chế độ xem trước. Chỉ publish bản đã duyệt, assets trước, `index.html` sau; giữ bản build/index trước cho rollback.
4. **Duyệt plan frontend và xác minh TLS.** Thư mục [frontend](frontend/) dùng các origin trên, tạo URL maps, HTTP(S) proxies, chứng chỉ và rule 80/443. Chủ DNS tạo A cho hostname mới về IPv4 đã giữ. Kiểm tra từ public resolver, điều chỉnh AAAA sai trên chính hostname mới. Nếu có CAA, kiểm tra CA được phép. Chờ cert và tất cả domain status `ACTIVE`, xác minh TLS theo SNI/hostname. Trong lúc `PROVISIONING` tiếp tục dùng URL hiện tại. [Google-managed cert](https://docs.cloud.google.com/load-balancing/docs/ssl-certificates/google-managed-certs)
5. **Chạy song song và chuyển client.** Chạy bảng kiểm dưới đây khi demo đang hoạt động. Kiểm tra build public gọi cùng origin `/api/v1`; đổi cấu hình Vite cloud cho client local còn dùng URL cũ thành HTTPS LB + `/api/v1`. Kiểm tra `CORS_ORIGINS` vẫn cho phép origin local đã dùng, `FRONTEND_URL` đúng cho link email khi chuyển chính thức, và giới hạn theo IP qua proxy. Mọi thay đổi cấu hình runtime cần duyệt riêng. Thử WAF và throttle bằng dữ liệu kiểm thử vô hại, so preview và false positive; chỉ promote từng rule sau khi duyệt. Ghi nhận mức bảo vệ thực tế khi origin trực tiếp còn công khai.
6. **Ingress là quyết định cuối riêng.** Chỉ khi TLS, routing, RBAC, client, thông báo và cả hai job đạt baseline mới đề nghị đổi *riêng* ingress của `api` sang `internal-and-cloud-load-balancing`. Không tắt default URL. Dùng thay đổi tối thiểu, giữ service IAM/traffic split. Ngay sau đó chạy lại kiểm tra external/direct, LB, hai lượt job và push worker. Người vận hành duyệt việc mở DB/resume job nếu demo đang nghỉ và trả về trạng thái ban đầu sau buổi thử.
7. **Ghi biên bản sau mỗi đợt.** Ghi commit/plan đã duyệt, thời gian, tên tài nguyên, cert/ingress, mã HTTP, cache hit/miss, priority Armor, số job thành công, push 2xx và DLQ/backlog so baseline. Ghi cả kết quả lỗi và rollback vào runbook/review tuần 8. Không ghi access token, signed URL, email payload, header Scheduler, mật khẩu hoặc body đăng nhập.

### Chạy Terraform sau khi được duyệt

Riêng bước 1, lệnh cần phê duyệt là `gcloud services enable compute.googleapis.com --project=gen-lang-client-0192726533`. Việc kích hoạt có thể khởi tạo service agent do Google quản lý. Sau đó chạy `.\infrastructure\scripts\inspect-edge.ps1` (truyền `-GcloudPath` nếu CLI ngoài PATH). Exit 2 nghĩa là Compute API còn tắt. Nếu bị từ chối quyền đọc, xem danh mục liên quan là chưa xác minh và dừng trước khi tạo tài nguyên. [Compute service agents](https://docs.cloud.google.com/compute/docs/access/service-accounts)

Chạy từ gốc repo trong PowerShell. Dùng thư mục riêng của người vận hành, có kiểm soát truy cập, bên ngoài thư mục đồng bộ. Mỗi root dùng một state và một plan riêng. Việc dùng cùng state cho các lần chạy cho phép Terraform tái sử dụng ID tài nguyên và phát hiện drift. Nếu có state từ lần trước, dùng lại đường dẫn đã thống nhất.

```powershell
$stateDir = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'EduLine/terraform-edge'
New-Item -ItemType Directory -Force $stateDir | Out-Null
terraform -chdir=infrastructure/edge/origins init "-backend-config=path=$stateDir/origins.tfstate"
terraform -chdir=infrastructure/edge/origins validate
terraform -chdir=infrastructure/edge/origins plan -input=false "-out=$stateDir/origins.tfplan"
terraform -chdir=infrastructure/edge/origins show "$stateDir/origins.tfplan"
```

Sau khi duyệt **chính plan đã xem**, dùng `terraform -chdir=infrastructure/edge/origins apply "$stateDir/origins.tfplan"`. Chờ hoàn tất origins, kiểm tra IP, và xác minh danh tính sở hữu bucket trước khi publish. Trên máy build sạch, đặt `$env:VITE_API_BASE_URL='/api/v1'`, chạy `npm ci` và `npm run build` trong `frontend`. Từ gốc repo chạy `.\infrastructure\scripts\publish-edge-web.ps1` để xem manifest. Bản đầu dùng `-Publish -ExpectedIndexGeneration 0` khi được duyệt. Lần sau dùng generation hiện tại của index và giữ kín bản build trước để rollback.

Với root `frontend`, dùng trình tự `init → validate → plan → show → apply <saved-plan>` tương tự, thay hai đường dẫn state và plan bằng `frontend.tfstate` và `frontend.tfplan`. Cấp hostname thật bằng `$env:TF_VAR_hostname = $fqdn` sau khi chủ DNS xác nhận giá trị `$fqdn`. Dừng ở `show` để duyệt đợt frontend. Nếu apply lỗi giữa chừng, giữ state, kiểm kê và chạy **plan mới** trước khi thử lại. Với org policy chặn binding public hoặc tên bucket đã do project khác sở hữu, điều chỉnh thiết kế và duyệt lại plan trước khi tiếp tục.

## Tiêu chí kiểm thử và dừng

**Đã kiểm ở máy phát triển.** Script kiểm kê chạy trên project thật và dừng với exit 2 khi Compute API tắt. Các ca danh sách rỗng/nhiều tài nguyên đã chạy bằng mock trên Windows PowerShell 5.1. Đã build lại frontend từ 70 file đầu vào theo Git ở thư mục tạm với `VITE_API_BASE_URL=/api/v1`. Manifest publish chấp nhận 16 file (2 bundle có hash, 13 ảnh/icon và 1 HTML). Dùng CLI mô phỏng để kiểm tra trường hợp sai project, upload lỗi giữa chừng và cập nhật index theo generation. Các hàng dưới đây dành cho giai đoạn chạy trên GCP sau phê duyệt.

Terraform 1.13.5 và Google provider 7.46.2 đã chạy `fmt -check` và `validate` cho cả hai root. Ba phép thử với mock provider xác nhận cấu hình preview/NEG/cache, hai cổng dùng chung IPv4 với chính sách TLS/redirect và việc từ chối URL đầy đủ ở biến hostname. Đã đối chiếu đủ 16 route React với URL map trong source. Quyền apply, tính hợp lệ của URL map trên Compute API, việc cấp chứng chỉ và kết quả end-to-end còn phải kiểm tra trên cloud khi được duyệt.

| Phạm vi | Phép thử và tiêu chí đạt |
|---|---|
| Baseline | Trong cùng buổi demo, ghi trạng thái revision, health direct, p95/5xx, số push lỗi, backlog/DLQ, trạng thái và lần chạy thành công của hai job. Khi DB đang dừng hoặc job paused, ghi “chưa kiểm được” và chờ khung giờ vận hành. Không pull/ack subscription để khảo sát. |
| DNS/TLS/HTTP | A về IP đã giữ, HTTPS có chuỗi tin cậy, SAN khớp, HSTS; port 80 chuyển sang HTTPS đúng host/path/query với dữ liệu giả. Dùng `curl.exe --resolve "${fqdn}:443:$edgeIp" "https://$fqdn/api/v1/health"` sau khi cert đã cấp. |
| Routing và RBAC | Health LB và direct trả 200 JSON với `database=up` trước cutover. Swagger `/api/docs` tải được. `/api/v1/admin/users` lần lượt 401 (ẩn danh), 403 (student), 200 (admin fixture). API path sai giữ 404 của API. Đăng nhập/refresh hai tài khoản kiểm thử, kiểm `/users/me`, notifications và catalog đúng từng user. CDN tắt trên backend service; API response không có cache hit. |
| SPA và CDN | Truy cập trực tiếp `/`, `/login`, `/courses/<slug>` trả HTML 200; JS thật đúng content type, JS thiếu trả 404. Kiểm header cache của HTML, file hash và ảnh không hash. GET hai lần cùng file hash từ cùng địa điểm; xác nhận cache hit qua `httpRequest.cacheHit`, `response_from_cache` hoặc Age tăng; không kết luận chỉ từ độ trễ. |
| Cloud Armor | Preview với request bình thường của demo và ca thử tổng hợp, xem `previewSecurityPolicy` và priority trong mẫu log đã loại dữ liệu nhạy cảm. Sau khi duyệt enforce, xác nhận mẫu kiểm thử đã chọn bị 403 và throttle trả 429 theo rule; phân biệt với 429 do NestJS bằng `enforcedSecurityPolicy`. Một luồng login/nộp bài hợp lệ vẫn thành công. Nếu có false positive, đưa riêng rule đó về preview. |
| Scheduler và worker | Theo dõi tối thiểu một lượt tự nhiên của mỗi job (bao gồm chu kỳ 15 phút). Cùng project, URL mặc định, mã 2xx. Một bài tập demo → nộp text → chấm điểm → outbox → topic → worker push 2xx → đúng một thông báo logic mỗi event. So sánh DLQ/backlog với baseline. Worker gọi ẩn danh vẫn 403. Test dữ liệu ghi chỉ trong lớp/tài khoản demo đã duyệt. |
| Ingress | Trước đổi: ghi bằng chứng truy cập LB từ Internet hoạt động với cert hợp lệ. Sau đổi: từ mạng Internet độc lập, direct `run.app/api/v1/health` bị chặn (thường 404/403), cùng path qua LB vẫn 200, cả job và push tiếp tục thành công. Một 503 do DB dừng không chứng minh ingress đã chặn. |
| Media ở đợt M6 | Chỉ mở khi signed link hoạt động và `/media` ánh xạ đúng key. Test người đã/chưa ghi danh, link hết hạn, unsigned sau khi làm nóng cache, GCS trực tiếp, MP4 range/seek sau 15 phút và quyền tải submission của hai người khác nhau. Log chỉ chứa mã trạng thái và kết quả. |

Log request của backend bucket tự bật và có thể chứa URL hoặc referrer. Phép thử CDN dùng URL tài nguyên công khai không nhạy cảm. Trước khi đưa reset token hoặc media signed URL vào luồng người dùng, kiểm tra đường dẫn, Referrer-Policy, toàn bộ sink và bộ lọc bằng marker tổng hợp. Chọn cách phân phối token hoặc loại trừ log phù hợp trước traffic thật. Với API, mặc định `enable_preview_logging=false`. Trong đợt canary đã duyệt, đặt `true` để ghi priority/action cho request tổng hợp với chế độ NORMAL, rồi trả về `false` sau phép thử. `enforced_rules` mặc định rỗng. Mỗi lần thêm một trong `sqli`, `xss`, `auth-rate` cần một plan được duyệt và bằng chứng quy tắc tương ứng hoạt động đúng. [LB và CDN logging](https://docs.cloud.google.com/cdn/docs/cdn-logging-monitoring) · [Cloud Armor request logs](https://docs.cloud.google.com/armor/docs/request-logging)

**Khôi phục.** Nếu health/RBAC, tỷ lệ lỗi, push hoặc một job lệch baseline, dừng đợt kế tiếp. Khi vừa siết ingress, khôi phục đúng giá trị đã chụp (`all` trong khảo sát này), kiểm tra lại direct/LB và hai job. Nếu lỗi do rule, đưa rule đó về preview; nếu lỗi do web, publish lại index/build trước. Trả client hoặc DNS về đích đang hoạt động theo TTL đã ghi, giữ tài nguyên mới để chẩn đoán. Chỉ dọn tài nguyên edge mới khi đã tách hết traffic, có plan xóa được duyệt và đúng state. Không dùng destroy toàn project, rollback DB hay sửa subscriber để khôi phục frontend.
