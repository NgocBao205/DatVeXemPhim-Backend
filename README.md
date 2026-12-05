# 🎬 CINEVIE Cinema - Backend API Server

Hệ thống Backend API phục vụ nền tảng đặt vé xem phim trực tuyến hiện đại **CINEVIE**, được xây dựng trên nền tảng **Node.js (Express v5)** kết hợp với **PostgreSQL (Supabase)**, **Redis (Upstash)**, **Socket.IO** thời gian thực và tích hợp **AI Microservice**.

---

## 📋 Mục lục

- [✨ Tính năng nổi bật](#-tính-năng-nổi-bật)
- [🛠 Công nghệ sử dụng](#-công-nghệ-sử-dụng)
- [📁 Cấu trúc thư mục](#-cấu-trúc-thư-mục)
- [⚙️ Cài đặt & Khởi chạy](#️-cài-đặt--khởi-chạy)
- [🔑 Cấu hình biến môi trường (.env)](#-cấu-hình-biến-môi-trường-env)
- [🔌 Danh sách API Endpoints](#-danh-sách-api-endpoints)
- [⚡ Sự kiện Socket.IO (Real-time)](#-sự-kiện-socketio-real-time)

---

## ✨ Tính năng nổi bật

1. **Xác thực & Phân quyền (Auth & RBAC):**
   - Đăng ký, đăng nhập truyền thống (mã hóa mật khẩu `bcryptjs`, cấp phát `JWT`) và đăng nhập nhanh qua **Google OAuth 2.0**.
   - Phân tách cổng đăng nhập rõ ràng (`client` vs `admin`) và phân quyền 3 cấp độ: `Customer`, `Staff`, `Admin`.
   - Khôi phục mật khẩu bằng mã **OTP** gửi trực tiếp qua Gmail (lưu trữ và giới hạn thời gian sống trên Redis).
   - Bảo vệ chống spam cơ bản (Honeypot field `fax_number`, giới hạn tần suất đổi mật khẩu).

2. **Đặt vé & Giữ ghế thời gian thực (Real-time Seat Locking):**
   - Khóa ghế tạm thời bằng **Upstash Redis** (mặc định 5 phút) tránh tình trạng tranh chấp ghế (Race Condition) khi nhiều người đặt cùng lúc.
   - Đồng bộ trạng thái ghế (`locked`, `unlocked`, `sold`) tức thì tới toàn bộ người dùng thông qua **Socket.IO**.
   - Hỗ trợ nghiệp vụ bán vé tại quầy (POS) và soát vé vào rạp dành cho nhân viên (`Staff`).

3. **Thanh toán VietQR & Điểm thưởng (Loyalty Points):**
   - Áp dụng nguyên tắc **Zero Trust** khi tính toán giá vé từ DB (tự động cộng phụ thu ghế `VIP`, ghế đôi `Couple`).
   - Tích hợp tạo mã QR thanh toán tự động chuẩn **VietQR (Napas 247)**.
   - Xác thực Webhook IPN bằng chữ ký số **HMAC SHA-256** và chống xử lý trùng lặp giao dịch (Idempotency).
   - Cơ chế tích điểm và dùng điểm thưởng giảm tối đa 30% giá trị đơn hàng.

4. **Quản lý Phim, Phòng chiếu & Lịch chiếu thông minh:**
   - Kéo dữ liệu phim, diễn viên, trailer, độ tuổi tự động từ **TMDB API** hoặc nhập thủ công.
   - Tự động khởi tạo sơ đồ ghế (`Standard`, `VIP`, `Couple`) khi tạo phòng chiếu mới.
   - Xếp lịch chiếu hàng loạt (`Bulk`) tích hợp thuật toán phát hiện trùng lịch (`Overlap Detection`) và tự động cộng thời gian vệ sinh rạp.
   - **Auto-Sync Middleware:** Tự động quét và cập nhật trạng thái phim (_Sắp chiếu -> Đang chiếu_) và suất chiếu (_Sắp chiếu -> Đang chiếu -> Đã chiếu_) theo múi giờ Việt Nam (`Asia/Ho_Chi_Minh`).

5. **Tương tác & Trợ lý AI (AI Microservice Integration):**
   - Hệ thống đánh giá phim (chỉ cho phép người dùng đã mua vé thực tế đánh giá) và bình luận lồng nhau (Nested Comments).
   - Tự động kiểm duyệt nội dung độc hại (`Toxic`) và cảnh báo tiết lộ nội dung (`Spoiler`) thông qua AI Service kết hợp bộ lọc dự phòng tại Node.js.
   - **Chatbot AI CINEVIE:** Trả lời thông tin phim, suất chiếu kèm thẻ giao diện trực quan (Media Cards) được gắn kết động từ dữ liệu Cache trong RAM.

6. **Dashboard Quản trị & Giám sát hệ thống:**
   - Thống kê doanh thu 7 ngày, tỷ trọng doanh thu theo phim, tỷ lệ lấp đầy ghế.
   - **Health Check:** Kiểm tra độ trễ và trạng thái hoạt động thực tế của PostgreSQL, Redis, AI Service và Socket.IO.

---

## 🛠 Công nghệ sử dụng

- **Runtime & Framework:** Node.js, Express.js (`^5.2.1`)
- **Cơ sở dữ liệu:** PostgreSQL (`pg` - tối ưu kết nối & tự động retry khi mất kết nối tạm thời từ Supabase)
- **Caching & Distributed Lock:** Upstash Redis (`@upstash/redis`)
- **Real-time Communication:** Socket.IO (`^4.8.3`)
- **Bảo mật & Xác thực:** JSON Web Token (`jsonwebtoken`), `bcryptjs`, `google-auth-library`, `crypto` (HMAC SHA-256)
- **Email Service:** Nodemailer (Gmail SMTP)
- **HTTP Client:** Axios (kết nối TMDB API & Python AI Service)

---

## 📁 Cấu trúc thư mục

```text
backend-node/
├── src/
│   ├── config/
│   │   ├── db.js                  # Cấu hình PostgreSQL Pool & cơ chế auto-retry
│   │   ├── mailer.js              # Cấu hình Nodemailer gửi email OTP & liên hệ
│   │   └── redis.js               # Khởi tạo kết nối Upstash Redis
│   ├── controllers/
│   │   ├── adminController.js     # Thống kê Dashboard, Health check, quản lý User/Vé
│   │   ├── authController.js      # Đăng ký, đăng nhập, Google OAuth, OTP, Profile
│   │   ├── chatController.js      # Xử lý hội thoại Chatbot AI, RAM cache & Rate limit
│   │   ├── favoriteController.js  # Quản lý danh sách phim yêu thích
│   │   ├── movieController.js     # CRUD phim & đồng bộ dữ liệu từ TMDB API
│   │   ├── paymentController.js   # Tạo link VietQR, tính điểm & xử lý Webhook IPN
│   │   ├── reviewController.js    # Đánh giá phim, bình luận cây & kiểm duyệt AI
│   │   ├── roomController.js      # Quản lý phòng chiếu & sơ đồ ghế
│   │   ├── showtimeController.js  # Quản lý suất chiếu & thuật toán chống trùng lịch
│   │   └── ticketController.js    # Giữ/nhả ghế Redis, bán vé POS & soát vé
│   ├── middlewares/
│   │   ├── authMiddleware.js      # Xác thực JWT & phân quyền (Customer/Staff/Admin)
│   │   └── autoSyncMiddleware.js  # Tự động đồng bộ trạng thái phim & suất chiếu
│   ├── routes/                    # Định nghĩa các tuyến đường RESTful API
│   └── index.js                   # Entry point: Khởi tạo Express, Socket.IO & Cronjob
├── .gitignore
├── package.json
└── README.md
```

---

## ⚙️ Cài đặt & Khởi chạy

### 1. Yêu cầu hệ thống

- **Node.js** phiên bản `v18.0.0` trở lên.
- Tài khoản/Instance của **PostgreSQL** (khuyên dùng Supabase) và **Redis** (Upstash).
- Khóa API từ **TMDB** và **Google Cloud Console** (nếu dùng đăng nhập Google).

### 2. Các bước cài đặt

```bash
# 1. Clone repository về máy
git clone <repository-url>
cd backend-node

# 2. Cài đặt các thư viện phụ thuộc
npm install

# 3. Tạo file .env ở thư mục gốc và điền đầy đủ thông tin cấu hình (xem mục bên dưới)
cp .env.example .env

# 4. Khởi chạy server
# Chế độ phát triển (tự động reload khi sửa code):
npm run dev

# Chế độ Production:
npm start
```

Server mặc định sẽ chạy tại địa chỉ: `http://localhost:5000`

---

## 🔑 Cấu hình biến môi trường (`.env`)

Tạo tệp `.env` tại thư mục gốc của dự án với các biến cấu hình sau:

```env
# --- CẤU HÌNH SERVER ---
PORT=5000
CORS_ORIGINS=http://localhost:5173
AUTO_SYNC_INTERVAL_MS=60000

# --- CƠ SỞ DỮ LIỆU & CACHE ---
DATABASE_URL=postgresql://postgres.[project-ref]:[password]@aws-0-[region].pooler.supabase.com:6543/postgres
DB_POOL_MAX=10
UPSTASH_REDIS_REST_URL=https://your-instance.upstash.io
UPSTASH_REDIS_REST_TOKEN=your_upstash_redis_rest_token

# --- BẢO MẬT & XÁC THỰC ---
JWT_SECRET=your_jwt_secret_key
JWT_EXPIRES_IN=1d
BCRYPT_SALT_ROUNDS=10
OTP_TTL_SECONDS=300
GOOGLE_CLIENT_ID=your_google_client_id.apps.googleusercontent.com

# --- EMAIL (GMAIL SMTP) ---
EMAIL_USER=your_email@gmail.com
EMAIL_PASS=your_gmail_app_password
EMAIL_FROM_NAME="Cinema Booking"
CONTACT_RECEIVER_EMAIL=contact@example.com

# --- TÍCH HỢP DỊCH VỤ NGOÀI ---
TMDB_API_KEY=your_tmdb_api_key
AI_SERVICE_URL=http://localhost:8000
DEFAULT_POSTER_URL=https://via.placeholder.com/500x750?text=POSTER

# --- CẤU HÌNH VÉ & THANH TOÁN VIETQR ---
SEAT_LOCK_TTL_SECONDS=300
SHOWTIME_CLEANING_MINUTES=30
DEFAULT_TICKET_PRICE=75000
VIP_SEAT_SURCHARGE=15000
COUPLE_SEAT_MULTIPLIER=2
COUPLE_SEAT_SURCHARGE=15000

PAYMENT_WEBHOOK_SECRET=your_payment_webhook_secret
VIETQR_BANK_ID=your_bank_id
VIETQR_BANK_NAME="Your Bank Name"
VIETQR_ACCOUNT_NO=your_bank_account_number
VIETQR_ACCOUNT_NAME="YOUR ACCOUNT NAME"

# --- CẤU HÌNH CHATBOT ---
CHAT_MAX_QUESTION_LENGTH=500
CHAT_CACHE_TTL_MS=60000
CHAT_RATE_LIMIT_WINDOW_MS=60000
CHAT_RATE_LIMIT_MAX=5
```

---

## 🔌 Danh sách API Endpoints

### 1. Xác thực & Tài khoản (`/api/auth`)

| Phương thức | Endpoint           | Quyền hạn | Mô tả                                          |
| :---------- | :----------------- | :-------- | :--------------------------------------------- |
| `POST`      | `/register`        | Public    | Đăng ký tài khoản khách hàng mới               |
| `POST`      | `/login`           | Public    | Đăng nhập (`portal`: `client` hoặc `admin`)    |
| `POST`      | `/google`          | Public    | Đăng nhập / Đăng ký qua Google ID Token        |
| `POST`      | `/forgot-password` | Public    | Gửi mã OTP 6 số về Gmail để khôi phục mật khẩu |
| `POST`      | `/reset-password`  | Public    | Xác thực OTP và đặt lại mật khẩu mới           |
| `POST`      | `/contact`         | Public    | Gửi biểu mẫu liên hệ tới email Ban Quản Trị    |
| `GET`       | `/profile`         | Token     | Lấy thông tin người dùng hiện tại              |
| `PUT`       | `/profile`         | Token     | Cập nhật họ tên, số điện thoại, ngày sinh      |
| `PUT`       | `/change-password` | Token     | Đổi mật khẩu (giới hạn 5 phút/lần)             |
| `PUT`       | `/avatar`          | Token     | Cập nhật đường dẫn ảnh đại diện                |

### 2. Quản lý Phim (`/api/movies`)

| Phương thức | Endpoint       | Quyền hạn | Mô tả                                                           |
| :---------- | :------------- | :-------- | :-------------------------------------------------------------- |
| `GET`       | `/`            | Public    | Lấy danh sách phim (tìm kiếm, lọc trạng thái, phân trang)       |
| `GET`       | `/:id`         | Public    | Xem chi tiết phim, thể loại, diễn viên & điểm đánh giá          |
| `GET`       | `/tmdb/search` | Admin     | Tìm kiếm gợi ý phim từ TMDB API                                 |
| `POST`      | `/fetch-tmdb`  | Admin     | Nhập (Import) dữ liệu phim tự động từ TMDB ID                   |
| `POST`      | `/`            | Admin     | Thêm phim mới thủ công                                          |
| `PUT`       | `/:id`         | Admin     | Cập nhật toàn bộ thông tin phim                                 |
| `PATCH`     | `/:id/status`  | Admin     | Cập nhật trạng thái phim (`Sắp chiếu`, `Đang chiếu`, `Lưu trữ`) |
| `DELETE`    | `/:id`         | Admin     | Xóa phim (chặn xóa nếu đã có suất chiếu)                        |

### 3. Phòng chiếu (`/api/rooms`)

| Phương thức | Endpoint     | Quyền hạn | Mô tả                                               |
| :---------- | :----------- | :-------- | :-------------------------------------------------- |
| `GET`       | `/`          | Public    | Danh sách phòng chiếu kèm thống kê số lượng ghế     |
| `GET`       | `/:id`       | Public    | Chi tiết phòng chiếu và sơ đồ ghế ngồi              |
| `POST`      | `/`          | Admin     | Tạo phòng mới và tự động sinh ghế theo hàng/cột     |
| `PUT`       | `/:id`       | Admin     | Cập nhật tên và trạng thái phòng                    |
| `PUT`       | `/:id/seats` | Admin     | Cấu hình lại loại ghế (`Standard`, `VIP`, `Couple`) |
| `DELETE`    | `/:id`       | Admin     | Xóa phòng chiếu (chặn xóa nếu đã có lịch chiếu)     |

### 4. Suất chiếu (`/api/showtimes`)

| Phương thức | Endpoint          | Quyền hạn | Mô tả                                                         |
| :---------- | :---------------- | :-------- | :------------------------------------------------------------ |
| `GET`       | `/`               | Public    | Danh sách suất chiếu (lọc theo ngày, phòng, phim, phân trang) |
| `GET`       | `/movie/:movieId` | Public    | Lấy các suất chiếu khả dụng của một bộ phim                   |
| `GET`       | `/:id`            | Public    | Chi tiết suất chiếu kèm danh sách ghế đã bán                  |
| `POST`      | `/bulk`           | Admin     | Xếp lịch chiếu hàng loạt (tự động kiểm tra đụng giờ)          |
| `PUT`       | `/:id`            | Admin     | Cập nhật suất chiếu                                           |
| `DELETE`    | `/:id`            | Admin     | Xóa suất chiếu (hoặc chuyển sang `Hủy` nếu đã có vé bán)      |

### 5. Đặt vé & Soát vé (`/api/tickets`)

| Phương thức | Endpoint        | Quyền hạn   | Mô tả                                             |
| :---------- | :-------------- | :---------- | :------------------------------------------------ |
| `POST`      | `/lock-seat`    | Token       | Khóa tạm thời 1 hoặc nhiều ghế trên Redis         |
| `POST`      | `/unlock-seat`  | Token       | Hủy giữ ghế thủ công                              |
| `GET`       | `/my-tickets`   | Token       | Xem lịch sử vé đã đặt của cá nhân                 |
| `POST`      | `/staff-sell`   | Staff/Admin | Bán vé trực tiếp tại quầy (POS)                   |
| `GET`       | `/lookup/:code` | Staff/Admin | Tra cứu thông tin vé theo mã Booking Code hoặc ID |
| `PATCH`     | `/:id/verify`   | Staff/Admin | Xác nhận khách hàng đã vào rạp                    |

### 6. Thanh toán (`/api/payment`)

| Phương thức | Endpoint      | Quyền hạn     | Mô tả                                                   |
| :---------- | :------------ | :------------ | :------------------------------------------------------ |
| `POST`      | `/create-url` | Token         | Khởi tạo thông tin thanh toán & tạo mã QR VietQR        |
| `POST`      | `/webhook`    | Public (HMAC) | Nhận xác nhận thanh toán, xuất vé, nhả lock & cộng điểm |

### 7. Đánh giá, Yêu thích & Chatbot AI

| Phương thức | Endpoint                            | Quyền hạn | Mô tả                                             |
| :---------- | :---------------------------------- | :-------- | :------------------------------------------------ |
| `GET`       | `/api/reviews/movie/:movieId`       | Public    | Lấy danh sách đánh giá của phim                   |
| `GET`       | `/api/reviews/eligibility/:movieId` | Token     | Kiểm tra điều kiện đã mua vé để được đánh giá     |
| `POST`      | `/api/reviews`                      | Token     | Tạo mới hoặc cập nhật đánh giá (có kiểm duyệt AI) |
| `GET`       | `/api/reviews/:reviewId/comments`   | Public    | Lấy cây bình luận thảo luận của bài đánh giá      |
| `POST`      | `/api/reviews/:reviewId/comments`   | Token     | Đăng bình luận hoặc trả lời lồng nhau             |
| `DELETE`    | `/api/reviews/comments/:commentId`  | Token     | Xóa bình luận (chủ sở hữu hoặc Admin)             |
| `GET`       | `/api/favorites`                    | Token     | Lấy danh sách phim yêu thích của người dùng       |
| `POST`      | `/api/favorites/toggle/:movieId`    | Token     | Thêm hoặc bỏ yêu thích phim                       |
| `POST`      | `/api/chat`                         | Token     | Gửi câu hỏi tới Trợ lý AI CINEVIE                 |

### 8. Quản trị hệ thống (`/api/admin`)

| Phương thức | Endpoint            | Quyền hạn | Mô tả                                                         |
| :---------- | :------------------ | :-------- | :------------------------------------------------------------ |
| `GET`       | `/stats`            | Admin     | Lấy số liệu KPI, biểu đồ doanh thu 7 ngày, suất chiếu sắp tới |
| `GET`       | `/health`           | Admin     | Kiểm tra sức khỏe kết nối DB, Redis, AI Service & Socket      |
| `GET`       | `/users`            | Admin     | Danh sách người dùng kèm tổng chi tiêu và số vé               |
| `GET`       | `/users/:id`        | Admin     | Xem chi tiết người dùng và lịch sử đặt vé                     |
| `PATCH`     | `/users/:id/status` | Admin     | Khóa (`Banned`) hoặc mở khóa (`Active`) tài khoản             |
| `PATCH`     | `/users/:id/role`   | Admin     | Phân quyền vai trò (`Customer`, `Staff`, `Admin`)             |
| `GET`       | `/tickets`          | Admin     | Danh sách toàn bộ đơn đặt vé trên hệ thống                    |

---

## ⚡ Sự kiện Socket.IO (Real-time)

Server lắng nghe và phát sóng các sự kiện sau để đồng bộ sơ đồ ghế trực tiếp trên giao diện người dùng:

- **Client gửi lên Server:**
  - `join_showtime` (`showtimeId`): Tham gia vào room của suất chiếu cụ thể.
  - `lockSeat` (`seatId`): Thông báo đang chọn ghế.
  - `unlockSeat` (`seatId`): Thông báo bỏ chọn ghế.
- **Server phát xuống Client:**
  - `seat_locked` (`{ showtime_id, seat_id, status: 'locked' }`): Ghế đang được người khác giữ.
  - `seat_unlocked` (`{ showtime_id, seat_id }`): Ghế đã được nhả ra và có thể đặt lại.
  - `seat_sold` (`{ showtime_id, seat_id, status: 'sold' }`): Ghế đã được thanh toán thành công.
