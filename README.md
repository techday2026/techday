# Merchant Promotion Advisor

Trợ lý AI giúp chủ quán thiết kế chương trình khuyến mãi: chọn ưu đãi, xác định nhóm khách, ước tính hiệu quả và theo dõi chương trình sau khi duyệt.

Ứng dụng gồm giao diện React và API FastAPI, sử dụng bộ công cụ Promo Advisor v3.2. Agent đưa ra phân tích và đề xuất; người dùng duyệt kế hoạch và quyết định áp dụng thay đổi.

> Đây là bản demo. Số liệu hiệu quả chương trình được mô phỏng; tùy chọn dùng giao dịch MoMo chưa kết nối tới API giao dịch thực tế. Doanh thu tuần do người dùng tự nhập.

## Luồng sử dụng

1. **Lập kế hoạch:** mô tả quán, mục tiêu, ngân sách và thời gian qua Chat hoặc form đầu vào.
2. **Chọn ưu đãi và đối tượng:** xem phương án voucher, ước tính chi phí và chọn nhóm khách phù hợp.
3. **Gửi duyệt:** tạo bản nháp để người dùng duyệt hoặc từ chối. Agent không tự duyệt.
4. **Theo dõi:** xem ngân sách đã dùng, lượt dùng voucher theo ngày/giờ và hiệu quả theo nhóm khách.
5. **Điều chỉnh:** xem đề xuất hoặc ước tính thay đổi, sau đó chủ động áp dụng, tạm dừng, tiếp tục hay kết thúc chương trình.

## Tính năng

- **Chat và kế hoạch:** lưu lịch sử phiên, hỗ trợ Anthropic hoặc OpenAI; có chế độ Chủ quán và Nội bộ.
- **Quản lý chương trình:** tìm kiếm, lọc trạng thái, xem bản nháp và chương trình đã duyệt. Danh sách ở `/campaigns`, chi tiết ở `/campaigns/:draftId`.
- **Mô phỏng riêng từng chương trình:** giữ snapshot kế hoạch khi duyệt, tính theo ngân sách, voucher, đối tượng và thời hạn. Điều chỉnh chỉ ảnh hưởng những ngày sau, giữ nguyên số liệu lịch sử.
- **Dữ liệu bổ sung:** chọn kịch bản mô phỏng trong chế độ Nội bộ, khai báo quyền dùng dữ liệu giao dịch và lưu doanh thu theo tuần.
- **Chỉnh kế hoạch:** tạo phiên mới từ chương trình có sẵn; kế hoạch gửi duyệt lại có mã bản nháp mới, chương trình gốc giữ nguyên.
- **Cấu hình:** chỉnh các luật được cho phép, xem lịch sử và khôi phục mặc định; xem, tải, nhập CSV và khôi phục dữ liệu kit tại `/config`.

## Kiến trúc

```mermaid
flowchart LR
    Browser[Trình duyệt] --> Web[React / Vite hoặc nginx]
    Web -->|/api/ cùng origin| API[FastAPI]
    API --> LLM[Anthropic / OpenAI]
    API --> Kit[Promo Advisor kit v3.2]
    API --> DB[(PostgreSQL)]
```

PostgreSQL lưu phiên chat, bản nháp, trạng thái chương trình, cấu hình và dữ liệu kit. Migrations chạy khi API khởi động. API bọc các công cụ của kit và tạo dữ liệu mô phỏng; cấu hình tùy chỉnh được áp dụng vào bản kit runtime riêng.

| Thành phần | Thư mục | Công nghệ | Cổng |
|---|---|---|---|
| Web | [`services/promo-advisor-web`](services/promo-advisor-web/) | React, TypeScript, Vite; nginx khi deploy | Local `5173`, container `80` |
| API | [`services/promo-advisor-api`](services/promo-advisor-api/) | Python, FastAPI, psycopg | `8000` |
| Kit | [`services/promo-advisor-api/kit/promo-advisor`](services/promo-advisor-api/kit/promo-advisor/) | Knowledge YAML, công cụ và dữ liệu mẫu | — |
| Migrations | [`services/promo-advisor-api/migrations`](services/promo-advisor-api/migrations/) | SQL có đánh số phiên bản | — |

## Chạy local

### Yêu cầu

- Python **3.14**, Node.js **24**, npm và `make`.
- PostgreSQL đang chạy, với một database dành cho ứng dụng.
- API key của nhà cung cấp LLM đã chọn để dùng Chat.

### 1. API

Từ thư mục gốc repo:

```bash
cd services/promo-advisor-api
make install
cp -n .env.example .env
```

Điền cấu hình trong `.env`:

| Biến | Cách dùng |
|---|---|
| `DATABASE_URL` | Bắt buộc. URL database đã tạo, dạng `postgresql://<user>:<password>@localhost:5432/promo_advisor`. |
| `APP_PASSWORD` | Mật khẩu đăng nhập dùng chung của bản demo; thay giá trị mẫu. |
| `SESSION_SECRET` | Tùy chọn, ít nhất 32 ký tự. Giữ cố định để phiên đăng nhập còn hiệu lực sau khi khởi động lại. |
| `COOKIE_SECURE` | `false` khi chạy HTTP local; dùng `true` trên HTTPS. |
| `LLM_PROVIDER` | `anthropic` hoặc `openai`. |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | Điền key tương ứng với nhà cung cấp đã chọn. |

Các tùy chọn model và API tương thích được mô tả trong [`.env.example` của API](services/promo-advisor-api/.env.example). Khi đổi nhà cung cấp LLM, bắt đầu phiên chat mới.

```bash
make run
```

API chạy tại `http://localhost:8000`; kiểm tra bằng `GET /health`. Lệnh `make run` tự nạp `.env`, và API tự áp dụng migrations khi kết nối database.

### 2. Web

Mở terminal khác, từ thư mục gốc repo:

```bash
cd services/promo-advisor-web
npm ci
npm run dev
```

Mở **http://localhost:5173/** và đăng nhập bằng `APP_PASSWORD`.

Vite chuyển tiếp `/api/` tới `http://localhost:8000`. Để `VITE_API_BASE_URL` trống; cấu hình mặc định không cần frontend gọi trực tiếp sang domain API.

## Kiểm thử

**API:** tạo database kiểm thử riêng có tên chứa `test`, rồi đặt `TEST_DATABASE_URL` trong môi trường hoặc `.env` của API. Pytest xóa các bảng của database này khi chạy; không trỏ vào database ứng dụng.

```bash
cd services/promo-advisor-api
make lint
make test
```

**Web:**

```bash
cd services/promo-advisor-web
npm run lint
npm test
npm run build
```

CI gọi `make ci` cho từng service có thay đổi. Target API `make ci` dành cho GitHub runner: nó khởi động PostgreSQL bằng `sudo` và tạo database test. Với local, dùng `make test` cùng database kiểm thử đã chuẩn bị.

## Triển khai

Repo dùng GitHub Actions để build image lên GHCR và deploy tới CapRover.

- Mở PR/MR từ feature branch vào `develop`; CI chạy cho các service có thay đổi.
- Comment `/deploy` trên PR để triển khai bản thử lên môi trường dev, hoặc `/deploy <service>` để chọn service.
- Merge vào `develop` triển khai các service thay đổi lên dev; merge vào `main` triển khai lên production.
- Thiết lập biến môi trường runtime trong CapRover App Configs. Không commit `.env`, API key hay token triển khai.

Cấu hình kết nối khi deploy:

- **API:** đặt `DATABASE_URL` trỏ tới PostgreSQL qua hostname nội bộ `srv-captain--<postgres-app>:5432`, cùng mật khẩu đăng nhập, session secret và API key LLM.
- **Web:** đặt `API_URL=http://srv-captain--<api-app>:8000`, ví dụ dev là `http://srv-captain--promo-advisor-api-dev:8000`. Browser vẫn gọi `/api/` cùng origin qua nginx; để `VITE_API_BASE_URL` trống.
- **GitHub:** dùng environment `codex-sea-dev` / `codex-sea-prod`, `CAPROVER_SERVER` và secrets `<SVC>_<DEV|PROD>_APP_NAME`, `<SVC>_<DEV|PROD>_CAPROVER_TOKEN`. Ví dụ tiền tố API là `PROMO_ADVISOR_API`.

## Làm việc với repo

- [`AGENTS.md`](AGENTS.md): quy ước monorepo, commit và deploy.
- [`services/promo-advisor-api/AGENTS.md`](services/promo-advisor-api/AGENTS.md): kiến trúc agent, lưu trữ, công cụ và migrations.
- [`services/promo-advisor-web/AGENTS.md`](services/promo-advisor-web/AGENTS.md): quy ước frontend và lệnh kiểm tra.
- [`services/promo-advisor-web/DESIGN-notion.md`](services/promo-advisor-web/DESIGN-notion.md): định hướng giao diện.
- [`template/`](template/) và [`scripts/new-service.sh`](scripts/new-service.sh): tạo service mới.
- [`.github/workflows/`](.github/workflows/): CI và triển khai dùng chung.
