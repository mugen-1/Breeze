/*
 * setup-db.js — dựng lại TOÀN BỘ database BreezeShopDB đúng thứ tự.
 *
 * Chạy (từ thư mục gốc project):  node server/scripts/setup-db.js
 * (Cần server/.env đã cấu hình.)
 *
 * VÌ SAO CẦN FILE NÀY:
 *   Thư mục server/db/migrations/ hiện có 17 file, trong đó 6 file đã đánh số
 *   (001..006) trùng nội dung với 6 bản cũ KHÔNG đánh số. Nhưng 5 file chỉ tồn
 *   tại ở dạng không đánh số (payment_methods, user_privacy_settings,
 *   users_avatar_url, orders_user_nullable, remove_personalization) — chạy thiếu
 *   là mất bảng, sai lược đồ so với mô tả trong khoá luận.
 *   Ngoài ra 4 cột (VoucherCode, DiscountAmount, PaymentMethod, IsBlacklisted)
 *   được thêm bằng script .js riêng chứ không phải .sql.
 *
 *   File này gom đúng thứ tự cần chạy vào 1 lệnh duy nhất.
 *
 * AN TOÀN:
 *   - schema.sql + seed.sql XOÁ SẠCH dữ liệu cũ (DROP/DELETE + RESEED). Chỉ chạy
 *     khi muốn dựng lại từ đầu bằng cờ --fresh; mặc định bỏ qua 2 bước này.
 *   - Migration 003 lịch sử có xóa dữ liệu nên chỉ chạy ở chế độ --fresh.
 *   - Dừng ngay khi có bước lỗi, in rõ file nào hỏng.
 */
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

// File nằm ở server/scripts/ nên phải lùi 2 cấp mới ra thư mục gốc project.
const ROOT = path.join(__dirname, '..', '..');
const SERVER = path.join(ROOT, 'server');
// MẶC ĐỊNH = AN TOÀN: chỉ chạy migration, KHÔNG đụng dữ liệu.
// Muốn dựng lại từ đầu (XOÁ SẠCH) phải khai báo rõ --fresh.
const FRESH = process.argv.includes('--fresh');
// Only the disposable historical-chain test stops before the new variant cutover.
const BEFORE_VARIANTS = FRESH && process.argv.includes('--before-variants');

if (!fs.existsSync(SERVER)) {
  console.error('[setup] Không thấy thư mục server/. Đặt file này ở gốc project.');
  process.exit(1);
}
if (!fs.existsSync(path.join(SERVER, '.env'))) {
  console.error('[setup] Thiếu server/.env — hãy copy từ .env.example và điền thông tin SQL Server.');
  process.exit(1);
}

/* Bảng có KHOÁ NGOẠI trỏ tới users/products nhưng KHÔNG nằm trong schema.sql.
   schema.sql chỉ DROP 5 bảng nền (order_items, orders, products, users, categories).
   Nếu 4 bảng dưới đây đang tồn tại thì DROP TABLE users/products sẽ THẤT BẠI vì
   vướng FK -> phải gỡ chúng TRƯỚC. Chỉ chạy ở chế độ --fresh. */
const DROP_DEPENDENTS_SQL = [
  "IF OBJECT_ID('dbo.faqs','U') IS NOT NULL DROP TABLE dbo.faqs;",
  "IF OBJECT_ID('dbo.wishlists','U') IS NOT NULL DROP TABLE dbo.wishlists;",
  "IF OBJECT_ID('dbo.notifications','U') IS NOT NULL DROP TABLE dbo.notifications;",
  "IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name='FK_orders_voucher' AND parent_object_id=OBJECT_ID('dbo.orders')) ALTER TABLE dbo.orders DROP CONSTRAINT FK_orders_voucher;",
  "IF OBJECT_ID('dbo.vouchers','U') IS NOT NULL DROP TABLE dbo.vouchers;",
  "IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name='FK_support_conversations_read_message' AND parent_object_id=OBJECT_ID('dbo.support_conversations')) ALTER TABLE dbo.support_conversations DROP CONSTRAINT FK_support_conversations_read_message;",
  "IF EXISTS (SELECT 1 FROM sys.foreign_keys WHERE name='FK_support_conversations_customer_read' AND parent_object_id=OBJECT_ID('dbo.support_conversations')) ALTER TABLE dbo.support_conversations DROP CONSTRAINT FK_support_conversations_customer_read;",
  "IF OBJECT_ID('dbo.support_guest_sessions','U') IS NOT NULL DROP TABLE dbo.support_guest_sessions;",
  "IF OBJECT_ID('dbo.support_messages','U') IS NOT NULL DROP TABLE dbo.support_messages;",
  "IF OBJECT_ID('dbo.support_conversations','U') IS NOT NULL DROP TABLE dbo.support_conversations;",
  "IF OBJECT_ID('dbo.support_admin_actors','U') IS NOT NULL DROP TABLE dbo.support_admin_actors;",
  "IF OBJECT_ID('dbo.review_replies','U') IS NOT NULL DROP TABLE dbo.review_replies;",
  "IF OBJECT_ID('dbo.review_images','U') IS NOT NULL DROP TABLE dbo.review_images;",
  "IF OBJECT_ID('dbo.reviews','U') IS NOT NULL DROP TABLE dbo.reviews;",
  "IF OBJECT_ID('dbo.payment_transactions','U') IS NOT NULL DROP TABLE dbo.payment_transactions;",
  "IF OBJECT_ID('dbo.order_code_counter','U') IS NOT NULL DROP TABLE dbo.order_code_counter;",
  "IF OBJECT_ID('dbo.cart_items','U')            IS NOT NULL DROP TABLE dbo.cart_items;",
  "IF OBJECT_ID('dbo.delivery_addresses','U')    IS NOT NULL DROP TABLE dbo.delivery_addresses;",
  "IF OBJECT_ID('dbo.payment_methods','U')       IS NOT NULL DROP TABLE dbo.payment_methods;",
  "IF OBJECT_ID('dbo.user_privacy_settings','U') IS NOT NULL DROP TABLE dbo.user_privacy_settings;",
  "IF OBJECT_ID('dbo.inventory_movements','U') IS NOT NULL DROP TABLE dbo.inventory_movements;",
  "IF OBJECT_ID('dbo.purchase_receipt_items','U') IS NOT NULL DROP TABLE dbo.purchase_receipt_items;",
  "IF OBJECT_ID('dbo.purchase_receipts','U') IS NOT NULL DROP TABLE dbo.purchase_receipts;",
  "IF OBJECT_ID('dbo.suppliers','U') IS NOT NULL DROP TABLE dbo.suppliers;",
  "IF OBJECT_ID('dbo.order_items','U') IS NOT NULL DROP TABLE dbo.order_items;",
  "IF OBJECT_ID('dbo.flash_sale_items','U') IS NOT NULL DROP TABLE dbo.flash_sale_items;",
  "IF OBJECT_ID('dbo.flash_sale_versions','U') IS NOT NULL DROP TABLE dbo.flash_sale_versions;",
  "IF OBJECT_ID('dbo.flash_sales','U') IS NOT NULL DROP TABLE dbo.flash_sales;",
  "IF OBJECT_ID('dbo.product_variants','U') IS NOT NULL DROP TABLE dbo.product_variants;",
  "IF OBJECT_ID('dbo.product_color_images','U') IS NOT NULL DROP TABLE dbo.product_color_images;",
  "IF OBJECT_ID('dbo.product_colors','U') IS NOT NULL DROP TABLE dbo.product_colors;",
  'GO',
].join('\n');

const TMP_SQL = path.join(require('os').tmpdir(), `breeze-drop-dependents-${process.pid}.sql`);

/* Thứ tự chạy. type: 'sql' -> qua db/run-sql.js ; 'node' -> chạy trực tiếp */
const STEPS = [
  // --- Gỡ bảng phụ thuộc để schema.sql DROP được (chỉ ở chế độ --fresh) ---
  { type: 'sql', file: TMP_SQL, destructive: true, generated: true,
    desc: 'Gỡ 4 bảng có FK tới users/products (cart_items, delivery_addresses, payment_methods, user_privacy_settings)' },

  // --- Nền: tạo bảng + dữ liệu mẫu (XOÁ dữ liệu cũ) ---
  { type: 'sql', file: 'db/schema.sql', destructive: true,
    desc: 'Tạo 5 bảng nền: categories, products, users, orders, order_items' },
  // seed.sql DELETE FROM dbo.cart_items nên migration 001 phải chạy trước seed.
  { type: 'sql', file: 'db/migrations/001_cart_items.sql',
    desc: 'Bảng cart_items (giỏ hàng phía server)' },
  { type: 'sql', file: 'db/seed.sql', destructive: true,
    desc: 'Nạp 5 danh mục + 50 sản phẩm mẫu' },

  // --- Migration có đánh số ---
  { type: 'sql', file: 'db/migrations/002_orders_status_check.sql',
    desc: 'CHECK constraint cho orders.status (5 trạng thái)' },
  { type: 'sql', file: 'db/migrations/003_remove_nhan.sql', destructive: true,
    desc: 'Migration lịch sử xóa danh mục Nhẫn (chỉ chạy trên database --fresh)' },
  { type: 'sql', file: 'db/migrations/004_rename_giay_giaydep.sql',
    desc: 'Đổi tên danh mục Giày -> Giày & Dép' },
  { type: 'sql', file: 'db/migrations/005_users_profile_fields.sql',
    desc: 'Thêm phone, dob, gender, country vào users' },
  { type: 'sql', file: 'db/migrations/006_delivery_addresses.sql',
    desc: 'Bảng delivery_addresses + chỉ mục duy nhất có điều kiện' },

  // --- Migration CHƯA đánh số (bắt buộc, không có bản đánh số tương ứng) ---
  { type: 'sql', file: 'db/migrations/payment_methods.sql',
    desc: 'Bảng payment_methods (KHÔNG lưu số thẻ đầy đủ / CVV)' },
  { type: 'sql', file: 'db/migrations/user_privacy_settings.sql',
    desc: 'Bảng user_privacy_settings' },
  { type: 'sql', file: 'db/migrations/users_avatar_url.sql',
    desc: 'Thêm cột users.avatar_url' },
  { type: 'sql', file: 'db/migrations/orders_user_nullable.sql',
    desc: 'Cho phép orders.user_id NULL (ẩn danh khi xoá tài khoản)' },
  { type: 'sql', file: 'db/migrations/remove_personalization.sql',
    desc: 'Gỡ cột cá nhân hoá đã bỏ' },

  // --- Cột thêm bằng script .js ---
  { type: 'node', file: 'scripts/add-voucher-columns.js',
    desc: 'Thêm orders.VoucherCode + orders.DiscountAmount' },
  { type: 'node', file: 'scripts/add-payment-method-column.js',
    desc: 'Thêm orders.PaymentMethod' },
  { type: 'node', file: 'scripts/add-blacklist-column.js',
    desc: 'Thêm users.IsBlacklisted (+ seed 1 lần duy nhất)' },
  { type: 'node', file: 'scripts/add-orders-indexes.js',
    desc: 'Chỉ mục IX_orders_status_created' },
  { type: 'sql', file: 'db/migrations/008_orders_state_machine.sql',
    desc: 'Mở rộng CHECK status cho workflow mới, giữ nguyên đơn paid/shipped cũ' },
  { type: 'sql', file: 'db/migrations/009_order_cancellation.sql',
    desc: 'Thêm cancel_reason và cancelled_at nullable cho hủy đơn atomic' },
  { type: 'sql', file: 'db/migrations/010_product_order_integrity.sql',
    desc: 'Khôi phục product có bằng chứng trong Git và lập lại FK order_items -> products' },
  { type: 'sql', file: 'db/migrations/011_inventory_movements.sql',
    desc: 'Inventory ledger và opening balance từ stock hiện tại' },
  { type: 'sql', file: 'db/migrations/012_product_variants.sql',
    desc: 'Base variant, cart/order identity và chuyển ledger sang variant' },
  { type: 'sql', file: 'db/migrations/013_size_variants.sql',
    desc: 'Size identity, order size snapshot và ledger transfer; không chia stock' },
  { type: 'sql', file: 'db/migrations/014_inventory_transfer_types.sql',
    desc: 'Forward-only CHECK cho variant transfer movement types' },
  { type: 'sql', file: 'db/migrations/015_color_variants.sql',
    desc: 'Color metadata, gallery, size × color identity và order snapshot; không chia stock' },
  { type: 'sql', file: 'db/migrations/016_order_shipping.sql',
    desc: 'Order shipping snapshot; historical rows unchanged' },
  { type: 'sql', file: 'db/migrations/017_order_shipping_simulation.sql',
    desc: 'Simulated shipping and business order codes; preserve internal IDs' },
  { type: 'sql', file: 'db/migrations/018_payment_transactions.sql',
    desc: 'Payment transactions (simulation only)' },
  { type: 'sql', file: 'db/migrations/019_reviews.sql',
    desc: 'Review schema and completed-purchase eligibility indexes; no review seeds' },
  { type: 'sql', file: 'db/migrations/020_customer_support.sql',
    desc: 'Customer support storage, sender identity and shared read cursor; no chat seeds' },
  { type: 'sql', file: 'db/migrations/021_support_history_revision.sql',
    desc: 'Persistent revision for merged support history snapshots; no chat seeds' },
  { type: 'sql', file: 'db/migrations/022_security_events.sql',
    desc: 'Bảng SecurityEvents (request đáng ngờ/bị chặn) cho securityLogger; không seed' },
  { type: 'sql', file: 'db/migrations/023_staff_role.sql',
    desc: "CHECK users.role IN ('customer','staff','admin'); dừng nếu có role lạ" },
  { type: 'sql', file: 'db/migrations/024_inventory_order_delete.sql',
    desc: 'Thêm loại movement ORDER_DELETE (xoá đơn chưa rời kho cộng lại tồn); giữ 8 loại cũ' },
  { type: 'sql', file: 'db/migrations/025_audit_logs.sql',
    desc: 'Bảng audit_logs append-only (trigger chặn UPDATE/DELETE, không FK); không seed' },
  { type: 'sql', file: 'db/migrations/026_jobs.sql',
    desc: 'Bảng jobs cho hàng đợi xử lý nền (CHECK type/status/payload, chống trùng khi queued); không seed' },
  { type: 'sql', file: 'db/migrations/027_review_image_status.sql',
    desc: "Cột review_images.status (pending|ready|failed); ảnh đang có = 'ready'" },
  { type: 'sql', file: 'db/migrations/028_stats_snapshots.sql',
    desc: 'Bảng thống kê tính sẵn theo ngày (stats_snapshots, stats_snapshot_products) + chỉ mục orders/order_items; không seed' },
  { type: 'sql', file: 'db/migrations/029_suppliers_purchase_receipts.sql',
    desc: 'Nhà cung cấp + phiếu nhập kho (suppliers, purchase_receipts, purchase_receipt_items) + loại PURCHASE_RECEIPT; không seed' },
  { type: 'sql', file: 'db/migrations/030_flash_sales.sql',
    desc: 'Flash Sale vòng lặp (flash_sales, flash_sale_versions, flash_sale_items) + order_items.flash_sale_id; không seed' },
  { type: 'sql', file: 'db/migrations/031_notifications.sql',
    desc: 'Thông báo (notifications) + support_conversations.customer_read_message_id; không seed' },
  { type: 'sql', file: 'db/migrations/032_vouchers.sql',
    desc: 'Voucher (vouchers) + 3 mã mặc định + orders.voucher_id gán cho đơn cũ + loại thông báo voucher_new' },
  { type: 'sql', file: 'db/migrations/033_support_first_wait_text.sql',
    desc: 'CK_support_messages_system: tin chờ first_wait nhận câu cũ hoặc câu mới; không sửa dữ liệu' },
  { type: 'sql', file: 'db/migrations/034_wishlists.sql',
    desc: 'Thả tim theo biến thể (wishlists) + loại thông báo back_in_stock; không sửa dữ liệu' },
  { type: 'sql', file: 'db/migrations/035_voucher_segments.sql',
    desc: 'CK_vouchers_audience nhận thêm nhóm khách walkin, occasional, loyal; không sửa dữ liệu' },
  { type: 'sql', file: 'db/migrations/036_review_replies.sql',
    desc: 'Bảng phản hồi đánh giá (review_replies) + loại thông báo review_reply; không sửa dữ liệu' },
  { type: 'sql', file: 'db/migrations/037_faqs.sql',
    desc: 'Bảng câu hỏi thường gặp (faqs) + 20 câu mẫu, chỉ nạp khi bảng vừa tạo' },
];

if (FRESH) {
  fs.writeFileSync(TMP_SQL, DROP_DEPENDENTS_SQL, 'utf8');
}
function cleanupTmp() {
  const p = TMP_SQL;
  if (fs.existsSync(p)) { try { fs.unlinkSync(p); } catch (e) { /* bỏ qua */ } }
}

console.log('='.repeat(70));
console.log(' DỰNG DATABASE BreezeShopDB');
console.log(' Chế độ:', FRESH
  ? 'DỰNG LẠI TỪ ĐẦU — XOÁ SẠCH dữ liệu cũ (--fresh)'
  : 'AN TOÀN — chỉ chạy migration, giữ nguyên dữ liệu');
console.log('='.repeat(70));

let done = 0, skipped = 0;

for (let idx = 0; idx < STEPS.length; idx++) {
  const step = STEPS[idx];
  if (BEFORE_VARIANTS && /db\/migrations\/(01[23456789]|02[0-9]|030|031|032|033|034|035|036|037)_/.test(step.file)) {
    skipped++;
    continue;
  }
  const label = `[${String(idx + 1).padStart(2, '0')}/${STEPS.length}]`;
  const full = path.resolve(SERVER, step.file);

  if (step.destructive && !FRESH) {
    console.log(`${label} BỎ QUA (chế độ an toàn): ${step.file}`);
    skipped++;
    continue;
  }
  if (!step.generated && !fs.existsSync(full)) {
    console.error(`${label} KHÔNG THẤY FILE: ${step.file}`);
    cleanupTmp();
    process.exit(1);
  }

  console.log(`${label} ${step.file}`);
  console.log(`        ${step.desc}`);

  try {
    const args = step.type === 'sql'
      ? ['db/run-sql.js', step.file]
      : [step.file];
    execFileSync(process.execPath, args, { cwd: SERVER, stdio: 'pipe' });
    done++;
  } catch (err) {
    console.error(`\n[setup] LỖI ở bước ${idx + 1} — ${step.file}`);
    const out = (err.stdout || '').toString() + (err.stderr || '').toString();
    console.error(out.trim().split('\n').slice(-15).join('\n'));
    cleanupTmp();
    process.exit(1);
  }
}

cleanupTmp();

console.log('='.repeat(70));
console.log(`[setup] XONG: ${done} bước chạy, ${skipped} bước bỏ qua.`);
if (!FRESH) {
  console.log('[setup] (Đã chạy ở chế độ an toàn. Muốn dựng lại từ đầu: node server/scripts/setup-db.js --fresh)');
}
console.log('[setup] Kiểm tra lại:  cd server && node db/verify.js');
console.log('[setup] Cấp quyền admin: cd server && node db/set-role.js <email> admin');
console.log('='.repeat(70));
