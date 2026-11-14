# EduLine – triển khai, kiểm thử và tháo dỡ HTTP

Dùng hướng dẫn này từ thư mục gốc của nhánh `develop`, trong **một phiên PowerShell 7.2 trở lên**. Project là `gen-lang-client-0192726533`, backend ở `asia-southeast1`. Kết quả dự kiến bên dưới là tiêu chí nghiệm thu. Bằng chứng của mỗi lần thực hiện phải đến từ project và thời điểm chạy tương ứng.

## 1. Phạm vi, chi phí và chuẩn bị

Terraform tạo IPv4 global, HTTP frontend cổng 80, URL map, backend API qua serverless NEG tới Cloud Run `api`, backend bucket có Cloud CDN, bucket GCS công khai riêng cho hai tệp thử và policy Cloud Armor Standard. Hai tệp nhỏ cho biết chính xác nội dung đang được phục vụ. Chúng cho phép thử CDN và tải lại deep link của SPA mà không cần build Vite hoặc đăng nhập. SQLi/XSS và giới hạn POST auth ở preview. Hai quy tắc enforce riêng chỉ xử lý GET trên đường dẫn thử.

Dự toán cho một lần 1–2 giờ với ít request, một policy và sáu rule: khoảng **0,040 USD/giờ**, khoảng **0,08 USD trong hai giờ**, cộng lưu lượng, request, Cloud Storage, Cloud Logging, Cloud Run và thời gian giữ IP chưa gắn. Phép tính dùng 0,025 USD/giờ cho nhóm forwarding rule đầu tiên, 0,006849315 USD/giờ cho policy, 6 × 0,001369863 USD/giờ cho rule. CDN tính theo lookup, cache fill và dữ liệu truyền ra. Ngân sách vận hành đã duyệt cho phiên thử này là **0,50 USD**, không phải hạn mức cưỡng chế của billing. Đối với lần chạy mới, xác nhận ngân sách và dành thời gian teardown trong cùng buổi. [LB](https://cloud.google.com/load-balancing/pricing) · [Armor](https://cloud.google.com/armor/pricing) · [CDN](https://cloud.google.com/cdn/pricing) · [IPv4](https://cloud.google.com/vpc/network-pricing)

Cần Git, PowerShell 7.2+, Terraform `>=1.5,<2` và gcloud CLI. Hai lockfile pin Google provider. Tài khoản cần quyền Service Usage để bật Compute nếu cần, quyền quản lý các tài nguyên Compute LB/NEG và policy Armor, quyền sử dụng API, tạo/đọc/xóa bucket và object, get/set IAM trên **bucket web mới**, cùng quyền đọc Cloud Run và `logging.logEntries.list`. Có thể chia các quyền theo người đảm nhiệm. Quyền trên Scheduler, Pub/Sub, secret payload hoặc Cloud SQL không cần cho thao tác triển khai edge. Chi tiết IAM trong [kế hoạch hạ tầng](README.md).

Chỉ dùng dữ liệu giả qua HTTP. Trình duyệt hoặc công cụ thử không gửi token, mật khẩu, cookie đăng nhập hay nội dung học viên. Giữ nguyên URL, IAM, ingress và revision của API/worker. Nếu chủ hệ thống đang tắt DB hoặc tạm dừng Scheduler, giữ trạng thái đó.

## 2. Mở phiên làm việc và lưu baseline

Chọn `$runId` mới cho phiên độc lập, hoặc đặt lại **đúng ID phiên đang dở** để phục hồi cùng các state. Chủ vận hành ghi lại ID và không chạy hai phiên đồng thời trên cùng bộ tên EduLine. Dùng terminal không bật transcript, tracing hoặc shell debug. State, saved plan và cache provider ở ngoài repo. Thư mục báo cáo chỉ chứa output đã chọn trường.

```powershell
$ErrorActionPreference = 'Stop'
$project = 'gen-lang-client-0192726533'
$region = 'asia-southeast1'
$bucket = "$project-eduline-web"
$repo = (Get-Location).Path
$tf = (Get-Command terraform -CommandType Application).Source
$gc = (Get-Command gcloud.cmd -CommandType Application).Source
# Nếu CLI nằm ngoài PATH, gán đường dẫn tuyệt đối đến terraform.exe và gcloud.cmd.
$runId = Get-Date -Format 'yyyyMMdd-HHmmss'
$work = Join-Path $env:LOCALAPPDATA "EduLine/http-edge/$runId"
$evidence = Join-Path $repo "docs/evidence/http-$runId"
New-Item -ItemType Directory -Force $work, $evidence | Out-Null
$origins = Join-Path $repo 'infrastructure/edge/origins'
$frontend = Join-Path $repo 'infrastructure/edge/frontend'
$scripts = Join-Path $repo 'infrastructure/scripts'
$env:CLOUDSDK_CORE_DISABLE_PROMPTS = '1'
$env:CLOUDSDK_CORE_LOG_HTTP = 'false'
$env:CLOUDSDK_CORE_DISABLE_FILE_LOGGING = 'true'

function GC {
    & $gc @args "--project=$project" --quiet
    if ($LASTEXITCODE -ne 0) { throw "gcloud thất bại (exit $LASTEXITCODE). Kiểm tra trước khi tiếp tục." }
}
# Gán các đường dẫn chỉ một lần. Helper tự tách state, làm mới xác thực và kiểm tra saved plan.
$tfLab = Join-Path $scripts 'invoke-edge-terraform.ps1'
$evidenceLab = Join-Path $scripts 'export-edge-evidence.ps1'
$tfArgs = @{StateDir=$work; TerraformPath=$tf; GcloudPath=$gc}
```

Đăng nhập với `gcloud auth login` nếu cần. Mặc định helper dùng phiên gcloud đang đăng nhập: lấy OAuth ngắn hạn ngay trước thao tác plan/apply, chỉ truyền qua môi trường của tiến trình và khôi phục môi trường khi xong. Bạn không cần mở file credential hoặc cầm giá trị token. Nếu muốn dùng ADC đã cấu hình, chạy `gcloud auth application-default login` nếu cần và đặt `$tfArgs.UseAdc = $true`. Tài khoản CLI thực hiện inventory và đọc log, tài khoản Terraform cần quyền thao tác tài nguyên. Kiểm tra đúng project bằng `GC projects describe $project '--format=value(projectId,lifecycleState)'`.

Sau khi được duyệt bật API, chạy đoạn dưới. Chờ thao tác enable thành công. Nếu Compute đã bật, bỏ qua lệnh enable. Kiểm kê lỗi hoặc thiếu quyền đồng nghĩa với **chưa biết** tài nguyên nào đang tồn tại.

```powershell
$computeEnabled = GC services list --enabled '--filter=config.name=compute.googleapis.com' '--format=value(config.name)'
if (!$computeEnabled) { GC services enable compute.googleapis.com }
$inventory = & (Join-Path $scripts 'inspect-edge.ps1') -GcloudPath $gc
if ($LASTEXITCODE -eq 2) { throw 'Compute API chưa sẵn sàng. Chờ rồi kiểm tra lại.' }
$bucketsBefore = @(GC storage buckets list '--format=value(name)')
& $evidenceLab -Stage Before -EvidenceDir $evidence -GcloudPath $gc
GC run services list "--region=$region" "--format=table(metadata.name,metadata.annotations.'run.googleapis.com/ingress',status.latestReadyRevisionName)" |
    Set-Content (Join-Path $evidence 'before-run.txt')
```

Trong **phiên mới**, dừng nếu `$inventory -match 'eduline-edge-'` trả về dòng chứa tên dự kiến, hoặc `$bucketsBefore -contains $bucket`. Bucket GCS có tên duy nhất toàn cầu. Lỗi 409 từ project khác cũng phải dừng. Xác nhận hai state trong `$work` chưa tồn tại khi bắt đầu mới. Nếu tiếp tục lần chạy trước, kiểm tra từng ID bằng state và biên bản cũ. Không import, sửa hoặc xóa tài nguyên chưa rõ chủ sở hữu. Với org policy cấm `allUsers` trên bucket, dừng và dọn những tài nguyên đã tạo. [Thiết kế storage](../../backend/docs/storage-cdn-iam.md)

## 3. Tạo origin trước, frontend sau

Helper đặt project và region đúng cấu hình, bật `http_lab=true` cho origins, sử dụng hostname trống và redirect tắt cho frontend. Giữ cùng đường dẫn `$work` khi mở lại terminal. Helper tự chọn `TF_DATA_DIR` theo root và lưu state, saved plan ở đó.

```powershell
& $tfLab @tfArgs -Root origins -Step Init
& $tfLab @tfArgs -Root frontend -Step Init
& $tfLab @tfArgs -Root origins -Step PlanCreate
```

Xem phạm vi từng action trước khi apply. Thông thường root `origins` có 9 địa chỉ Terraform tạo mới (gồm 2 object và 1 binding IAM trên bucket riêng); root `frontend` có 3 tài nguyên mới. Dừng khi thấy delete, replace, cập nhật ngoài kế hoạch hoặc khác project. Xác nhận `force_destroy=false` trên bucket, retention soft delete bằng 0 cho bucket lab mới. Hai root không sở hữu dịch vụ Run, DB, Scheduler hoặc Pub/Sub. Chỉ apply saved plan vừa kiểm tra. Nếu plan stale, lập **plan mới** rồi kiểm tra lại.

```powershell
& $tfLab @tfArgs -Root origins -Step ApplyCreate
& $tfLab @tfArgs -Root frontend -Step PlanCreate
# Đọc ba action frontend trước khi chạy lệnh kế tiếp.
& $tfLab @tfArgs -Root frontend -Step ApplyCreate
$ip = (& $tfLab @tfArgs -Root frontend -Step IP).Trim()
GC compute forwarding-rules describe eduline-edge-http --global '--format=table(name,IPAddress,portRange,loadBalancingScheme)'
```

Mong đợi `eduline-edge-http`, cùng IPv4 với `$ip`, cổng 80, `EXTERNAL_MANAGED`. Có thể mất vài phút để tuyến mới sẵn sàng. Không tải frontend Vite thật lên bucket lab. Terraform biết đúng hai object và sẽ tự tháo dỡ chúng.

## 4. Chạy kiểm thử thật

**Bàn giao dọn khẩn cấp trước khi chạy test.** Ghi lại đường dẫn tuyệt đối của repo, `$work`, `$tf`, `$gc` và tên người vận hành. Chọn nơi lưu CLI, state và provider trên đĩa bền vững ngoài OneDrive. Chạy hai lệnh dưới đây sau apply để kiểm chứng trước khả năng dọn. Bước này chỉ lập saved plan. Đến lúc xóa, lập lại plan với cùng state và dọn theo mục 6. [Lệnh PowerShell đầy đủ cho phiên ngày 14/11/2026](../../docs/evidence/http-lab-20261114/TEARDOWN-NOW.md)

```powershell
& $tfLab @tfArgs -Root frontend -Step PlanDestroy
& $tfLab @tfArgs -Root origins -Step PlanDestroy
```

```powershell
$out = Join-Path $evidence ("smoke-" + (Get-Date -Format 'HHmmss') + ".json")
& (Join-Path $scripts 'test-edge-http.ps1') -EdgeIp $ip -EvidencePath $out -GcloudPath $gc
$run = Get-Content -Raw $out | ConvertFrom-Json
$run.checks | Format-Table check,pass
$run.requests | Format-Table path,status,age,cacheControl
```

Script xác minh IP thuộc forwarding rule trước khi gửi GET. Nó gắn user-agent có marker riêng, dùng origin public giả, thử số lượng request nhỏ rồi chờ Cloud Logging. JSON chỉ lưu status, cache metadata và các trường policy đã chọn. Nếu script ném lỗi, mở file JSON được ghi trong `finally` để xác định bước cuối.

| Chức năng | Kết quả cần thấy |
|---|---|
| Frontend | `/` và `/courses/edge-demo` trả 200, nội dung kiểm thử `EDULINE-HTTP-LAB-V1`. HTML `no-store`. |
| API | `/api/docs-json` trả OpenAPI có `/api/v1/health`. Đường internal qua LB trả 404. `/api/v1/health` là phép thử có phụ thuộc DB; 503 `DATABASE_UNAVAILABLE` với DB dừng không phủ nhận kết quả routing OpenAPI. |
| CDN | Cùng key `/assets/eduline-cdn-probe-v1.txt`, body đúng, `Cache-Control: public,max-age=3600,immutable`. Phải có log `httpRequest.cacheHit=true`; chỉ thấy 200/TTL hoặc request thứ hai nhanh hơn chưa đủ kết luận HIT. |
| WAF | GET control tới canary path trả 404 ở origin. GET với user-agent giả để kích hoạt một chữ ký nhận dạng scanner trả 403. Log có policy `eduline-edge-armor`, priority 900, `DENY`, expression ID 913100. Kết quả này chứng minh WAF enforce trên canary. SQLi/XSS priority 1000/1010 tiếp tục ở preview. |
| Rate | GET canary ban đầu đi qua (404 từ origin), sau đó 429. Log priority 910 có `RATE_LIMIT_THRESHOLD_EXCEED`. Ngưỡng 2/60 giây/IP ở edge là xấp xỉ, thời điểm chặn có thể khác giữa các lần chạy. |
| Phụ thuộc dự án | Đăng nhập/RBAC, signed media, nộp bài và phát thông báo sẽ cần HTTPS, dữ liệu demo, driver storage hoặc DB/Scheduler hoạt động. Ghi “chưa kiểm” cho những phần nằm ngoài lab. |

## 5. Thu bằng chứng **trước teardown**

Ghi thời gian UTC, project, IP từ Terraform, marker `$run.tag` và Git revision. Khi chụp Console, chỉ chụp vùng bảng/cấu hình được liệt kê dưới đây. Thu gọn avatar/email, thanh tài khoản và nội dung log ngoài test. Không mở cấu hình header Scheduler, phần env của Cloud Run, request/response thô hoặc trang credential. Nếu dùng terminal, chụp output đã chọn trường thay vì toàn bộ màn hình.

```powershell
& $evidenceLab -Stage Live -EvidenceDir $evidence -GcloudPath $gc
Get-ChildItem $evidence -File -Recurse | Select-Object FullName,Length
```

Kiểm tra đầu ra live có đủ frontend IP/port/proxy, URL map/NEG và hai backend, cấu hình CDN/chế độ cache, policy và các priority. Bằng chứng kết quả HTTP và log thử nằm trong JSON do `test-edge-http.ps1` xuất. Các số 01–09 bên dưới là tên ảnh đề nghị cho slide.

Trong **Logs Explorer**, đặt khoảng giờ của lần chạy và dùng filter dưới đây với marker lấy từ JSON thật. Không copy ví dụ vào báo cáo như một kết quả chạy. Hiển thị timestamp UTC, HTTP status, cacheHit, statusDetails, priority, outcome và preconfiguredExprIds.

```text
resource.type="http_load_balancer"
resource.labels.forwarding_rule_name="eduline-edge-http"
httpRequest.userAgent:"<marker của lần chạy>"
```

| Tệp ảnh đề nghị | Nơi chụp và nội dung chứng minh | Bằng chứng khi dùng CLI |
|---|---|---|
| `01-lb-overview.png` | Network services → Load balancing → `eduline-edge-app`. Chụp frontend HTTP/IP:80 và hai backend. | Snapshot forwarding rule, proxy, backend service, NEG và backend bucket ở stage Live. |
| `02-url-map.png` | Mở routing/host and path rules của LB. Chụp host wildcard, routing web và API. | URL map trong stage Live. |
| `03-backend-cdn.png` | Trong LB mở backend bucket `eduline-edge-web`, hiển thị CDN enabled và cache mode. | Backend bucket trong stage Live. |
| `04-cache-hit.png` | Logs Explorer, thêm `httpRequest.cacheHit=true`, chọn request 200 vào asset cùng lần chạy. | Mục request asset và log cache hit trong smoke JSON. |
| `05-armor-rules.png` | Network Security → Cloud Armor → `eduline-edge-armor`. Chụp rule list có từng priority, SQLi/XSS preview, throttle canary và auth throttle. | Policy trong stage Live. |
| `06-waf-403.png` | Logs Explorer, thêm `jsonPayload.enforcedSecurityPolicy.priority=900`; chụp 403, outcome và ID chữ ký. | Log và HTTP status WAF trong smoke JSON. |
| `07-rate-429.png` | Thêm `jsonPayload.enforcedSecurityPolicy.priority=910` và `httpRequest.status=429`; chụp outcome. | Log và chuỗi status trong smoke JSON. |
| `08-http-and-api.png` | Terminal in `$run.requests`, chọn `/` và `/api/docs-json` 200. Có thể chụp thêm trang fixture bằng cửa sổ trình duyệt riêng. | `HTTP serves fixture` và `Cloud Run API routing` kèm request trong smoke JSON. |
| `09-cleanup.png` | **Sau destroy**, danh sách LB/Armor đã lọc tên lab và kết quả kiểm kê, có project và thời gian. | Hai action lists destroy, stdout apply, state và kiểm kê cuối ở bước 6. |

Mở từng JSON vừa ghi để kiểm tra có đúng các trường cần cho báo cáo. Nếu giao diện Console hiện khác, dùng ô tìm kiếm sản phẩm và tên tài nguyên tương ứng. Lưu `REPORT.md` bên cạnh ảnh, ghi lần lượt tên tệp, phép thử, kỳ vọng, kết quả quan sát, thời gian, điều còn thiếu. Capture cấu hình ở đây khi tài nguyên còn hoạt động. Sau khi lưu xong bằng chứng thật, tiếp tục teardown. Khi API từ chối/IAM ngăn một bước, lưu lỗi đã bỏ định danh nhạy cảm và các bước thực hiện được, rồi dọn tài nguyên còn tồn tại.

## 6. Dọn đúng tài nguyên Terraform và xác minh

Dùng cùng `$work`, `$runId` và file biến. Frontend phải được tháo trước để nhả tham chiếu tới backend và IP. Kiểm tra saved plan ở từng root rồi mới chạy apply. Với triển khai dang dở, số lượng delete nhỏ hơn 3/9 là hợp lệ nếu khớp state và kiểm kê thật. Không xóa API, service agent hoặc hạ tầng của nhóm khác.

```powershell
& $tfLab @tfArgs -Root frontend -Step PlanDestroy
& $tfLab @tfArgs -Root frontend -Step ApplyDestroy |
    Tee-Object -FilePath (Join-Path $evidence '09-destroy-frontend.txt')
& $tfLab @tfArgs -Root origins -Step PlanDestroy
& $tfLab @tfArgs -Root origins -Step ApplyDestroy |
    Tee-Object -FilePath (Join-Path $evidence '09-destroy-origins.txt')
$stillManaged = foreach ($root in 'frontend','origins') {
    & $tfLab @tfArgs -Root $root -Step State
}
@("UTC=$([DateTime]::UtcNow.ToString('o'))", "Managed resources remaining: $(@($stillManaged | Where-Object { $_ }).Count)") |
    Set-Content (Join-Path $evidence '09-after-state.txt')
& $evidenceLab -Stage After -EvidenceDir $evidence -GcloudPath $gc
GC run services list "--region=$region" "--format=table(metadata.name,metadata.annotations.'run.googleapis.com/ingress',status.latestReadyRevisionName)" |
    Set-Content (Join-Path $evidence 'after-run.txt')
$after = & (Join-Path $scripts 'inspect-edge.ps1') -GcloudPath $gc
if ($LASTEXITCODE -eq 2) { throw 'Compute inventory UNKNOWN. Cần kiểm tra lại.' }
$bucketsAfter = @(GC storage buckets list '--format=value(name)')
if ($stillManaged -or ($after -match 'eduline-edge-') -or $bucketsAfter -contains $bucket) {
    throw 'Còn tài nguyên hoặc tên trùng. Đối chiếu tên, ID, state và baseline trước khi kết luận.'
}
```

Đối chiếu trước/sau của Run và bucket nguồn. Kết luận vận hành chỉ sau khi tất cả truy vấn đọc thành công, hai state rỗng, IPv4, forwarding rule, backend, policy, NEG và bucket thí nghiệm đều vắng mặt. Nếu tài nguyên của người khác xuất hiện trong lúc thử, ghi nhận thay đổi độc lập. Logs/evidence tồn tại sau teardown; hóa đơn cập nhật trễ. Kiểm tra Billing theo project/ngày để xác minh chi phí thực tế khi dữ liệu đã về. Giữ state cục bộ ở nơi an toàn nếu còn cần đối chiếu. Không đưa state/saved plan vào Git.

## 7. Nếu gặp lỗi

| Triệu chứng | Xử lý |
|---|---|
| `SERVICE_DISABLED` hoặc 403 | Xác minh project/danh tính của CLI và ADC, permission chính xác trong lỗi, API và org policy. Không coi danh sách không đọc được là rỗng. Dừng trước bước tạo tiếp theo nếu chưa xác định phạm vi. |
| 409, resource đã tồn tại hoặc state bị khóa | Dừng, đối chiếu ID, baseline và state cũ. Chỉ tiếp tục state của chính lần chạy. Không dùng force-unlock nếu người khác đang apply. |
| Token hết hạn lúc apply | Helper tự lấy token mới ở lượt plan/apply kế tiếp. Nếu phiên gcloud hoặc ADC hết hạn, đăng nhập lại đúng phương thức rồi lập plan mới với state cũ. Nếu dừng thử, dọn những tài nguyên đã tạo. |
| Lỗi URL map/proxy hoặc response tạm thời 404/502/503 | Kiểm tra project, region của NEG, target service, quyền invoker đã có, rule ưu tiên và trạng thái origin. Chờ propagation rồi chạy script với **tên evidence mới**. Không thay IAM/ingress, bật DB hay đổi worker để sửa lỗi LB. |
| CDN trả 200 nhưng thiếu HIT | Kiểm tra đúng asset, `USE_ORIGIN_HEADERS`, cache-control, nhiều GET cùng đường dẫn từ một nơi. Đợi log, kiểm filter theo marker và quyền đọc Logging. Chưa có cacheHit thì ghi chưa xác minh. |
| WAF/rate có HTTP status nhưng thiếu log | Xác nhận policy gắn **backend service API**, `http_lab=true`, priority trên canary và logging bật. Đợi log và kiểm đúng marker. Nếu chạy lại rate, chờ hơn 60 giây cho cửa sổ cũ hết hạn. 429 riêng lẻ có thể do ứng dụng. |
| Destroy bị `resourceInUseByAnotherResource` hoặc bucket không rỗng | Kiểm frontend đã tháo hết và chờ GCP nhả tham chiếu. Bucket có `force_destroy=false`. Nếu có object ngoài hai fixture, xác định chủ sở hữu rồi giải quyết riêng. Không xóa đệ quy. Ghi giờ và tài nguyên còn tính phí; retry saved-plan mới trong cùng state sau khi nguyên nhân được giải quyết. |
| GCS từ chối public binding | Đối chiếu domain-restricted sharing/public access prevention của tổ chức. Dừng origin đó và dọn tài nguyên đã tạo. Dùng thiết kế origin riêng tư qua một thay đổi được duyệt riêng. |

**Mở HTTPS sau này.** Khi có hostname mới do nhóm quản lý, dùng quy trình đầy đủ ở [kế hoạch HTTPS](README.md). Đặt `hostname` để tạo thêm frontend 443, chứng chỉ và TLS policy. Cấu hình hiện dùng chung URL map giữa HTTP/HTTPS; việc đặt hostname mở rộng routing API trong cả hai giao thức cho đến khi HTTP được chuyển hướng. Lập lịch cutover cho traffic thật, kiểm DNS + cert `ACTIVE` và xác minh HTTPS trước khi đặt `redirect_http_to_https=true`. Thu hồi đường HTTP API hoặc đóng lab trước khi cho phép người dùng đăng nhập. Việc siết ingress sau này thuộc đợt HTTPS riêng.
