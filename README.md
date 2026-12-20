# KHÓA LUẬN TỐT NGHIỆP

Đề tài: Xây dựng website thương mại điện tử thời trang cho doanh nghiệp 

Sinh viên thực hiện: Nguyễn Đoàn Trung Trực (MSSV: 24TX810019)

## Giới thiệu

BREEZE là website bán quần áo, giày dép, túi xách và phụ kiện thời trang. Website gồm hai phần:

- Trang cho khách hàng: xem sản phẩm, đặt hàng, theo dõi đơn, đánh giá và liên hệ chăm sóc khách hàng.
- Trang quản trị (`admin.html`): quản lý sản phẩm, đơn hàng, khuyến mãi, kho và người dùng. Có hai vai trò là admin và staff (nhân viên).

Thanh toán và vận chuyển chỉ ở mức mô phỏng, không kết nối cổng thanh toán hay đơn vị vận chuyển thật.

## Công nghệ sử dụng

- **Frontend:** HTML, CSS, JavaScript thuần; EJS cho phần layout dùng chung
- **Backend:** Node.js, Express
- **Cơ sở dữ liệu:** Microsoft SQL Server (thư viện `mssql`)
- **Đăng nhập:** Firebase Authentication (email và mật khẩu), Firebase Admin SDK để xác thực token ở server
- **Bảo mật:** helmet (CSP), express-rate-limit, CORS whitelist, ghi log sự kiện bảo mật
- **Xử lý ảnh:** multer, sharp

## Chức năng chính

**Khách hàng**

- Đăng ký, đăng nhập, đổi mật khẩu
- Xem sản phẩm theo danh mục, tìm kiếm, lọc; sản phẩm có biến thể size và màu
- Giỏ hàng, thanh toán, áp dụng mã giảm giá
- Flash Sale có đếm ngược trên trang chủ
- Theo dõi đơn hàng, trạng thái vận chuyển, hủy đơn, xem hóa đơn
- Đánh giá sản phẩm kèm ảnh
- Hồ sơ cá nhân: ảnh đại diện, sổ địa chỉ, phương thức thanh toán, cài đặt quyền riêng tư, xóa tài khoản
- Chat với bộ phận chăm sóc khách hàng, có tin nhắn tự động
- Thông báo trong web (chuông trên header)
- Giao diện sáng/tối, hai ngôn ngữ Việt/Anh

**Quản trị (admin và staff)**

- Tổng quan và thống kê doanh thu, xuất báo cáo CSV
- Quản lý sản phẩm, đơn hàng, danh sách đen
- Quản lý mã giảm giá và Flash Sale
- Quản lý người dùng, trả lời chat khách hàng, kiểm duyệt đánh giá
- Quản lý nhà cung cấp và phiếu nhập kho
- Nhật ký hoạt động (audit log)
- Phân quyền: staff dùng chung trang quản trị nhưng không được:
  - xóa sản phẩm, xóa đơn hàng
  - gỡ người dùng khỏi danh sách đen, đổi role người dùng, xem chi tiết tài khoản admin
  - thêm, sửa hoặc ngừng hợp tác nhà cung cấp; duyệt hoặc từ chối phiếu nhập
  - tạo hoặc ngưng Flash Sale; xóa hoặc ngưng mã giảm giá
  - xem nhật ký hoạt động của nhóm quản trị (chỉ xem được nhật ký của khách hàng)
- Hàng đợi xử lý nền (bảng `jobs` + worker) cho ảnh đánh giá và số liệu thống kê

## Cấu trúc thư mục

- `client/`: frontend
  - `css/`, `js/`, `img/`: style, script và hình ảnh sản phẩm
  - `admin.html`, `checkout.html`, `invoice.html`: trang quản trị, thanh toán, hóa đơn
  - `js/__tests__/`: test phía client
- `server/`: backend Express
  - `server.js`: file khởi động server
  - `routes/`: các API
  - `lib/`: xử lý nghiệp vụ
  - `middleware/`: xác thực, phân quyền, bảo mật
  - `views/`: các trang EJS (layouts, partials, pages)
  - `db/`: `schema.sql`, `seed.sql`, `migrations/` và script quản lý role
  - `scripts/`: script dựng database và kiểm tra dữ liệu
  - `__tests__/`: test phía server
  - `worker.js`: worker hàng đợi chạy riêng (tùy chọn)
- `start-server.bat`: chạy nhanh server trên Windows

## Cài đặt và chạy

Yêu cầu: Node.js, SQL Server, một project Firebase đã bật đăng nhập bằng Email/Password.

1. Cài thư viện cho server:

   ```bash
   cd server
   npm install
   ```

2. Tạo file `server/.env` bằng cách copy từ `server/.env.example`, sau đó điền thông tin SQL Server (`DB_SERVER`, `DB_NAME`, `DB_USER`, `DB_PASSWORD`), `ADMIN_EMAILS` và `FLASH_HOLD_SECRET`.

   Các biến `HOST`, `ALLOWED_ORIGINS`, `CSP_MODE` có thể để trống khi chạy trên máy local.

3. Tải file service account từ Firebase Console, đặt vào `server/firebase-service-account.json`. Nếu dùng project Firebase khác thì sửa thêm cấu hình trong `client/js/firebase-config.js`.

4. Tạo một database trống trong SQL Server (đặt tên trùng với `DB_NAME`), rồi chạy từ thư mục gốc:

   ```bash
   node server/scripts/setup-db.js --fresh
   ```

   Lệnh này tạo bảng, chạy toàn bộ migration và nạp dữ liệu mẫu. Cờ `--fresh` sẽ xóa dữ liệu cũ, nên chỉ dùng khi dựng database từ đầu. Bỏ cờ này thì chỉ chạy migration.

5. Chạy server:

   ```bash
   cd server
   npm start
   ```

   Hoặc trên Windows chạy file `start-server.bat`. Mặc định web chạy ở `http://localhost:3000`.

6. Cấp quyền quản trị:
   - Email nằm trong `ADMIN_EMAILS` sẽ tự được gán role admin khi đăng nhập.
   - Đổi role cho tài khoản đã có: `node db/set-role.js <email> <customer|staff|admin>` (chạy trong `server/`).
   - Tạo tài khoản staff mới: `node db/create-staff.js <email> "<Tên hiển thị>"` (chạy trong `server/`).

Các file `.env` và `firebase-service-account.json` chứa thông tin bí mật nên không có trong repo.

## Kiểm thử

Chạy từ thư mục gốc:

```bash
node client/js/__tests__/run-all.js
npm --prefix server test
```