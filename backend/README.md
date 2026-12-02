# Clothing Shop Backend — NestJS 12

Backend của Clothing Shop được xây dựng bằng **NestJS 12**, sử dụng **Express làm HTTP adapter** thông qua `@nestjs/platform-express`. Express chỉ là lớp tiếp nhận HTTP; controller, nghiệp vụ, validation, phân quyền và truy cập dữ liệu thuộc kiến trúc NestJS.

## Kiến trúc hiện tại

- **102 route native NestJS**: `AdminController` 54 route, `StorefrontController` 45 route và `NotificationController` 3 route. Mọi handler gọi method của service được inject qua constructor.
- **Services theo domain**: nghiệp vụ admin, storefront, notification và các service dùng chung được tách khỏi controller.
- **Database**: PostgreSQL + Prisma 7. Runtime sử dụng `PrismaService` thông qua `PrismaModule` global.
- **Authentication/authorization**: `JwtAuthGuard`, `OptionalJwtAuthGuard`, `AdminGuard`, `GuestOrderAccessGuard`, `@CurrentUser()` và `@GuestEmail()`.
- **Validation**: Zod schema qua `ZodValidationPipe`.
- **Upload**: `FilesInterceptor` + `PersistImagesInterceptor`; file được kiểm tra loại và giới hạn trước khi lưu.
- **Exception handling**: `AllExceptionsFilter` sử dụng `HttpAdapterHost`.
- **Caching & Performance**: `appCache` quản lý in-memory cache đồng bộ cho catalog/category; `RedisService` (`ioredis` + cơ chế tự động fallback in-memory store) được cấu hình sẵn trong `RedisModule` để mở rộng cache phân tán khi cần.
- **Realtime**: Socket.IO được quản lý qua `SocketService`.
- **Scheduled task**: `AutoCancelService` quản lý vòng đời job tự hủy đơn chưa thanh toán.

### Cấu trúc thư mục

```text
backend/
├── prisma/
│   ├── schema.prisma             # Database schema
│   └── seed.ts                   # Dữ liệu demo (reset dữ liệu — xem cảnh báo bên dưới)
├── src/
│   ├── main.ts                   # NestJS bootstrap + Express adapter
│   ├── app.module.ts             # Root module
│   ├── app.controller.ts         # Health endpoint
│   ├── admin/                    # AdminController, AdminModule và domain services
│   ├── storefront/               # StorefrontController, StorefrontModule và domain services
│   ├── notification/             # NotificationController, NotificationModule, service
│   ├── redis/                    # RedisModule, RedisService (ioredis + in-memory fallback)
│   ├── common/                   # Guards, decorators, filters, pipes, interceptors
│   ├── prisma/                   # Global PrismaModule và PrismaService
│   ├── socket/                   # SocketService, SocketModule
│   ├── services/                 # Order lifecycle, inventory, email/AI automation...
│   ├── payment/                  # Tích hợp cổng thanh toán VNPay và MoMo
│   ├── utils/                    # Email, shipping, cache, formatters, helpers
│   ├── constants/                # Order status và return policy
│   ├── types/                    # Domain types và Zod schemas
│   ├── public/images/            # Ảnh seed/static, phục vụ tại /public
│   └── __tests__/
│       ├── guards/                # Unit tests cho NestJS guards
│       ├── services/              # Unit tests cho NestJS domain services
│       ├── payment/               # Unit tests cho cổng thanh toán VNPay & MoMo
│       ├── pipes/                 # Unit tests cho ZodValidationPipe & schemas
│       ├── utils/                 # Unit tests cho utilities & helpers
│       ├── migration/             # Guardrails kiểm tra kiến trúc NestJS & SQL safety
│       └── prisma/                # Tests liên quan seed/database
├── Dockerfile                     # Multi-stage Docker build
├── .dockerignore
├── scripts/                       # Source architecture checker và no-any checker
├── uploads/                       # Ảnh tải lên runtime; không commit file upload
├── prisma.config.ts
├── nest-cli.json
├── package.json
└── tsconfig.build.json
```

## Yêu cầu

- Node.js 22 LTS (CI sử dụng Node 22).
- npm tương thích với Node.js đang dùng.
- PostgreSQL 14+.

## Cài đặt và chạy local

```bash
cd backend
cp .env.example .env
```

Cập nhật `DATABASE_URL` và các secret/URL cần thiết trong `.env` trước khi cài dependencies. Sau đó:

```bash
npm ci --legacy-peer-deps
npm run db:generate
npm run db:push
npm run start:dev
```

Backend mặc định chạy tại `http://localhost:5000`; API có global prefix `/api` và health endpoint ở `/`.

### Seed dữ liệu demo

```bash
npm run seed
```

**Cảnh báo:** seed hiện xóa và tạo lại dữ liệu demo trong database được cấu hình. Chỉ chạy trên database local/demo mới tạo hoặc khi chủ động muốn reset dữ liệu. Không chạy trên database production hoặc database chứa dữ liệu cần giữ.

## Biến môi trường

Các tên biến và giá trị mẫu đầy đủ nằm trong [`.env.example`](.env.example).

| Biến | Mục đích |
|---|---|
| `PORT` | Cổng HTTP, mặc định `5000` |
| `DATABASE_URL` | PostgreSQL connection string |
| `REDIS_URL` | Chuỗi kết nối Redis (tùy chọn, tự động fallback in-memory nếu không cấu hình) |
| `STOREFRONT_URL` | Origin storefront: được phép qua CORS và dùng làm link quay về `/payment-return` sau thanh toán MoMo (nhiều origin phân tách bằng dấu phẩy thì origin **đầu tiên** được dùng cho redirect) |
| `ADMIN_URL` | Origin trang admin, được phép qua CORS / Socket.io |
| `BACKEND_URL` | URL backend public dùng cho callback/webhook |
| `JWT_SECRET` | Ký access token và xác thực request |
| `JWT_REFRESH_SECRET` | Ký refresh token |
| `MOMO_PARTNER_CODE`, `MOMO_ACCESS_KEY`, `MOMO_SECRET_KEY`, `MOMO_API_HOST` | Cấu hình MoMo (host mặc định `test-payment.momo.vn`) |
| `VNP_TMNCODE`, `VNP_HASHSECRET`, `VNP_URL`, `VNP_RETURNURL` | Cấu hình VNPay |
| `EMAIL_USER`, `BREVO_API_KEY` | Gửi email giao dịch/OTP qua Brevo |
| `GOOGLE_API_KEY` | Google Gemini chatbot |
| `GEMINI_MODEL` | Tên model Gemini cho chatbot (tùy chọn, mặc định `gemini-3.6-flash`) |
| `STRICT_ENV_CHECK` | Bật kiểm tra fail-fast các biến quan trọng khi khởi động |
| `DISABLE_AUTO_CANCEL_JOB` | Đặt `true` để tắt cron job tự hủy đơn online quá hạn (tùy chọn) |
| `EXPOSE_STACK_TRACES` | Đặt `false` để tắt trả kèm stack trace trong response lỗi ở môi trường `development` (luôn tắt ở `production`) |

Không commit `.env`, secret, API key hay dữ liệu upload.

## Scripts

| Lệnh | Mục đích |
|---|---|
| `npm run dev` | Chạy NestJS ở chế độ watch (tương đương `start:dev`) |
| `npm run start:dev` | Chạy NestJS ở chế độ watch |
| `npm run start:debug` | Chạy NestJS ở chế độ debug + watch |
| `npm run build` | Build production bằng Nest CLI |
| `npm run start:prod` | Chạy bundle đã build (`dist/main.js`) |
| `npm run start` | Chạy bundle đã build (`dist/main.js`) |
| `npm run postinstall` | Tự động chạy `prisma generate` sau khi cài package |
| `npm run db:generate` | Generate Prisma Client |
| `npm run db:push` | Đồng bộ schema vào database hiện tại |
| `npm run db:studio` | Mở Prisma Studio |
| `npm run seed` | Reset và nạp dữ liệu demo |
| `npm test -- --runInBand` | Chạy Jest tests |
| `npm run test:ci` | Chạy Jest tests cho CI (`--runInBand --silent`) |
| `npm run test:coverage` | Chạy Jest với coverage |
| `npm run typecheck` | Type-check phần production build |
| `npm run check:no-any` | Kiểm tra `any` tường minh theo quy tắc repo |
| `npm run check:nestjs-migration` | Kiểm tra 102 route/service và guardrails kiến trúc |

## Kiểm thử và phạm vi xác minh

Chạy đủ các bước sau trước khi phát hành:

```bash
npm ci --legacy-peer-deps
npm run db:generate
npm run check:nestjs-migration
npm run build
npm run typecheck
npm test -- --runInBand
npm run check:no-any
```