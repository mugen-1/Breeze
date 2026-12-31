(function () {
    var STORAGE_KEY = 'ql_lang';
    var DEFAULT = 'en';

    var T = {
        vi: {
            nav: { home: 'Trang Chủ', cat: 'Danh Mục', feedback: 'Phản Hồi', staff: 'Quản Lý NV' },
            mega: { men: 'Sản phẩm', women: 'Nữ', gold: 'Phụ Kiện', handbags: 'Túi Xách', sale: 'Khuyến Mãi' },
            megaItems: { shirt: 'Áo', pants: 'Quần', shoes: 'Giày & Dép', accessory: 'Phụ Kiện' },
            filter: { price: 'Khoảng Giá', all: 'Tất cả', u50: 'Dưới 200.000đ', r5010: '200.000đ – 400.000đ', r10020: '400.000đ – 700.000đ', o200: 'Trên 700.000đ', sort: 'Sắp Xếp', newest: 'Mới nhất', asc: 'Giá tăng dần', desc: 'Giá giảm dần' },
            page: { 'sanpham-ao': 'Áo', 'gold-jewellery': 'Phụ Kiện', 'handbags': 'Túi Xách', 'sanpham-quan': 'Quần', 'sanpham-giay': 'Giày & Dép', 'sale': 'Khuyến Mãi' },
            footer: { home: 'Trang chủ', ret: 'Chính sách đổi trả', ship: 'Chính sách giao hàng', priv: 'Chính sách bảo mật', cart: 'Giỏ Hàng Của Tôi', faq: 'Tôi có thể giúp?', helpTitle: 'Chúng Tôi Có Thể Giúp Bạn?', companyTitle: 'Về Chúng Tôi', langTitle: 'Ngôn Ngữ', countryTitle: 'Quốc Gia/Khu Vực', countryName: 'Việt Nam' },
            fd: { title: 'Lọc & Sắp Xếp', clear: 'Xoá tất cả', price: 'Khoảng Giá', sort: 'Sắp Xếp', newest: 'Mới nhất', asc: 'Giá tăng dần', desc: 'Giá giảm dần', all: 'Tất cả', u50: 'Dưới 200.000đ', r5010: '200.000đ – 400.000đ', r10020: '400.000đ – 700.000đ', o200: 'Trên 700.000đ', btn: 'Lọc & Sắp Xếp', showItems: function (n) { return 'Hiện ' + n + ' sản phẩm →'; }, noProduct: 'Không tìm thấy sản phẩm, xin lỗi vì sự bất tiện này' },
            cart: { add: 'Thêm vào giỏ', added: '✓ Đã thêm' },
            cartPage: {
                heading: 'Giỏ Hàng',
                empty: 'Giỏ hàng của bạn đang trống.',
                continueShopping: 'Tiếp tục mua sắm',
                colProduct: 'Sản phẩm',
                colPrice: 'Đơn giá',
                colQty: 'Số lượng',
                colSubtotal: 'Thành tiền',
                total: 'Tổng cộng:',
                checkout: 'Thanh Toán',
                continueLink: '← Tiếp tục mua sắm',
                removeTitle: 'Xóa',
                checkoutAlert: 'Chức năng thanh toán đang được phát triển!',
                loginRequired: 'Vui lòng đăng nhập để thanh toán.',
                placingOrder: 'Đang tạo đơn hàng...',
                orderSuccess: 'Đặt hàng thành công! Mã đơn #',
                stockError: 'Một số sản phẩm không đủ tồn kho. Vui lòng giảm số lượng rồi thử lại.',
                checkoutFailed: 'Không tạo được đơn hàng. Vui lòng thử lại.',
                viewOrders: 'Xem đơn hàng của tôi →'
            },
            orders: {
                heading: 'Đơn Hàng Của Tôi',
                empty: 'Bạn chưa có đơn hàng nào.',
                loginRequired: 'Vui lòng đăng nhập để xem đơn hàng của bạn.',
                signIn: 'Đăng nhập',
                orderNo: 'Đơn hàng #',
                date: 'Ngày đặt',
                status: 'Trạng thái',
                total: 'Tổng tiền',
                qty: 'SL',
                unitPrice: 'Đơn giá',
                lineTotal: 'Thành tiền',
                continueShopping: '← Tiếp tục mua sắm',
                loadError: 'Không tải được đơn hàng. Kiểm tra server đã chạy chưa?',
                cancelButton: 'Hủy đơn hàng', cancelTitle: 'Hủy đơn hàng?',
                cancelConfirm: 'Bạn có chắc muốn hủy đơn #{id}?',
                cancelReason: 'Lý do hủy', cancelChoose: 'Chọn lý do',
                cancelOther: 'Chi tiết lý do (tối đa 180 ký tự)',
                cancelBack: 'Quay lại', cancelSubmit: 'Xác nhận hủy',
                cancelSaving: 'Đang hủy...', cancelSuccess: 'Đã hủy đơn #{id}.',
                cancelConflict: 'Đơn hàng không còn có thể hủy. Trạng thái đã được cập nhật.',
                cancelError: 'Không thể hủy đơn. Vui lòng thử lại.',
                reasonOptions: { wrong_item: 'Đặt nhầm sản phẩm', change_item: 'Muốn thay đổi size/sản phẩm', change_address: 'Muốn thay đổi địa chỉ giao hàng', no_longer_needed: 'Không còn nhu cầu', other: 'Khác' },
                statusMap: { pending: 'Chờ xử lý', confirmed: 'Đã xác nhận', processing: 'Đang xử lý', shipping: 'Đang giao', completed: 'Hoàn tất', cancelled: 'Đã huỷ', paid: 'Đã thanh toán', shipped: 'Đang giao' }
            },
            drawer: { signin: 'Đăng nhập', orders: 'Đơn hàng của tôi' }
        },
        en: {
            nav: { home: 'Home', cat: 'Categories', feedback: 'Feedback', staff: 'Staff Login' },
            mega: { men: 'Products', women: 'Women', gold: 'Accessories', handbags: 'Handbags', sale: 'Sale' },
            megaItems: { shirt: 'Shirt', pants: 'Pants', shoes: 'Shoes & Sandals', accessory: 'Accessories' },
            filter: { price: 'Price Range', all: 'All', u50: 'Under 200,000đ', r5010: '200,000đ – 400,000đ', r10020: '400,000đ – 700,000đ', o200: 'Over 700,000đ', sort: 'Sort By', newest: 'Newest', asc: 'Price: Low to High', desc: 'Price: High to Low' },
            page: { 'sanpham-ao': 'Shirt', 'gold-jewellery': 'Accessories', 'handbags': 'Handbags', 'sanpham-quan': 'Pants', 'sanpham-giay': 'Shoes & Sandals', 'sale': 'Sale' },
            footer: { home: 'Home', ret: 'Return Policy', ship: 'Shipping Policy', priv: 'Privacy Policy', cart: 'My Cart', faq: 'How can I help?', helpTitle: 'May We Help You?', companyTitle: 'About Us', langTitle: 'Language', countryTitle: 'Country/Region', countryName: 'Vietnam' },
            fd: { title: 'Filter & Sort', clear: 'Clear All', price: 'Price Range', sort: 'Sort By', newest: 'Newest', asc: 'Price: Low to High', desc: 'Price: High to Low', all: 'All', u50: 'Under 200,000đ', r5010: '200,000đ – 400,000đ', r10020: '400,000đ – 700,000đ', o200: 'Over 700,000đ', btn: 'Filter & Sort', showItems: function (n) { return 'Show ' + n + ' items →'; }, noProduct: 'No products found, sorry for the inconvenience' },
            cart: { add: 'Add to cart', added: '✓ Added' },
            cartPage: {
                heading: 'Shopping Cart',
                empty: 'Your cart is empty.',
                continueShopping: 'Continue shopping',
                colProduct: 'Product',
                colPrice: 'Unit Price',
                colQty: 'Quantity',
                colSubtotal: 'Subtotal',
                total: 'Total:',
                checkout: 'Checkout',
                continueLink: '← Continue Shopping',
                removeTitle: 'Remove',
                checkoutAlert: 'Checkout feature is under development!',
                loginRequired: 'Please sign in to checkout.',
                placingOrder: 'Placing order...',
                orderSuccess: 'Order placed! Order #',
                stockError: 'Some items are out of stock. Please reduce the quantity and try again.',
                checkoutFailed: 'Could not place the order. Please try again.',
                viewOrders: 'View my orders →'
            },
            orders: {
                heading: 'My Orders',
                empty: 'You have no orders yet.',
                loginRequired: 'Please sign in to view your orders.',
                signIn: 'Sign In',
                orderNo: 'Order #',
                date: 'Order date',
                status: 'Status',
                total: 'Total',
                qty: 'Qty',
                unitPrice: 'Unit price',
                lineTotal: 'Subtotal',
                continueShopping: '← Continue shopping',
                loadError: 'Could not load orders. Is the server running?',
                cancelButton: 'Cancel order', cancelTitle: 'Cancel this order?',
                cancelConfirm: 'Are you sure you want to cancel order #{id}?',
                cancelReason: 'Reason for cancellation', cancelChoose: 'Choose a reason',
                cancelOther: 'Reason details (up to 180 characters)',
                cancelBack: 'Go back', cancelSubmit: 'Confirm cancellation',
                cancelSaving: 'Cancelling...', cancelSuccess: 'Order #{id} cancelled.',
                cancelConflict: 'This order can no longer be cancelled. Its status has been updated.',
                cancelError: 'Could not cancel the order. Please try again.',
                reasonOptions: { wrong_item: 'Ordered the wrong item', change_item: 'Want to change size/item', change_address: 'Want to change delivery address', no_longer_needed: 'No longer needed', other: 'Other' },
                statusMap: { pending: 'Pending', confirmed: 'Confirmed', processing: 'Processing', shipping: 'Shipping', completed: 'Completed', cancelled: 'Cancelled', paid: 'Paid', shipped: 'Shipping' }
            },
            drawer: { signin: 'Sign In', orders: 'My Orders' },
            policy: {
                'chinhsachdoitra': {
                    title: 'Return Policy',
                    body: `<section>
                <h2>1. Return Conditions</h2>
                <p>
                    Customers should check the condition of the goods and may exchange or return the products
                    right at the time of delivery/receipt in the following cases:
                </p>
                <ul>
                    <li>The goods do not match the type or model in the placed order or as shown on the website at the time of ordering.</li>
                    <li>Insufficient quantity or an incomplete set compared to the order.</li>
                    <li>The external condition is affected, such as torn packaging, peeling, or breakage…</li>
                </ul>
            </section>

            <section>
                <h2>2. Time Limits for Notice and Sending Returned Products</h2>
                <ul>
                    <li>
                        <strong>Return notice period:</strong>
                        within 72 hours of receiving the product in case of missing accessories, gifts, or breakage.
                    </li>
                    <li>
                        <strong>Return shipping period:</strong>
                        within 7 days of receiving the product.
                    </li>
                    <li>
                        <strong>Return location:</strong>
                        Customers may bring the goods directly to our office/store or send them by post.
                    </li>
                </ul>
                <p>
                    If you have any feedback or complaints regarding product quality,
                    please contact our customer care hotline.
                </p>
            </section>`
                },
                'chinhsachgiaohang': {
                    title: 'Shipping Policy',
                    body: `<section>
                <h2>1. Home Delivery and Cash Collection</h2>
                <p>
                    Customers order products on the website and then choose cash on delivery (COD) as the payment method.
                    The payment process is carried out as follows:
                </p>
                <ul>
                    <li>After you place an order successfully, the delivery staff will call you before delivering.</li>
                    <li>The delivery staff will arrive within 48 - 72 working hours after receiving the order request.</li>
                    <li>Pay for and receive the product from the delivery staff.</li>
                </ul>
                <p>Note: For some locations with inconvenient transport, delivery time may take longer than 72 hours.</p>
                <p>We will notify you of these locations.</p>
            </section>

            <section>
                <h2>2. Purchase and Payment at Bookstore Nationwide</h2>
                <p>Customers can visit a Bookstore store to browse and shop.</p>
                <p>The list of Bookstore addresses will be updated on the homepage.</p>
            </section>`
                },
                'chinhsachbaomat': {
                    title: 'Privacy Policy',
                    body: `<section>
                <p>
                    This information privacy policy discloses how the Website (hereinafter referred to as “We”)
                    collects, stores, and processes personal information or data (“Personal Information”) of Customers
                    through the website.
                </p>
                <p>
                    We are committed to using appropriate measures to secure the information you provide as well as to
                    protect it from unauthorized access. However, we cannot guarantee to prevent all unauthorized access.
                    In the event of unauthorized access beyond our control, we shall not be liable in any form for any
                    claims, disputes, or damages arising from or related to such unauthorized access.
                </p>
                <p>
                    You are advised to clearly understand your rights when using the services we provide on this website.
                </p>
                <p>
                    We make the following commitments in accordance with the laws of Vietnam, including the methods
                    we use to protect your information:
                </p>
            </section>

            <section>
                <h2>1. Purpose and Scope of Information Collection</h2>
                <ul>
                    <li>
                        To access and use certain services on the website, you may be required to register personal
                        (member) information with us, including: Email, Full name, Contact phone number, address, company,
                        username, password.
                    </li>
                </ul>
            </section>

            <section>
                <h2>2. Scope of Information Use</h2>
                <p>The purpose of using the information provided by Members is to:</p>
                <ul>
                    <li>Support you in purchasing products.</li>
                    <li>Answer inquiries.</li>
                    <li>
                        Provide you with the latest information on our website, conduct customer surveys, and carry out
                        promotional activities related to the website's products and services if you subscribe to email notifications.
                    </li>
                </ul>
            </section>

            <section>
                <h2>3. Information Retention Period</h2>
                <ul>
                    <li>
                        A Member's personal data will be stored until there is a request for cancellation or the Member
                        logs in and performs the cancellation.
                    </li>
                    <li>
                        In all other cases, the Member's personal information will be kept secure on the website's server.
                    </li>
                </ul>
            </section>

            <section>
                <h2>4. Means and Tools for Users to Access and Edit Their Personal Data</h2>
                <p>
                    Users can log in to their personal account and use the “Update account information” function,
                    or contact us by email or directly request the website administrator to adjust or delete their personal data.
                </p>
            </section>

            <section>
                <h2>5. Commitment to Securing Customer Personal Information</h2>
                <p>
                    For us, the privacy of visitors is extremely important. We will not share your information with any other
                    company except companies and third parties directly involved in delivering what you purchased.
                </p>
                <p>
                    In some special cases, the website may be required to disclose personal information, for example when there
                    are grounds that disclosure is necessary to prevent threats to life and health, or for law enforcement purposes.
                    We are committed to complying with the Privacy Act and the National Privacy Principles.
                </p>
            </section>`
                }
            }
        }
    };

    /* ===== UI dictionary (data-i18n) =====================================
       Từ điển PHẲNG, khoá đặt theo namespace của trang:
         co.*  checkout.html      inv.* invoice.html    adm.* admin.html
         pf.*  profile.html       au.*  login/signup/forgot-password
         ix.*  index.html         sr.*  search.html     pd.*  product.html
         acc.* menu tài khoản (account-menu.js)
       Cách dùng trong HTML:
         data-i18n="key"        -> textContent
         data-i18n-html="key"   -> innerHTML (khi chuỗi có thẻ con)
         data-i18n-ph="key"     -> placeholder
         data-i18n-title="key"  -> title
         data-i18n-aria="key"   -> aria-label
         <body data-i18n-doctitle="key"> -> document.title
       Cách dùng trong JS: window.__i18n.t('key') hoặc t('key', 'mặc định').
    ===================================================================== */
    var UI = { vi: {}, en: {} };

    // Gộp một nhóm khoá (theo trang) vào từ điển phẳng UI.
    function reg(group) {
        Object.keys(group.vi).forEach(function (k) { UI.vi[k] = group.vi[k]; });
        Object.keys(group.en).forEach(function (k) { UI.en[k] = group.en[k]; });
    }

    reg({
    "vi": {
        "paymenttx.heading": "Thông tin thanh toán",
        "paymenttx.legacy": "Đơn cũ chưa có giao dịch thanh toán.",
        "paymenttx.method": "Phương thức",
        "paymenttx.code": "Mã giao dịch",
        "paymenttx.amount": "Số tiền",
        "paymenttx.status": "Trạng thái",
        "paymenttx.created": "Tạo lúc",
        "paymenttx.paidAt": "Thanh toán lúc",
        "paymenttx.pending": "Chờ thanh toán",
        "paymenttx.paid": "Đã thanh toán",
        "paymenttx.failed": "Thanh toán thất bại",
        "paymenttx.cancelled": "Đã hủy",
        "paymenttx.simulation": "Thanh toán mô phỏng — không thu tiền thật.",
        "paymenttx.success": "Mô phỏng thành công",
        "paymenttx.failure": "Mô phỏng thất bại",
        "paymenttx.error": "Không cập nhật được thanh toán. Vui lòng thử lại hoặc xem đơn hàng.",
        "paymenttx.continue": "Xem đơn hàng",
        "paymenttx.checkout": "Thanh toán mô phỏng · Đơn #{id}"
    },
    "en": {
        "paymenttx.heading": "Payment information",
        "paymenttx.legacy": "This older order has no payment transaction.",
        "paymenttx.method": "Method",
        "paymenttx.code": "Transaction code",
        "paymenttx.amount": "Amount",
        "paymenttx.status": "Status",
        "paymenttx.created": "Created at",
        "paymenttx.paidAt": "Paid at",
        "paymenttx.pending": "Awaiting payment",
        "paymenttx.paid": "Paid",
        "paymenttx.failed": "Payment failed",
        "paymenttx.cancelled": "Cancelled",
        "paymenttx.simulation": "Simulated payment — no real money is collected.",
        "paymenttx.success": "Simulate success",
        "paymenttx.failure": "Simulate failure",
        "paymenttx.error": "Could not update payment. Please retry or view your order.",
        "paymenttx.continue": "View orders",
        "paymenttx.checkout": "Simulated payment · Order #{id}"
    }
});

    reg({
    "vi": {
        "report.title": "BÁO CÁO KINH DOANH BREEZE",
        "report.from": "Từ ngày",
        "report.to": "Đến ngày",
        "report.definition": "Quy ước",
        "report.rules": "Doanh thu, khách mua và sản phẩm bán chỉ tính đơn hoàn thành. Tổng đơn gồm mọi trạng thái. Doanh thu tổng gồm phí vận chuyển; doanh thu sản phẩm sau giảm giá, chưa gồm phí vận chuyển.",
        "report.metric": "CHỈ SỐ",
        "report.total": "TỔNG",
        "report.revenue": "Tổng doanh thu (VND)",
        "report.orders": "Tổng số đơn",
        "report.completedOrders": "Đơn hoàn thành",
        "report.cancelledOrders": "Đơn bị hủy",
        "report.customers": "Số khách hàng mua hàng",
        "report.aov": "Giá trị đơn trung bình (VND)",
        "report.productsSold": "Tổng sản phẩm đã bán",
        "report.daily": "DOANH THU THEO NGÀY",
        "report.top": "TOP 10 SẢN PHẨM BÁN CHẠY",
        "report.quantity": "Số lượng bán",
        "report.productRevenue": "Doanh thu sản phẩm (VND, sau giảm giá, chưa gồm phí vận chuyển)",
        "report.exporting": "Đang xuất báo cáo…",
        "report.error": "Không xuất được báo cáo. Vui lòng thử lại.",
        "report.rangeChanged": "Khoảng thời gian đã thay đổi. Vui lòng xuất lại báo cáo."
    },
    "en": {
        "report.title": "BREEZE BUSINESS REPORT",
        "report.from": "From date",
        "report.to": "To date",
        "report.definition": "Definitions",
        "report.rules": "Revenue, buyers and sold products use completed orders only. Total orders include every status. Total revenue includes shipping; product revenue is after discounts and excludes shipping.",
        "report.metric": "METRIC",
        "report.total": "TOTAL",
        "report.revenue": "Total revenue (VND)",
        "report.orders": "Total orders",
        "report.completedOrders": "Completed orders",
        "report.cancelledOrders": "Cancelled orders",
        "report.customers": "Purchasing customers",
        "report.aov": "Average order value (VND)",
        "report.productsSold": "Total products sold",
        "report.daily": "DAILY REVENUE",
        "report.top": "TOP 10 BESTSELLING PRODUCTS",
        "report.quantity": "Units sold",
        "report.productRevenue": "Product revenue (VND, after discounts, excluding shipping)",
        "report.exporting": "Exporting report…",
        "report.error": "Could not export the report. Please retry.",
        "report.rangeChanged": "The date range changed. Please export again."
    }
});

    /* --- Dùng chung: trạng thái đơn, hình thức thanh toán -------------- */
    reg({
        vi: {
            'st.pending': 'Chờ xử lý', 'st.confirmed': 'Đã xác nhận', 'st.processing': 'Đang xử lý', 'st.shipping': 'Đang giao', 'st.paid': 'Đã thanh toán', 'st.shipped': 'Đang giao',
            'st.completed': 'Hoàn tất', 'st.cancelled': 'Đã hủy',
            'pay.visa': 'Thẻ Visa', 'pay.mastercard': 'Thẻ Mastercard',
            'pay.cod': 'Tiền mặt (COD)', 'pay.momo': 'Ví MoMo',
            'com.account': 'Tài khoản', 'com.cart': 'Giỏ hàng', 'com.select': '-- Chọn --',
            'com.loading': 'Đang tải…', 'com.save': 'Lưu', 'com.cancel': 'Hủy', 'com.confirm': 'Xác nhận',
            'com.edit': 'Sửa', 'com.delete': 'Xóa', 'com.close': 'Đóng',
            'com.signin': 'Đăng nhập', 'com.signout': 'Đăng xuất',
            'com.netErr': 'Lỗi kết nối máy chủ', 'com.optional': '(không bắt buộc)',
            'com.items': 'sản phẩm', 'com.free': 'Miễn phí', 'com.vietnam': 'Việt Nam'
        },
        en: {
            'st.pending': 'Pending', 'st.confirmed': 'Confirmed', 'st.processing': 'Processing', 'st.shipping': 'Shipping', 'st.paid': 'Paid', 'st.shipped': 'Shipping',
            'st.completed': 'Completed', 'st.cancelled': 'Cancelled',
            'pay.visa': 'Visa card', 'pay.mastercard': 'Mastercard',
            'pay.cod': 'Cash on delivery (COD)', 'pay.momo': 'MoMo wallet',
            'com.account': 'Account', 'com.cart': 'Cart', 'com.select': '-- Select --',
            'com.loading': 'Loading…', 'com.save': 'Save', 'com.cancel': 'Cancel', 'com.confirm': 'Confirm',
            'com.edit': 'Edit', 'com.delete': 'Delete', 'com.close': 'Close',
            'com.signin': 'Sign In', 'com.signout': 'Sign Out',
            'com.netErr': 'Server connection error', 'com.optional': '(optional)',
            'com.items': 'items', 'com.free': 'Free', 'com.vietnam': 'Vietnam'
        }
    });

    /* --- checkout.html (co.*) ----------------------------------------- */
    reg({
        vi: {
            'co.docTitle': 'Thanh Toán - BREEZE',
            'co.hello': 'Xin chào!',
            'co.helloName': 'Xin chào, {name}!',
            'co.heroTitle': 'THANH TOÁN',
            'co.contact': 'Liên hệ',
            'co.address': 'Địa chỉ',
            'co.shipAddress': 'Địa chỉ giao hàng',
            'co.firstname': 'Tên',
            'co.lastname': 'Họ',
            'co.nameHelp': 'Vui lòng điền đầy đủ Họ và Tên',
            'co.phone': 'Số điện thoại',
            'co.phonePh': 'VD: 0901234567',
            'co.phoneHelp': 'Số điện thoại Việt Nam hoặc quốc tế có mã quốc gia (ví dụ +84).',
            'ship.methods': 'Phương thức giao hàng',
            'ship.ghn': "GHN — Giao hàng tiêu chuẩn",
            'ship.ghtk': "GHTK — Giao hàng tiết kiệm",
            'ship.express': "BREEZE EXPRESS — Giao hàng nhanh",
            'ship.etaGhn': "2–4 ngày",
            'ship.etaGhtk': "3–5 ngày",
            'ship.etaExpress': "1–2 ngày",
            'ship.simulation': "Vận chuyển mô phỏng — phí và thời gian dự kiến dùng để thử nghiệm.",
            'ship.provider': "Đơn vị vận chuyển",
            'ship.tracking': "Mã vận đơn",
            'ship.status': "Trạng thái vận chuyển",
            'ship.eta': "Thời gian dự kiến",
            'ship.update': "Cập nhật vận chuyển",
            'ship.status.pending_pickup': "Chờ lấy hàng",
            'ship.status.picked_up': "Đã lấy hàng",
            'ship.status.in_transit': "Đang vận chuyển",
            'ship.status.out_for_delivery': "Đang giao đến khách",
            'ship.status.delivered': "Đã giao",
            'ship.status.cancelled': "Đã huỷ",
            'co.orderCodeLimit': "lỗi lên đơn",
            'ship.standard': 'Giao hàng tiêu chuẩn',
            'ship.note': 'Ghi chú giao hàng (không bắt buộc)',
            'ship.recipient': 'Người nhận',
            'ship.fee': 'Phí vận chuyển',
            'ship.legacy': 'Chưa có thông tin giao hàng được lưu',
            'ship.invalid': 'Vui lòng kiểm tra thông tin giao hàng và độ dài các ô nhập.',
            'ship.loadError': 'Chưa tải được phương thức giao hàng. Vui lòng tải lại trang.',
            'co.street': 'Số nhà / Tên đường',
            'co.streetHelp': 'Ví dụ: 33 Lê Duẩn, ...',
            'co.building': 'Tên tòa nhà / Số tầng',
            'co.buildingHelp': 'Ví dụ: Tòa nhà chung cư ..., tầng 5',
            'co.city': 'Thành phố / Tỉnh',
            'co.district': 'Quận / Huyện',
            'co.ward': 'Phường / Xã',
            'co.postal': 'Mã bưu chính',
            'co.country': 'Quốc gia',
            'co.payment': 'Thanh toán',
            'co.payMethod': 'Phương thức thanh toán',
            'co.submit': 'Đặt hàng',
            'co.orderInfo': 'Thông tin đơn hàng',
            'co.subtotal': 'Tạm tính',
            'co.shipping': 'Giao hàng',
            'co.discount': 'Giảm giá',
            'co.voucherLabel': 'Mã giảm giá',
            'co.voucherPh': 'Nhập mã',
            'co.voucherApply': 'Áp dụng',
            'co.voucherRemove': 'Xoá mã giảm giá',
            'co.total': 'Tổng',
            'co.emptyItems': 'Chưa có sản phẩm.',
            'co.metaSize': 'Size', 'co.metaColor': 'Màu', 'co.metaQty': 'SL', 'co.you': 'bạn',
            'co.errFirstname': 'Vui lòng nhập Tên',
            'co.errLastname': 'Vui lòng nhập Họ',
            'co.errPhoneEmpty': 'Vui lòng nhập số điện thoại',
            'co.errPhoneBad': 'Số điện thoại không hợp lệ (VD: 0901234567)',
            'co.errStreet': 'Vui lòng nhập số nhà / tên đường',
            'co.errCity': 'Vui lòng chọn Thành phố / Tỉnh',
            'co.errDistrict': 'Vui lòng chọn Quận / Huyện',
            'co.errWard': 'Vui lòng chọn Phường / Xã',
            'co.errPostal': 'Vui lòng chọn Mã bưu chính',
            'co.errPay': 'Vui lòng chọn phương thức thanh toán',
            'co.adminBlocked': 'Tài Khoản Không Đúng — tài khoản quản trị không thể thanh toán đơn hàng.',
            'co.vcRate': 'Bạn thử mã quá nhiều lần, vui lòng đợi một phút.',
            'co.vcCheckErr': 'Không kiểm tra được mã.',
            'co.vcCheckRetry': 'Không kiểm tra được mã, vui lòng thử lại.',
            'co.vcInvalid': 'Mã giảm giá không hợp lệ',
            'co.vcApplyErr': 'Không áp dụng được mã, vui lòng thử lại.',
            'co.vcOk': 'Mã hợp lệ · giảm {amount}. Nhấn Áp dụng.',
            'co.vlTitle': 'Mã đang có',
            'co.vlApplied': 'Đang áp dụng',
            'co.vlPercent': 'Giảm {percent}%',
            'co.vlPercentMax': 'Giảm {percent}%, tối đa {amount}',
            'co.vlAudNew': 'Khách mua lần đầu',
            'co.vlAudReturning': 'Khách đã mua',
            'co.vlItemsMin': 'Từ {n} sản phẩm',
            'co.vlItemsMax': 'Tối đa {n} sản phẩm',
            'co.vlItemsRange': 'Từ {min} đến {max} sản phẩm',
            'co.vlNotFirstOrder': 'Chỉ dành cho khách mua lần đầu',
            'co.vlReturningOnly': 'Chỉ dành cho khách đã mua',
            'co.vlTooFewItems': 'Cần thêm {n} sản phẩm',
            'co.vlTooManyItems': 'Giỏ tối đa {n} sản phẩm',
            'co.vlMinSubtotal': 'Cần thêm {amount}',
            'co.vlUsageLimit': 'Mã đã hết lượt dùng',
            'co.vlCustomerLimit': 'Bạn đã dùng hết lượt cho mã này',
            'co.vlEmptyCart': 'Giỏ hàng trống',
            'co.vlNotEligible': 'Bạn chưa đủ điều kiện dùng mã này',
            'co.vlLoadErr': 'Không tải được danh sách mã. Bạn vẫn có thể tự nhập mã.',
            'co.payTitle': 'Thông tin thanh toán',
            'co.payTitleVisa': 'Thêm thẻ Visa để thanh toán',
            'co.payTitleMastercard': 'Thêm thẻ Mastercard để thanh toán',
            'co.payTitleMomo': 'Thêm số điện thoại MoMo',
            'co.payCardHint': 'Thẻ được lưu vào tài khoản của bạn; chỉ 4 số cuối được giữ lại.',
            'co.paySaveCard': 'Lưu thẻ',
            'co.paySavePhone': 'Lưu số',
            'co.payPhone': 'Số điện thoại MoMo',
            'co.payPhonePh': 'VD: 0901234567',
            'co.payPhoneHint': 'Số này cũng là số điện thoại trong hồ sơ của bạn.',
            'co.payErrPhoneEmpty': 'Vui lòng nhập số điện thoại MoMo',
            'co.payErrPhone': 'Số điện thoại di động không hợp lệ (10 số, đầu 03/05/07/08/09)',
            'co.payErrBrandVisa': 'Số thẻ không phải thẻ Visa',
            'co.payErrBrandMastercard': 'Số thẻ không phải thẻ Mastercard',
            'co.payChecking': 'Đang kiểm tra thông tin thanh toán…',
            'co.payLoadErr': 'Không tải được thông tin thanh toán.',
            'co.paySaveErr': 'Không lưu được, vui lòng thử lại.',
            'co.paySaved': 'Đã lưu {label}',
            'co.payCardLabel': 'thẻ {brand} •••• {last4}',
            'co.payMomoLabel': 'số MoMo {phone}',
            'co.payInfoNeeded': 'Vui lòng lưu thông tin thanh toán để đặt hàng',
            'co.payInfoRequired': 'Tài khoản chưa có thông tin thanh toán hợp lệ cho phương thức này. Vui lòng nhập ở mục Thanh toán rồi đặt hàng lại.'
        },
        en: {
            'co.docTitle': 'Checkout - BREEZE',
            'co.hello': 'Hello!',
            'co.helloName': 'Hello, {name}!',
            'co.heroTitle': 'CHECKOUT',
            'co.contact': 'Contact',
            'co.address': 'Address',
            'co.shipAddress': 'Shipping address',
            'co.firstname': 'First name',
            'co.lastname': 'Last name',
            'co.nameHelp': 'Please enter your full name',
            'co.phone': 'Phone number',
            'co.phonePh': 'e.g. 0901234567',
            'co.phoneHelp': 'Vietnamese number or international number with country code (e.g. +84).',
            'ship.methods': 'Delivery method',
            'ship.ghn': "GHN — Standard delivery",
            'ship.ghtk': "GHTK — Economy delivery",
            'ship.express': "BREEZE EXPRESS — Express delivery",
            'ship.etaGhn': "2–4 days",
            'ship.etaGhtk': "3–5 days",
            'ship.etaExpress': "1–2 days",
            'ship.simulation': "Simulated shipping — fees and delivery estimates are for testing.",
            'ship.provider': "Shipping provider",
            'ship.tracking': "Tracking code",
            'ship.status': "Shipping status",
            'ship.eta': "Estimated delivery",
            'ship.update': "Update shipping",
            'ship.status.pending_pickup': "Awaiting pickup",
            'ship.status.picked_up': "Picked up",
            'ship.status.in_transit': "In transit",
            'ship.status.out_for_delivery': "Out for delivery",
            'ship.status.delivered': "Delivered",
            'ship.status.cancelled': "Cancelled",
            'co.orderCodeLimit': "Could not place order",
            'ship.standard': 'Standard delivery',
            'ship.note': 'Delivery note (optional)',
            'ship.recipient': 'Recipient',
            'ship.fee': 'Shipping fee',
            'ship.legacy': 'No saved delivery information',
            'ship.invalid': 'Please check your delivery details and field lengths.',
            'ship.loadError': 'Delivery methods could not be loaded. Please reload the page.',
            'co.street': 'House number / Street',
            'co.streetHelp': 'Example: 33 Le Duan, ...',
            'co.building': 'Building / Floor',
            'co.buildingHelp': 'Example: ABC Apartment, floor 5',
            'co.city': 'City / Province',
            'co.district': 'District',
            'co.ward': 'Ward',
            'co.postal': 'Postal code',
            'co.country': 'Country',
            'co.payment': 'Payment',
            'co.payMethod': 'Payment method',
            'co.submit': 'Place order',
            'co.orderInfo': 'Order summary',
            'co.subtotal': 'Subtotal',
            'co.shipping': 'Shipping',
            'co.discount': 'Discount',
            'co.voucherLabel': 'Discount code',
            'co.voucherPh': 'Enter code',
            'co.voucherApply': 'Apply',
            'co.voucherRemove': 'Remove discount code',
            'co.total': 'Total',
            'co.emptyItems': 'No items yet.',
            'co.metaSize': 'Size', 'co.metaColor': 'Color', 'co.metaQty': 'Qty', 'co.you': 'you',
            'co.errFirstname': 'Please enter your first name',
            'co.errLastname': 'Please enter your last name',
            'co.errPhoneEmpty': 'Please enter your phone number',
            'co.errPhoneBad': 'Invalid phone number (e.g. 0901234567)',
            'co.errStreet': 'Please enter your house number / street',
            'co.errCity': 'Please select a City / Province',
            'co.errDistrict': 'Please select a District',
            'co.errWard': 'Please select a Ward',
            'co.errPostal': 'Please select a Postal code',
            'co.errPay': 'Please select a payment method',
            'co.adminBlocked': 'Wrong Account — a back-office account cannot place orders.',
            'co.vcRate': 'Too many attempts, please wait a minute.',
            'co.vcCheckErr': 'Could not verify the code.',
            'co.vcCheckRetry': 'Could not verify the code, please try again.',
            'co.vcInvalid': 'Invalid discount code',
            'co.vcApplyErr': 'Could not apply the code, please try again.',
            'co.vcOk': 'Valid code · saves {amount}. Press Apply.',
            'co.vlTitle': 'Available codes',
            'co.vlApplied': 'Applied',
            'co.vlPercent': '{percent}% off',
            'co.vlPercentMax': '{percent}% off, up to {amount}',
            'co.vlAudNew': 'First-time customers',
            'co.vlAudReturning': 'Returning customers',
            'co.vlItemsMin': 'From {n} items',
            'co.vlItemsMax': 'Up to {n} items',
            'co.vlItemsRange': 'From {min} to {max} items',
            'co.vlNotFirstOrder': 'First-time customers only',
            'co.vlReturningOnly': 'Returning customers only',
            'co.vlTooFewItems': 'Add {n} more item(s)',
            'co.vlTooManyItems': 'Cart limit: {n} items',
            'co.vlMinSubtotal': 'Add {amount} more',
            'co.vlUsageLimit': 'This code has been fully used',
            'co.vlCustomerLimit': 'You have used up this code',
            'co.vlEmptyCart': 'Your cart is empty',
            'co.vlNotEligible': 'You are not eligible for this code',
            'co.vlLoadErr': 'Could not load the codes. You can still enter one yourself.',
            'co.payTitle': 'Payment details',
            'co.payTitleVisa': 'Add a Visa card to pay',
            'co.payTitleMastercard': 'Add a Mastercard to pay',
            'co.payTitleMomo': 'Add your MoMo phone number',
            'co.payCardHint': 'The card is saved to your account; only the last 4 digits are kept.',
            'co.paySaveCard': 'Save card',
            'co.paySavePhone': 'Save number',
            'co.payPhone': 'MoMo phone number',
            'co.payPhonePh': 'e.g. 0901234567',
            'co.payPhoneHint': 'This is also the phone number in your profile.',
            'co.payErrPhoneEmpty': 'Please enter your MoMo phone number',
            'co.payErrPhone': 'Invalid mobile number (10 digits, starting with 03/05/07/08/09)',
            'co.payErrBrandVisa': 'This is not a Visa card number',
            'co.payErrBrandMastercard': 'This is not a Mastercard number',
            'co.payChecking': 'Checking your payment details…',
            'co.payLoadErr': 'Could not load your payment details.',
            'co.paySaveErr': 'Could not save, please try again.',
            'co.paySaved': 'Saved {label}',
            'co.payCardLabel': '{brand} card •••• {last4}',
            'co.payMomoLabel': 'MoMo number {phone}',
            'co.payInfoNeeded': 'Please save your payment details to place the order',
            'co.payInfoRequired': 'Your account has no valid payment details for this method. Please enter them in the Payment section and place the order again.'
        }
    });

    /* --- invoice.html (inv.*) ----------------------------------------- */
    reg({
        vi: {
            'inv.docTitle': 'Hoá đơn - BREEZE',
            'inv.docTitleN': 'Hoá đơn #{id} - BREEZE',
            'inv.print': 'In hoá đơn',
            'inv.loading': 'Đang tải hoá đơn…',
            'inv.shopAddr': 'Địa chỉ: 1 Nguyễn Huệ, Quận 1, TP.HCM',
            'inv.shopTel': 'ĐT: 0123456789',
            'inv.title': 'Hoá đơn thanh toán',
            'inv.customer': 'Khách hàng:',
            'inv.phone': 'Số điện thoại:',
            'inv.address': 'Địa chỉ:',
            'inv.date': 'Ngày lập HĐ:',
            'inv.orderNo': 'Mã đơn:',
            'inv.colProduct': 'Sản phẩm',
            'inv.colQty': 'SL',
            'inv.colPrice': 'Đơn giá',
            'inv.colTotal': 'Thành tiền',
            'inv.subtotal': 'Tạm tính:',
            'inv.discount': 'Giảm giá:',
            'inv.discountCode': 'Giảm giá ({code}):',
            'inv.total': 'Tổng tiền:',
            'inv.payMethod': 'Hình thức thanh toán:',
            'inv.thanks': 'Cảm ơn quý khách, hẹn gặp lại!',
            'inv.noLines': '(không có dòng hàng)',
            'inv.guest': 'Khách #{id}',
            'inv.needLogin': 'Bạn cần đăng nhập tài khoản quản trị để xem hoá đơn.',
            'inv.badId': 'Thiếu hoặc sai mã đơn trên đường dẫn (?orderId=...).',
            'inv.notFound': 'Không tìm thấy đơn hàng #{id}.',
            'inv.forbidden': 'Tài khoản của bạn không có quyền xem hoá đơn.',
            'inv.loadErr': 'Không tải được hoá đơn. Vui lòng thử lại.',
            'inv.authErr': 'Không khởi tạo được xác thực. Vui lòng tải lại trang.'
        },
        en: {
            'inv.docTitle': 'Invoice - BREEZE',
            'inv.docTitleN': 'Invoice #{id} - BREEZE',
            'inv.print': 'Print invoice',
            'inv.loading': 'Loading invoice…',
            'inv.shopAddr': 'Address: 1 Nguyen Hue, District 1, Ho Chi Minh City',
            'inv.shopTel': 'Tel: 0123456789',
            'inv.title': 'Payment Invoice',
            'inv.customer': 'Customer:',
            'inv.phone': 'Phone:',
            'inv.address': 'Address:',
            'inv.date': 'Invoice date:',
            'inv.orderNo': 'Order no.:',
            'inv.colProduct': 'Product',
            'inv.colQty': 'Qty',
            'inv.colPrice': 'Unit price',
            'inv.colTotal': 'Subtotal',
            'inv.subtotal': 'Subtotal:',
            'inv.discount': 'Discount:',
            'inv.discountCode': 'Discount ({code}):',
            'inv.total': 'Total:',
            'inv.payMethod': 'Payment method:',
            'inv.thanks': 'Thank you, we hope to see you again!',
            'inv.noLines': '(no line items)',
            'inv.guest': 'Customer #{id}',
            'inv.needLogin': 'You need to sign in with an admin account to view this invoice.',
            'inv.badId': 'Missing or invalid order id in the URL (?orderId=...).',
            'inv.notFound': 'Order #{id} not found.',
            'inv.forbidden': 'Your account is not allowed to view invoices.',
            'inv.loadErr': 'Could not load the invoice. Please try again.',
            'inv.authErr': 'Could not initialise authentication. Please reload the page.'
        }
    });

    /* --- admin.html + admin.js (adm.*) -------------------------------- */
    reg({
        vi: {
            'adm.docTitle': 'Quản Trị - BREEZE',
            'adm.menuToggle': 'Mở/đóng menu',
            'adm.navAria': 'Điều hướng quản trị',
            'adm.searchPh': 'Tìm kiếm...',
            'adm.searchAria': 'Tìm đơn theo mã hoặc khách hàng',
            'adm.notif': 'Thông báo',
            // Sidebar
            'adm.dashboard': 'Tổng quan', 'adm.products': 'Sản phẩm', 'adm.orders': 'Hoá đơn',
            'adm.navGroupProducts': 'Quản lý sản phẩm', 'adm.navGroupOrders': 'Quản lý đơn hàng',
            'adm.navGroupDiscounts': 'Giảm giá', 'adm.navGroupUsers': 'Người dùng', 'adm.navGroupAdmin': 'Admin',
            'adm.statistics': 'Thống kê', 'adm.users': 'Người dùng', 'adm.blacklist': 'Danh sách Đen',
            'adm.reviews': 'Đánh giá', 'adm.reviewsTitle': 'Quản lý đánh giá',
            'adm.reviewsDescription': 'Theo dõi và kiểm soát đánh giá sản phẩm của khách hàng.',
            'adm.reviewRating': 'Đánh giá', 'adm.reviewComment': 'Bình luận',
            'adm.reviewPurchased': 'Đã mua?', 'adm.reviewDate': 'Ngày đánh giá',
            'adm.reviewPurchasedYes': 'Có', 'adm.reviewPurchasedNo': 'Không',
            'adm.reviewVisible': 'Hiển thị', 'adm.reviewHidden': 'Đã ẩn',
            'adm.reviewViewDetail': 'Xem chi tiết', 'adm.reviewDetail': 'Chi tiết đánh giá',
            'adm.reviewImages': 'Hình ảnh đánh giá', 'adm.reviewHide': 'Ẩn', 'adm.reviewUnhide': 'Hiện lại',
            'adm.reviewHideTitle': 'Ẩn đánh giá?',
            'adm.reviewHideDescription': 'Đánh giá này sẽ không còn hiển thị công khai cho khách hàng.',
            'adm.reviewUnhideTitle': 'Hiện lại đánh giá?',
            'adm.reviewUnhideDescription': 'Đánh giá này sẽ hiển thị công khai trở lại cho khách hàng.',
            'adm.reviewsEmpty': 'Chưa có đánh giá nào.',
            'adm.reviewModerationUnavailable': 'Hiện chưa thể thay đổi trạng thái đánh giá.',
            'adm.reviewAll': 'Tất cả', 'adm.reviewLoadError': 'Không tải được đánh giá. Vui lòng thử lại.',
            'adm.reviewModerationError': 'Không thay đổi được trạng thái đánh giá. Vui lòng thử lại.',
            'adm.reviewRetry': 'Thử lại', 'adm.reviewUpdatedAt': 'Cập nhật lần cuối',
            'adm.reviewReplyTitle': 'Phản hồi từ nhân viên', 'adm.reviewReplyLabel': 'Nội dung phản hồi',
            'adm.reviewReplySend': 'Gửi phản hồi', 'adm.reviewReplyHidden': 'Đánh giá đang ẩn nên không thể trả lời',
            'adm.reviewReplyAsk': 'Xóa phản hồi này?',
            'adm.reviewReplyForbidden': 'Bạn không có quyền sửa hoặc xóa phản hồi này', 'adm.reviewReplyGone': 'Phản hồi này không còn tồn tại',
            'adm.reviewGone': 'Đánh giá này không còn tồn tại', 'adm.reviewReplyError': 'Chưa lưu được phản hồi. Vui lòng thử lại',
            'adm.reviewReplyRoleAdmin': 'Admin', 'adm.reviewReplyRoleStaff': 'Staff',
            'adm.reviewReplyEditBy': 'Sửa phản hồi của {name}', 'adm.reviewReplyDeleteBy': 'Xóa phản hồi của {name}',
            // Breadcrumb (đầu mỗi view) — nhãn riêng, tách khỏi key sidebar/h1 dù trùng chữ.
            'adm.crumbHome': 'BREEZE', 'adm.crumbDashboard': 'Dashboard',
            'adm.crumbProducts': 'Sản phẩm', 'adm.crumbOrders': 'Hoá đơn',
            'adm.crumbStatistics': 'Thống kê', 'adm.crumbUsers': 'Người dùng',
            'adm.crumbBlacklist': 'Danh sách Đen', 'adm.crumbProfile': 'Hồ sơ',
            // User card đáy sidebar + section Hồ sơ (chỉ mở từ popup của card)
            'adm.profile': 'Hồ sơ', 'adm.userMenu': 'Menu tài khoản',
            'adm.adminFallback': 'Quản trị viên',
            // Nhãn phụ h2 (khi trùng chữ với h1 mới thêm)
            'adm.productsList': 'Danh sách sản phẩm', 'adm.ordersList': 'Danh sách hoá đơn',
            'adm.usersList': 'Danh sách người dùng', 'adm.cancelledOrders': 'Đơn hàng đã huỷ',
            // Cổng truy cập
            'adm.gateChecking': 'Đang kiểm tra quyền truy cập…',
            'adm.gateLoginTitle': 'Khu vực quản trị',
            'adm.gateLoginMsg': 'Bạn cần đăng nhập bằng tài khoản quản trị để tiếp tục.',
            'adm.gateForbTitle': 'Không có quyền truy cập',
            'adm.gateForbMsg': 'Tài khoản của bạn không có quyền quản trị. Vui lòng liên hệ quản trị viên nếu đây là nhầm lẫn.',
            'adm.backHome': 'Về trang chủ',
            // Dashboard
            'adm.rangeAria': 'Khoảng thời gian',
            'adm.p7': '7 ngày qua', 'adm.p30': '30 ngày qua', 'adm.pMonth': 'Tháng này', 'adm.pYear': 'Năm nay',
            'adm.exportCsv': 'Xuất CSV',
            'adm.kpiRevenue': 'Doanh thu', 'adm.kpiOrders': 'Đơn hàng',
            'adm.kpiCustomers': 'Khách hàng', 'adm.kpiAov': 'Giá trị đơn TB',
            'adm.kpiAovFull': 'Giá trị đơn trung bình',
            'adm.cardRevenue': 'Doanh thu theo ngày',
            'adm.chartAria': 'Biểu đồ doanh thu theo ngày',
            'adm.viewReport': 'Xem báo cáo →', 'adm.viewAll': 'Xem tất cả →',
            'adm.revEmpty': 'Chưa có dữ liệu doanh thu',
            'adm.cardStatus': 'Trạng thái đơn hàng',
            'adm.statusAria': 'Biểu đồ tròn phân bố trạng thái đơn hàng',
            'adm.statusEmpty': 'Chưa có đơn nào trong kỳ',
            'adm.cardTop': 'Sản phẩm bán chạy',
            'adm.cardRecent': 'Đơn hàng gần đây',
            'adm.trendNoData': 'không có dữ liệu kỳ trước',
            'adm.trendUp': 'tăng', 'adm.trendDown': 'giảm', 'adm.trendFlat': 'không đổi',
            'adm.trendVs': '% so với kỳ trước',
            'adm.csvDate': 'Ngày', 'adm.csvRevenue': 'Doanh thu (VND)', 'adm.csvFile': 'doanh-thu',
            'adm.donutOrders': 'đơn',
            'adm.topEmpty': 'Chưa có dữ liệu bán hàng trong kỳ này',
            'adm.topErr': 'Không tải được dữ liệu.',
            'adm.topSold': 'đã bán',
            // Bảng
            'adm.thOrderId': 'Mã đơn', 'adm.thCustomer': 'Khách hàng', 'adm.thDate': 'Ngày',
            'adm.thOrderDate': 'Ngày đặt', 'adm.thStatus': 'Trạng thái', 'adm.thTotal': 'Tổng tiền',
            'adm.thPayMethod': 'Hình thức thanh toán',
            'adm.thImage': 'Ảnh', 'adm.thNameVi': 'Tên (VI)', 'adm.thCategory': 'Danh mục',
            'adm.thPrice': 'Giá', 'adm.thSale': 'Sale', 'adm.thStock': 'Kho',
            'adm.thStockState': 'Tồn kho', 'adm.thActions': 'Thao tác',
            'adm.thProdName': 'Tên sản phẩm', 'adm.thQty': 'Số lượng', 'adm.thRevenue': 'Doanh thu',
            'adm.thEmail': 'Email', 'adm.thName': 'Tên', 'adm.thRole': 'Vai trò',
            'adm.thCreated': 'Ngày tạo', 'adm.thLastLogin': 'Đăng nhập gần nhất', 'adm.thBl': 'Blacklist',
            'adm.thUnitPrice': 'Đơn giá', 'adm.thQtyShort': 'SL', 'adm.thLineTotal': 'Thành tiền',
            // Sản phẩm
            'adm.stockFilterAria': 'Lọc theo tồn kho',
            'adm.fAll': 'Tất cả', 'adm.fLow': 'Sắp hết', 'adm.fOut': 'Hết hàng', 'adm.fOk': 'Còn hàng',
            'adm.addProd': 'Thêm sản phẩm',
            'adm.errLoadProd': 'Không tải được sản phẩm.',
            'adm.pillOn': 'Đang bán', 'adm.pillOff': 'Đã ẩn',
            'adm.emptyLow': 'Không có sản phẩm nào sắp hết',
            'adm.emptyOut': 'Không có sản phẩm nào hết hàng',
            'adm.emptyProd': 'Chưa có sản phẩm nào',
            'adm.modalAdd': 'Thêm sản phẩm', 'adm.modalEdit': 'Sửa sản phẩm #{id}',
            'adm.fSlug': 'Slug', 'adm.slugPh': 'vd: ao-thun-gg-2024',
            'adm.slugHint': 'Chỉ chữ/số và . _ - (không khoảng trắng). Duy nhất.',
            'adm.fCategory': 'Danh mục',
            'adm.fNameVi': 'Tên (Tiếng Việt)', 'adm.fNameEn': 'Tên (English)',
            'adm.fPrice': 'Giá (VND)', 'adm.fSale': 'Giá sale (VND)',
            'adm.fStock': 'Tồn kho',
            'adm.stockReason': 'Lý do điều chỉnh kho', 'adm.stockReasonPh': 'Ví dụ: Nhập thêm hàng',
            'adm.stockReasonHint': 'Bắt buộc khi thay đổi tồn kho.',
            'adm.inventoryHistory': 'Lịch sử kho', 'adm.inventoryTitle': 'Lịch sử tồn kho — {name}',
            'adm.inventoryError': 'Không tải được lịch sử kho.', 'adm.inventoryEmpty': 'Chưa có biến động tồn kho.',
            'adm.invType': 'Loại', 'adm.invDelta': 'Thay đổi', 'adm.invBefore': 'Trước',
            'adm.invAfter': 'Sau', 'adm.invReference': 'Tham chiếu', 'adm.invRefDeleted': '#{id} (đã xoá)',
            'adm.inv.OPENING_BALANCE': 'Số dư ban đầu', 'adm.inv.ORDER_CHECKOUT': 'Đặt hàng',
            'adm.inv.ORDER_CANCEL': 'Hủy đơn', 'adm.inv.ORDER_DELETE': 'Xoá đơn', 'adm.inv.ADMIN_ADJUSTMENT': 'Điều chỉnh kho',
            'adm.inv.PRODUCT_CREATE': 'Tạo sản phẩm',
            'adm.inv.VARIANT_OPENING': 'Số dư variant ban đầu',
            'adm.inv.VARIANT_TRANSFER_OUT': 'Phân bổ từ BASE',
            'adm.inv.VARIANT_TRANSFER_IN': 'Nhận phân bổ theo size',
            'adm.inv.PURCHASE_RECEIPT': 'Nhập hàng từ NCC', 'adm.invReceiptAria': 'Xem phiếu nhập {code}',
            'adm.manageSizes': 'Quản lý size', 'adm.addSize': 'Thêm size',
            'adm.manageColors': 'Quản lý màu', 'adm.addColor': 'Thêm màu',
            'adm.colorName': 'Tên màu', 'adm.colorSwatch': 'Mã màu (tuỳ chọn)',
            'adm.colorStockHint': 'Màu mới có tồn 0. Phân bổ từ BASE hoặc size nguồn; tổng tồn không đổi.',
            'adm.colorSummary': 'Tổng tồn: {total} · Tồn nguồn chưa phân bổ: {source}',
            'adm.colorSource': 'Tồn nguồn', 'adm.colorImages': 'Ảnh theo màu',
            'adm.noColorImages': 'Chưa có ảnh màu; shop dùng ảnh sản phẩm hiện tại.',
            'adm.noColors': 'Chưa cấu hình màu.', 'adm.addImage': 'Thêm ảnh',
            'adm.imageOrder': 'Thứ tự ảnh', 'adm.primaryImage': 'Ảnh chính',
            'adm.removeImageConfirm': 'Gỡ ảnh khỏi màu này? File ảnh vẫn được giữ.',
            'adm.colorAllocate': 'Phân bổ tồn theo màu',
            'adm.colorConfirm': 'Phân bổ {total} sản phẩm sang màu đã chọn?',
            'adm.addAllSizes': 'Thêm các size còn thiếu',
            'adm.sizeStock': 'Tồn kho', 'adm.sizeActive': 'Đang bán', 'adm.sizeAllocate': 'Lấy từ BASE',
            'adm.sizeAllocateConfirm': 'Phân bổ tồn BASE',
            'adm.allocationSuccess': 'Thêm thành công',
            'adm.allocationLastHint': 'Số lượng của lần chuyển gần nhất được giữ lại. Chỉnh ô để nhập số lượng chuyển thêm.',
            'adm.allocationNoChanges': 'Hãy chỉnh số lượng cần chuyển thêm. Số lượng chuyển cũ không được phân bổ lại tự động.',
            'adm.allocationInvalid': 'Số lượng phân bổ phải là số nguyên dương không vượt quá 2.147.483.647.',
            'adm.sizeSummary': 'Tổng tồn kho: {total} · BASE chưa phân bổ: {base}',
            'adm.sizeStockHint': 'Tổng tồn kho tự tính. Điều chỉnh trong Quản lý size/màu.',
            'adm.sizeAllocationHint': 'Tạo size với tồn 0. Phân bổ từ BASE không làm đổi tổng tồn kho.',
            'adm.sizeConfirm': 'Phân bổ {total} sản phẩm từ BASE sang các size đã nhập?',
            'adm.fImages': 'Ảnh (mỗi dòng 1 đường dẫn)',
            'adm.imgHint': 'Đường dẫn tương đối trong client/, mỗi ảnh 1 dòng (hoặc ngăn bằng dấu phẩy).',
            'adm.fDescVi': 'Mô tả (Tiếng Việt)', 'adm.fDescEn': 'Mô tả (English)',
            'adm.fActive': 'Đang bán (hiển thị trên shop)',
            'adm.toastProdAdded': 'Đã thêm sản phẩm', 'adm.toastProdUpdated': 'Đã cập nhật sản phẩm',
            'adm.errCode': 'Lỗi {code}',
            'adm.confirmDelProd': 'Ẩn sản phẩm "{name}" khỏi cửa hàng?\n(Sản phẩm và lịch sử đơn hàng vẫn được giữ.)',
            'adm.delFail': 'Ẩn sản phẩm thất bại',
            'adm.softDeleted': 'Đã ẩn sản phẩm',
            'adm.prodDeleted': 'Đã xóa sản phẩm',
            // Hoá đơn
            'adm.statusFilterAria': 'Lọc theo trạng thái', 'adm.allStatus': 'Tất cả trạng thái',
            'adm.errLoadOrders': 'Không tải được đơn hàng.',
            'adm.voucherLine': 'Mã giảm giá:', 'adm.discountWord': 'Giảm', 'adm.cancelReason': 'Lý do hủy',
            'adm.btnInvoice': 'Xuất hoá đơn', 'adm.btnDetail': 'Chi tiết',
            'adm.noLines': '(không có dòng hàng)',
            'adm.emptyOrderSearch': 'Không tìm thấy đơn phù hợp.',
            'adm.emptyOrders': 'Chưa có đơn hàng nào.',
            'adm.pgPrev': '← Trước', 'adm.pgNext': 'Sau →', 'adm.pgPage': 'Trang',
            'adm.confirmDelOrder': 'Xoá hẳn đơn hàng?',
            'adm.delOrderFail': 'Xoá thất bại', 'adm.orderDeleted': 'Đã xoá đơn #{id}',
            'adm.updFail': 'Cập nhật thất bại', 'adm.statusUpdated': 'Đã cập nhật trạng thái đơn #{id}',
            // Thống kê
            'adm.statTitle': 'Thống kê sản phẩm bán được',
            'adm.totalRevenue': 'Tổng doanh thu',
            'adm.errLoadStats': 'Không tải được thống kê.',
            'adm.emptyStats': 'Không có dữ liệu trong khoảng thời gian này',
            // Người dùng
            'adm.errLoadUsers': 'Không tải được người dùng.',
            'adm.roleAdmin': 'Admin', 'adm.roleCustomer': 'Khách hàng', 'adm.roleStaff': 'Nhân viên',
            'adm.logoAdmin': 'Admin', 'adm.logoStaff': 'Staff',   // chữ nhỏ cạnh logo; CSS tự in hoa
            'adm.emptyUsers': 'Chưa có người dùng nào.',
            'adm.userSegment': 'Nhóm khách', 'adm.userSegmentAll': 'Tất cả',
            'adm.thSegment': 'Nhóm', 'adm.thCompletedOrders': 'Đơn hoàn tất', 'adm.thTotalSpent': 'Tổng chi tiêu',
            'adm.emptySegment': 'Không có khách nào trong nhóm này',
            'adm.customerTitle': 'Chi tiết khách hàng',
            'adm.customerId': 'ID khách hàng', 'adm.customerStatus': 'Trạng thái tài khoản',
            'adm.customerActive': 'Hoạt động', 'adm.customerTotalOrders': 'Tổng đơn',
            'adm.customerTotalSpent': 'Tổng đã mua', 'adm.customerOrders': 'Lịch sử đơn hàng',
            'adm.customerViewOrder': 'Xem đơn', 'adm.customerEmptyOrders': 'Chưa có đơn hàng.',
            'adm.customerNotFound': 'Không tìm thấy khách hàng.',
            'adm.customerLoadError': 'Không tải được chi tiết khách hàng. Vui lòng thử lại.',
            'adm.customerRetry': 'Thử lại',
            'adm.inBlacklist': 'Trong danh sách đen', 'adm.addBlacklist': 'Thêm vào Blacklist',
            'adm.confirmBl': 'Đưa tài khoản này vào danh sách đen? Họ sẽ không thể thêm giỏ hàng / thanh toán cho tới khi được gỡ.',
            'adm.blFail': 'Thêm thất bại', 'adm.blOk': 'Đã đưa vào danh sách đen',
            // Danh sách đen
            'adm.errLoadBl': 'Không tải được danh sách đen.',
            'adm.emptyBl': 'Danh sách đen đang trống.',
            'adm.noCancelled': 'Chưa có đơn huỷ', 'adm.btnRelease': 'Gỡ Tài Khoản',
            'adm.confirmRelease': 'Gỡ tài khoản này khỏi danh sách đen? Khách sẽ được thêm giỏ hàng / thanh toán trở lại.',
            'adm.relFail': 'Gỡ thất bại', 'adm.relOk': 'Đã gỡ tài khoản khỏi danh sách đen',
            'adm.authNotReady': 'AuthHelper chưa sẵn sàng'
        },
        en: {
            'adm.docTitle': 'Admin - BREEZE',
            'adm.menuToggle': 'Open/close menu',
            'adm.navAria': 'Admin navigation',
            'adm.searchPh': 'Search...',
            'adm.searchAria': 'Search orders by id or customer',
            'adm.notif': 'Notifications',
            'adm.dashboard': 'Overview', 'adm.products': 'Products', 'adm.orders': 'Invoices',
            'adm.navGroupProducts': 'Product management', 'adm.navGroupOrders': 'Order management',
            'adm.navGroupDiscounts': 'Discounts', 'adm.navGroupUsers': 'Users', 'adm.navGroupAdmin': 'Admin',
            'adm.statistics': 'Statistics', 'adm.users': 'Users', 'adm.blacklist': 'Blacklist',
            'adm.reviews': 'Reviews', 'adm.reviewsTitle': 'Review management',
            'adm.reviewsDescription': 'Monitor and moderate customer product reviews.',
            'adm.reviewRating': 'Rating', 'adm.reviewComment': 'Comment',
            'adm.reviewPurchased': 'Purchased?', 'adm.reviewDate': 'Review date',
            'adm.reviewPurchasedYes': 'Yes', 'adm.reviewPurchasedNo': 'No',
            'adm.reviewVisible': 'Visible', 'adm.reviewHidden': 'Hidden',
            'adm.reviewViewDetail': 'View details', 'adm.reviewDetail': 'Review details',
            'adm.reviewImages': 'Review images', 'adm.reviewHide': 'Hide', 'adm.reviewUnhide': 'Unhide',
            'adm.reviewHideTitle': 'Hide review?',
            'adm.reviewHideDescription': 'This review will no longer be publicly visible to customers.',
            'adm.reviewUnhideTitle': 'Unhide review?',
            'adm.reviewUnhideDescription': 'This review will be publicly visible to customers again.',
            'adm.reviewsEmpty': 'No reviews yet.',
            'adm.reviewModerationUnavailable': 'Review visibility cannot be changed yet.',
            'adm.reviewAll': 'All', 'adm.reviewLoadError': 'Unable to load reviews. Please try again.',
            'adm.reviewModerationError': 'Unable to change review visibility. Please try again.',
            'adm.reviewRetry': 'Retry', 'adm.reviewUpdatedAt': 'Last updated',
            'adm.reviewReplyTitle': 'Reply from staff', 'adm.reviewReplyLabel': 'Reply content',
            'adm.reviewReplySend': 'Send reply', 'adm.reviewReplyHidden': 'This review is hidden and cannot be replied to',
            'adm.reviewReplyAsk': 'Delete this reply?',
            'adm.reviewReplyForbidden': 'You cannot edit or delete this reply', 'adm.reviewReplyGone': 'This reply no longer exists',
            'adm.reviewGone': 'This review no longer exists', 'adm.reviewReplyError': 'Could not save the reply. Please try again',
            'adm.reviewReplyRoleAdmin': 'Admin', 'adm.reviewReplyRoleStaff': 'Staff',
            'adm.reviewReplyEditBy': 'Edit reply by {name}', 'adm.reviewReplyDeleteBy': 'Delete reply by {name}',
            'adm.crumbHome': 'BREEZE', 'adm.crumbDashboard': 'Dashboard',
            'adm.crumbProducts': 'Products', 'adm.crumbOrders': 'Invoices',
            'adm.crumbStatistics': 'Statistics', 'adm.crumbUsers': 'Users',
            'adm.crumbBlacklist': 'Blacklist', 'adm.crumbProfile': 'Profile',
            'adm.profile': 'Profile', 'adm.userMenu': 'Account menu',
            'adm.adminFallback': 'Administrator',
            'adm.productsList': 'Product list', 'adm.ordersList': 'Invoice list',
            'adm.usersList': 'User list', 'adm.cancelledOrders': 'Cancelled orders',
            'adm.gateChecking': 'Checking access rights…',
            'adm.gateLoginTitle': 'Admin area',
            'adm.gateLoginMsg': 'You need to sign in with an admin account to continue.',
            'adm.gateForbTitle': 'Access denied',
            'adm.gateForbMsg': 'Your account does not have admin rights. Please contact an administrator if this is a mistake.',
            'adm.backHome': 'Back to home',
            'adm.rangeAria': 'Date range',
            'adm.p7': 'Last 7 days', 'adm.p30': 'Last 30 days', 'adm.pMonth': 'This month', 'adm.pYear': 'This year',
            'adm.exportCsv': 'Export CSV',
            'adm.kpiRevenue': 'Revenue', 'adm.kpiOrders': 'Orders',
            'adm.kpiCustomers': 'Customers', 'adm.kpiAov': 'Avg. order value',
            'adm.kpiAovFull': 'Average order value',
            'adm.cardRevenue': 'Daily revenue',
            'adm.chartAria': 'Daily revenue chart',
            'adm.viewReport': 'View report →', 'adm.viewAll': 'View all →',
            'adm.revEmpty': 'No revenue data yet',
            'adm.cardStatus': 'Order status',
            'adm.statusAria': 'Donut chart of order status distribution',
            'adm.statusEmpty': 'No orders in this period',
            'adm.cardTop': 'Best sellers',
            'adm.cardRecent': 'Recent orders',
            'adm.trendNoData': 'no data for the previous period',
            'adm.trendUp': 'up', 'adm.trendDown': 'down', 'adm.trendFlat': 'unchanged',
            'adm.trendVs': '% vs previous period',
            'adm.csvDate': 'Date', 'adm.csvRevenue': 'Revenue (VND)', 'adm.csvFile': 'revenue',
            'adm.donutOrders': 'orders',
            'adm.topEmpty': 'No sales data in this period',
            'adm.topErr': 'Could not load data.',
            'adm.topSold': 'sold',
            'adm.thOrderId': 'Order ID', 'adm.thCustomer': 'Customer', 'adm.thDate': 'Date',
            'adm.thOrderDate': 'Order date', 'adm.thStatus': 'Status', 'adm.thTotal': 'Total',
            'adm.thPayMethod': 'Payment method',
            'adm.thImage': 'Image', 'adm.thNameVi': 'Name (VI)', 'adm.thCategory': 'Category',
            'adm.thPrice': 'Price', 'adm.thSale': 'Sale', 'adm.thStock': 'Stock',
            'adm.thStockState': 'Inventory', 'adm.thActions': 'Actions',
            'adm.thProdName': 'Product name', 'adm.thQty': 'Quantity', 'adm.thRevenue': 'Revenue',
            'adm.thEmail': 'Email', 'adm.thName': 'Name', 'adm.thRole': 'Role',
            'adm.thCreated': 'Created', 'adm.thLastLogin': 'Last sign-in', 'adm.thBl': 'Blacklist',
            'adm.thUnitPrice': 'Unit price', 'adm.thQtyShort': 'Qty', 'adm.thLineTotal': 'Subtotal',
            'adm.stockFilterAria': 'Filter by inventory',
            'adm.fAll': 'All', 'adm.fLow': 'Low stock', 'adm.fOut': 'Out of stock', 'adm.fOk': 'In stock',
            'adm.addProd': 'Add product',
            'adm.errLoadProd': 'Could not load products.',
            'adm.pillOn': 'On sale', 'adm.pillOff': 'Hidden',
            'adm.emptyLow': 'No products are low on stock',
            'adm.emptyOut': 'No products are out of stock',
            'adm.emptyProd': 'No products yet',
            'adm.modalAdd': 'Add product', 'adm.modalEdit': 'Edit product #{id}',
            'adm.fSlug': 'Slug', 'adm.slugPh': 'e.g. ao-thun-gg-2024',
            'adm.slugHint': 'Letters/digits and . _ - only (no spaces). Must be unique.',
            'adm.fCategory': 'Category',
            'adm.fNameVi': 'Name (Vietnamese)', 'adm.fNameEn': 'Name (English)',
            'adm.fPrice': 'Price (VND)', 'adm.fSale': 'Sale price (VND)',
            'adm.fStock': 'Stock',
            'adm.stockReason': 'Inventory adjustment reason', 'adm.stockReasonPh': 'For example: New stock received',
            'adm.stockReasonHint': 'Required when stock changes.',
            'adm.inventoryHistory': 'Stock history', 'adm.inventoryTitle': 'Inventory history — {name}',
            'adm.inventoryError': 'Could not load inventory history.', 'adm.inventoryEmpty': 'No inventory movements yet.',
            'adm.invType': 'Type', 'adm.invDelta': 'Change', 'adm.invBefore': 'Before',
            'adm.invAfter': 'After', 'adm.invReference': 'Reference', 'adm.invRefDeleted': '#{id} (deleted)',
            'adm.inv.OPENING_BALANCE': 'Opening balance', 'adm.inv.ORDER_CHECKOUT': 'Order checkout',
            'adm.inv.ORDER_CANCEL': 'Order cancellation', 'adm.inv.ORDER_DELETE': 'Order deletion', 'adm.inv.ADMIN_ADJUSTMENT': 'Inventory adjustment',
            'adm.inv.PRODUCT_CREATE': 'Product created',
            'adm.inv.VARIANT_OPENING': 'Variant opening balance',
            'adm.inv.VARIANT_TRANSFER_OUT': 'Transfer out of BASE',
            'adm.inv.VARIANT_TRANSFER_IN': 'Transfer into size',
            'adm.inv.PURCHASE_RECEIPT': 'Supplier receipt', 'adm.invReceiptAria': 'View stock receipt {code}',
            'adm.manageSizes': 'Manage sizes', 'adm.addSize': 'Add size',
            'adm.manageColors': 'Manage colors', 'adm.addColor': 'Add color',
            'adm.colorName': 'Color name', 'adm.colorSwatch': 'Swatch (optional)',
            'adm.colorStockHint': 'New colors start at zero. Allocate from BASE or a source size; total stock stays unchanged.',
            'adm.colorSummary': 'Total stock: {total} · Unallocated source stock: {source}',
            'adm.colorSource': 'Source stock', 'adm.colorImages': 'Color images',
            'adm.noColorImages': 'No color images yet; the shop uses existing product images.',
            'adm.noColors': 'No colors configured.', 'adm.addImage': 'Add image',
            'adm.imageOrder': 'Image order', 'adm.primaryImage': 'Primary image',
            'adm.removeImageConfirm': 'Remove this color image association? The image file remains.',
            'adm.colorAllocate': 'Allocate stock to colors',
            'adm.colorConfirm': 'Allocate {total} items to the selected colors?',
            'adm.addAllSizes': 'Add missing sizes',
            'adm.sizeStock': 'Stock', 'adm.sizeActive': 'Active', 'adm.sizeAllocate': 'From BASE',
            'adm.sizeAllocateConfirm': 'Allocate BASE stock',
            'adm.allocationSuccess': 'Added successfully',
            'adm.allocationLastHint': 'The last transfer quantity is retained. Edit the field to enter another transfer quantity.',
            'adm.allocationNoChanges': 'Edit the quantity to transfer more stock. Previous transfers are not automatically repeated.',
            'adm.allocationInvalid': 'Allocation quantity must be a positive integer no greater than 2,147,483,647.',
            'adm.sizeSummary': 'Total stock: {total} · Unallocated BASE: {base}',
            'adm.sizeStockHint': 'Total stock is calculated. Adjust it in Manage sizes/colors.',
            'adm.sizeAllocationHint': 'New sizes start at zero stock. Allocation keeps physical stock unchanged.',
            'adm.sizeConfirm': 'Allocate {total} items from BASE to the entered sizes?',
            'adm.fImages': 'Images (one path per line)',
            'adm.imgHint': 'Paths relative to client/, one image per line (or comma separated).',
            'adm.fDescVi': 'Description (Vietnamese)', 'adm.fDescEn': 'Description (English)',
            'adm.fActive': 'On sale (visible in the shop)',
            'adm.toastProdAdded': 'Product added', 'adm.toastProdUpdated': 'Product updated',
            'adm.errCode': 'Error {code}',
            'adm.confirmDelProd': 'Hide product "{name}" from the shop?\n(The product and order history will be retained.)',
            'adm.delFail': 'Could not hide product',
            'adm.softDeleted': 'Product hidden',
            'adm.prodDeleted': 'Product deleted',
            'adm.statusFilterAria': 'Filter by status', 'adm.allStatus': 'All statuses',
            'adm.errLoadOrders': 'Could not load orders.',
            'adm.voucherLine': 'Discount code:', 'adm.discountWord': 'Saved', 'adm.cancelReason': 'Cancellation reason',
            'adm.btnInvoice': 'Print invoice', 'adm.btnDetail': 'Details',
            'adm.noLines': '(no line items)',
            'adm.emptyOrderSearch': 'No matching orders found.',
            'adm.emptyOrders': 'No orders yet.',
            'adm.pgPrev': '← Prev', 'adm.pgNext': 'Next →', 'adm.pgPage': 'Page',
            'adm.confirmDelOrder': 'Permanently delete this order?',
            'adm.delOrderFail': 'Delete failed', 'adm.orderDeleted': 'Order #{id} deleted',
            'adm.updFail': 'Update failed', 'adm.statusUpdated': 'Status updated for order #{id}',
            'adm.statTitle': 'Product sales statistics',
            'adm.totalRevenue': 'Total revenue',
            'adm.errLoadStats': 'Could not load statistics.',
            'adm.emptyStats': 'No data in this period',
            'adm.errLoadUsers': 'Could not load users.',
            'adm.roleAdmin': 'Admin', 'adm.roleCustomer': 'Customer', 'adm.roleStaff': 'Staff',
            'adm.logoAdmin': 'Admin', 'adm.logoStaff': 'Staff',
            'adm.emptyUsers': 'No users yet.',
            'adm.userSegment': 'Customer group', 'adm.userSegmentAll': 'All',
            'adm.thSegment': 'Group', 'adm.thCompletedOrders': 'Completed orders', 'adm.thTotalSpent': 'Total spent',
            'adm.emptySegment': 'No customers in this group',
            'adm.customerTitle': 'Customer details',
            'adm.customerId': 'Customer ID', 'adm.customerStatus': 'Account status',
            'adm.customerActive': 'Active', 'adm.customerTotalOrders': 'Total orders',
            'adm.customerTotalSpent': 'Total spent', 'adm.customerOrders': 'Order history',
            'adm.customerViewOrder': 'View order', 'adm.customerEmptyOrders': 'No orders yet.',
            'adm.customerNotFound': 'Customer not found.',
            'adm.customerLoadError': 'Could not load customer details. Please try again.',
            'adm.customerRetry': 'Try again',
            'adm.inBlacklist': 'Blacklisted', 'adm.addBlacklist': 'Add to blacklist',
            'adm.confirmBl': 'Blacklist this account? They will not be able to add to cart or check out until released.',
            'adm.blFail': 'Failed to add', 'adm.blOk': 'Account blacklisted',
            'adm.errLoadBl': 'Could not load the blacklist.',
            'adm.emptyBl': 'The blacklist is empty.',
            'adm.noCancelled': 'No cancelled orders', 'adm.btnRelease': 'Release account',
            'adm.confirmRelease': 'Release this account from the blacklist? They will be able to add to cart and check out again.',
            'adm.relFail': 'Release failed', 'adm.relOk': 'Account released from the blacklist',
            'adm.authNotReady': 'AuthHelper is not ready'
        }
    });

    /* --- profile.html + payment-methods.js (pf.*) --------------------- */
    reg({
        vi: {
            'pf.docTitle': 'Cài Đặt Tài Khoản - BREEZE',
            'pf.title': 'Cài Đặt Tài Khoản',
            'pf.needLogin': 'Vui lòng đăng nhập để xem cài đặt tài khoản.',
            'pf.navAria': 'Điều hướng cài đặt tài khoản',
            // Sidebar
            'pf.navAccount': 'Chi tiết tài khoản',
            'pf.navAddresses': 'Địa chỉ giao hàng',
            'pf.navPayments': 'Phương thức thanh toán',
            'pf.navTheme': 'Giao diện',
            'pf.navPrivacy': 'Quyền riêng tư',
            // Chi tiết tài khoản
            'pf.acctInfo': 'Thông tin tài khoản',
            'pf.fullname': 'Họ tên',
            'pf.password': 'Mật khẩu',
            'pf.change': 'Đổi',
            'pf.createdAt': 'Ngày tạo tài khoản',
            'pf.lastLogin': 'Đăng nhập gần nhất',
            'pf.personalInfo': 'Thông tin cá nhân',
            'pf.phone': 'Số điện thoại',
            'pf.notSet': 'Chưa cập nhật',
            'pf.dob': 'Ngày sinh',
            'pf.gender': 'Giới tính',
            'pf.genderNone': 'Chưa chọn',
            'pf.genderMale': 'Nam',
            'pf.genderFemale': 'Nữ',
            'pf.genderOther': 'Khác',
            'pf.country': 'Quốc gia / Khu vực',
            'pf.countryNone': '— Chọn quốc gia —',
            'pf.cVN': 'Việt Nam', 'pf.cUS': 'Hoa Kỳ', 'pf.cJP': 'Nhật Bản',
            'pf.cKR': 'Hàn Quốc', 'pf.cSG': 'Singapore',
            'pf.saveChanges': 'Lưu thay đổi',
            'pf.saving': 'Đang lưu…',
            'pf.myCart': 'Giỏ hàng của tôi',
            'pf.myOrders': 'Đơn hàng của tôi',
            'pf.continueShopping': '← Tiếp tục mua sắm',
            'pf.errPhone': 'Số điện thoại không hợp lệ',
            'pf.errDob': 'Ngày sinh không hợp lệ',
            'pf.errDobFuture': 'Ngày sinh không thể ở tương lai',
            'pf.savedChanges': 'Đã lưu thay đổi',
            'pf.errSaveChanges': 'Không lưu được thay đổi',
            'pf.you': 'bạn',
            // Địa chỉ
            'pf.addrDesc': 'Quản lý các địa chỉ giao hàng đã lưu. Địa chỉ mặc định sẽ được điền sẵn khi thanh toán.',
            'pf.addAddress': 'Thêm địa chỉ',
            'pf.addrLoadErr': 'Không tải được danh sách địa chỉ. Vui lòng thử lại.',
            'pf.retry': 'Thử lại',
            'pf.addrEmptyTitle': 'Bạn chưa lưu địa chỉ giao hàng nào',
            'pf.addrEmptyDesc': 'Thêm địa chỉ để việc thanh toán ở lần mua kế tiếp nhanh hơn.',
            'pf.addrListAria': 'Địa chỉ đã lưu',
            'pf.addrLoading': 'Đang tải danh sách địa chỉ…',
            'pf.default': 'Mặc định',
            'pf.setDefault': 'Đặt làm mặc định',
            'pf.editAddress': 'Sửa địa chỉ',
            'pf.saveAddress': 'Lưu địa chỉ',
            'pf.recipient': 'Tên người nhận',
            'pf.line1': 'Địa chỉ (số nhà, tên đường)',
            'pf.line2': 'Căn hộ, toà nhà',
            'pf.optional': '(tuỳ chọn)',
            'pf.ward': 'Phường / Xã',
            'pf.district': 'Quận / Huyện',
            'pf.city': 'Tỉnh / Thành phố',
            'pf.postal': 'Mã bưu chính',
            'pf.setDefaultAddr': 'Đặt làm địa chỉ mặc định',
            'pf.isDefaultHint': 'Đây đang là địa chỉ mặc định của bạn.',
            'pf.errRecipient': 'Vui lòng nhập tên người nhận',
            'pf.errPhoneEmpty': 'Vui lòng nhập số điện thoại',
            'pf.errLine1': 'Vui lòng nhập địa chỉ',
            'pf.errCity': 'Vui lòng nhập tỉnh/thành phố',
            'pf.errPostal': 'Mã bưu chính không hợp lệ',
            'pf.errSaveAddr': 'Không lưu được địa chỉ',
            'pf.addrUpdated': 'Đã cập nhật địa chỉ',
            'pf.addrAdded': 'Đã thêm địa chỉ',
            'pf.defaultSet': 'Đã đặt làm mặc định',
            'pf.errSetDefault': 'Không đặt được mặc định',
            'pf.thisOne': 'này',
            'pf.confirmDelAddr': 'Xóa địa chỉ của "{who}"? Hành động này không thể hoàn tác.',
            'pf.addrDeleted': 'Đã xóa địa chỉ',
            'pf.errDelAddr': 'Không xóa được địa chỉ',
            // Thẻ thanh toán
            'pf.payDesc': 'Quản lý các thẻ đã lưu. Thẻ mặc định sẽ được chọn sẵn khi thanh toán.',
            'pf.addCard': 'Thêm thẻ',
            'pf.payLoadErr': 'Không tải được danh sách thẻ. Vui lòng thử lại.',
            'pf.payEmptyTitle': 'Bạn chưa lưu thẻ nào',
            'pf.payEmptyDesc': 'Thêm thẻ để việc thanh toán ở lần mua kế tiếp nhanh hơn.',
            'pf.payListAria': 'Thẻ đã lưu',
            'pf.payLoading': 'Đang tải danh sách thẻ…',
            'pf.payLoaded': 'Đã tải {n} thẻ.',
            'pf.cardNumber': 'Số thẻ',
            'pf.cardNumberHint': 'Chỉ 4 số cuối được lưu lại. Để trống khi sửa nếu không đổi số thẻ.',
            'pf.cardHolder': 'Tên chủ thẻ',
            'pf.cardExpiry': 'Hết hạn',
            'pf.expMonthAria': 'Tháng hết hạn (01–12)',
            'pf.expYearAria': 'Năm hết hạn',
            'pf.setDefaultPay': 'Đặt làm phương thức mặc định',
            'pf.saveCard': 'Lưu thẻ',
            'pf.editCard': 'Sửa thẻ',
            'pf.expiredOn': 'Đã hết hạn {mmyy}',
            'pf.errExpMonth': 'Tháng hết hạn không hợp lệ (01–12)',
            'pf.errExpYear': 'Năm hết hạn không hợp lệ',
            'pf.errCardExpired': 'Thẻ đã hết hạn',
            'pf.errCardNumber': 'Vui lòng nhập số thẻ',
            'pf.errCardNumberBad': 'Số thẻ không hợp lệ',
            'pf.errCardHolder': 'Vui lòng nhập tên chủ thẻ',
            'pf.errSaveCard': 'Không lưu được thẻ',
            'pf.cardUpdated': 'Đã cập nhật thẻ',
            'pf.cardAdded': 'Đã thêm thẻ',
            'pf.cardDefaultSet': 'Đã đặt thẻ mặc định',
            'pf.errCardDefault': 'Không đặt được mặc định',
            'pf.confirmDelCard': 'Xóa thẻ {label}? Hành động này không thể hoàn tác.',
            'pf.cardDeleted': 'Đã xóa thẻ',
            'pf.errDelCard': 'Không xóa được thẻ',
            'pf.noCards': 'Bạn chưa lưu thẻ nào.',
            // Giao diện
            'pf.themeDesc': 'Chọn giao diện cho Breeze. Lựa chọn được áp dụng trên tất cả các trang.',
            'pf.preview': 'Xem trước',
            'pf.mode': 'Chế độ',
            'pf.themeAria': 'Chọn giao diện',
            'pf.light': 'Sáng',
            'pf.dark': 'Tối',
            'pf.themeNow': 'Giao diện hiện tại: {mode}',
            // Quyền riêng tư
            'pf.avatarAlt': 'Ảnh đại diện của bạn',
            'pf.avatar': 'Ảnh đại diện',
            'pf.avatarDesc': 'Ảnh hiện cạnh biểu tượng tài khoản trên mọi trang.',
            'pf.pickImage': 'Chọn ảnh',
            'pf.pickImageAria': 'Chọn ảnh đại diện từ máy của bạn',
            'pf.publicProfile': 'Hồ sơ công khai',
            'pf.publicProfileDesc': 'Cho phép người dùng khác xem tên hiển thị và đánh giá của bạn.',
            'pf.marketing': 'Email tiếp thị',
            'pf.marketingDesc': 'Nhận email về bộ sưu tập mới, khuyến mãi và ưu đãi riêng.',
            'pf.avatarBadType': 'Ảnh không hợp lệ: chỉ nhận PNG, JPEG hoặc WEBP',
            'pf.avatarBadTypeShort': 'Chỉ nhận ảnh PNG, JPEG hoặc WEBP',
            'pf.avatarTooBig': 'Ảnh vượt quá 2MB, chưa tải lên',
            'pf.avatarTooBigShort': 'Ảnh vượt quá 2MB',
            'pf.avatarUploadErr': 'Không tải được ảnh lên',
            'pf.avatarUpdated': 'Đã cập nhật ảnh đại diện',
            'pf.privacyLoadErr': 'Không tải được tuỳ chọn quyền riêng tư',
            'pf.privacySaveErr': 'Không lưu được tuỳ chọn',
            'pf.privacySavedLive': 'Đã lưu tuỳ chọn quyền riêng tư',
            'pf.saved': 'Đã lưu',
            // Xoá tài khoản
            'pf.deleteAccount': 'Xoá tài khoản',
            'pf.deleteDesc': 'Xoá vĩnh viễn tài khoản và dữ liệu cá nhân của bạn. Hành động này không thể hoàn tác.',
            'pf.deleteIntro': 'Khi xoá tài khoản:',
            'pf.deleteLi1': 'Thông tin cá nhân, địa chỉ và phương thức thanh toán sẽ bị xoá vĩnh viễn.',
            'pf.deleteLi2': 'Lịch sử đơn hàng được giữ lại nhưng ẩn danh (không còn gắn với bạn).',
            'pf.deleteLi3': 'Bạn không thể đăng nhập lại bằng tài khoản này.',
            'pf.deletePwLabel': 'Nhập mật khẩu để xác nhận',
            'pf.deleteConfirm': 'Xoá vĩnh viễn',
            'pf.deleting': 'Đang xoá…',
            'pf.errPwEmpty': 'Vui lòng nhập mật khẩu',
            'pf.errDeleteAcct': 'Không xoá được tài khoản',
            'pf.acctDeleted': 'Tài khoản đã được xoá',
            'pf.netRetry': 'Lỗi kết nối máy chủ, vui lòng thử lại',
            'pf.sessionExpired': 'Phiên đăng nhập đã hết hạn — vui lòng đăng nhập lại.',
            'pf.closeAria': 'Đóng'
        },
        en: {
            'pf.docTitle': 'Account Settings - BREEZE',
            'pf.title': 'Account Settings',
            'pf.needLogin': 'Please sign in to view your account settings.',
            'pf.navAria': 'Account settings navigation',
            'pf.navAccount': 'Account details',
            'pf.navAddresses': 'Shipping addresses',
            'pf.navPayments': 'Payment methods',
            'pf.navTheme': 'Appearance',
            'pf.navPrivacy': 'Privacy',
            'pf.acctInfo': 'Account information',
            'pf.fullname': 'Full name',
            'pf.password': 'Password',
            'pf.change': 'Change',
            'pf.createdAt': 'Account created',
            'pf.lastLogin': 'Last sign-in',
            'pf.personalInfo': 'Personal information',
            'pf.phone': 'Phone number',
            'pf.notSet': 'Not set',
            'pf.dob': 'Date of birth',
            'pf.gender': 'Gender',
            'pf.genderNone': 'Not selected',
            'pf.genderMale': 'Male',
            'pf.genderFemale': 'Female',
            'pf.genderOther': 'Other',
            'pf.country': 'Country / Region',
            'pf.countryNone': '— Select a country —',
            'pf.cVN': 'Vietnam', 'pf.cUS': 'United States', 'pf.cJP': 'Japan',
            'pf.cKR': 'South Korea', 'pf.cSG': 'Singapore',
            'pf.saveChanges': 'Save changes',
            'pf.saving': 'Saving…',
            'pf.myCart': 'My cart',
            'pf.myOrders': 'My orders',
            'pf.continueShopping': '← Continue shopping',
            'pf.errPhone': 'Invalid phone number',
            'pf.errDob': 'Invalid date of birth',
            'pf.errDobFuture': 'Date of birth cannot be in the future',
            'pf.savedChanges': 'Changes saved',
            'pf.errSaveChanges': 'Could not save your changes',
            'pf.you': 'you',
            'pf.addrDesc': 'Manage your saved shipping addresses. The default one is pre-filled at checkout.',
            'pf.addAddress': 'Add address',
            'pf.addrLoadErr': 'Could not load your addresses. Please try again.',
            'pf.retry': 'Try again',
            'pf.addrEmptyTitle': 'You have no saved shipping addresses',
            'pf.addrEmptyDesc': 'Add an address to make your next checkout faster.',
            'pf.addrListAria': 'Saved addresses',
            'pf.addrLoading': 'Loading addresses…',
            'pf.default': 'Default',
            'pf.setDefault': 'Set as default',
            'pf.editAddress': 'Edit address',
            'pf.saveAddress': 'Save address',
            'pf.recipient': 'Recipient name',
            'pf.line1': 'Address (house number, street)',
            'pf.line2': 'Apartment, building',
            'pf.optional': '(optional)',
            'pf.ward': 'Ward',
            'pf.district': 'District',
            'pf.city': 'Province / City',
            'pf.postal': 'Postal code',
            'pf.setDefaultAddr': 'Set as default address',
            'pf.isDefaultHint': 'This is currently your default address.',
            'pf.errRecipient': 'Please enter the recipient name',
            'pf.errPhoneEmpty': 'Please enter a phone number',
            'pf.errLine1': 'Please enter an address',
            'pf.errCity': 'Please enter a province / city',
            'pf.errPostal': 'Invalid postal code',
            'pf.errSaveAddr': 'Could not save the address',
            'pf.addrUpdated': 'Address updated',
            'pf.addrAdded': 'Address added',
            'pf.defaultSet': 'Set as default',
            'pf.errSetDefault': 'Could not set the default',
            'pf.thisOne': 'this',
            'pf.confirmDelAddr': 'Delete the address for "{who}"? This cannot be undone.',
            'pf.addrDeleted': 'Address deleted',
            'pf.errDelAddr': 'Could not delete the address',
            'pf.payDesc': 'Manage your saved cards. The default one is pre-selected at checkout.',
            'pf.addCard': 'Add card',
            'pf.payLoadErr': 'Could not load your cards. Please try again.',
            'pf.payEmptyTitle': 'You have no saved cards',
            'pf.payEmptyDesc': 'Add a card to make your next checkout faster.',
            'pf.payListAria': 'Saved cards',
            'pf.payLoading': 'Loading cards…',
            'pf.payLoaded': 'Loaded {n} card(s).',
            'pf.cardNumber': 'Card number',
            'pf.cardNumberHint': 'Only the last 4 digits are stored. Leave empty when editing to keep the number.',
            'pf.cardHolder': 'Cardholder name',
            'pf.cardExpiry': 'Expires',
            'pf.expMonthAria': 'Expiry month (01–12)',
            'pf.expYearAria': 'Expiry year',
            'pf.setDefaultPay': 'Set as default payment method',
            'pf.saveCard': 'Save card',
            'pf.editCard': 'Edit card',
            'pf.expiredOn': 'Expired {mmyy}',
            'pf.errExpMonth': 'Invalid expiry month (01–12)',
            'pf.errExpYear': 'Invalid expiry year',
            'pf.errCardExpired': 'This card has expired',
            'pf.errCardNumber': 'Please enter the card number',
            'pf.errCardNumberBad': 'Invalid card number',
            'pf.errCardHolder': 'Please enter the cardholder name',
            'pf.errSaveCard': 'Could not save the card',
            'pf.cardUpdated': 'Card updated',
            'pf.cardAdded': 'Card added',
            'pf.cardDefaultSet': 'Default card set',
            'pf.errCardDefault': 'Could not set the default',
            'pf.confirmDelCard': 'Delete card {label}? This cannot be undone.',
            'pf.cardDeleted': 'Card deleted',
            'pf.errDelCard': 'Could not delete the card',
            'pf.noCards': 'You have no saved cards.',
            'pf.themeDesc': 'Choose an appearance for Breeze. It applies across every page.',
            'pf.preview': 'Preview',
            'pf.mode': 'Mode',
            'pf.themeAria': 'Choose appearance',
            'pf.light': 'Light',
            'pf.dark': 'Dark',
            'pf.themeNow': 'Current appearance: {mode}',
            'pf.avatarAlt': 'Your profile picture',
            'pf.avatar': 'Profile picture',
            'pf.avatarDesc': 'Shown next to the account icon on every page.',
            'pf.pickImage': 'Choose image',
            'pf.pickImageAria': 'Choose a profile picture from your device',
            'pf.publicProfile': 'Public profile',
            'pf.publicProfileDesc': 'Let other users see your display name and reviews.',
            'pf.marketing': 'Marketing emails',
            'pf.marketingDesc': 'Receive emails about new collections, sales and exclusive offers.',
            'pf.avatarBadType': 'Invalid image: only PNG, JPEG or WEBP are accepted',
            'pf.avatarBadTypeShort': 'Only PNG, JPEG or WEBP images are accepted',
            'pf.avatarTooBig': 'Image is larger than 2MB, not uploaded',
            'pf.avatarTooBigShort': 'Image is larger than 2MB',
            'pf.avatarUploadErr': 'Could not upload the image',
            'pf.avatarUpdated': 'Profile picture updated',
            'pf.privacyLoadErr': 'Could not load your privacy preferences',
            'pf.privacySaveErr': 'Could not save your preference',
            'pf.privacySavedLive': 'Privacy preference saved',
            'pf.saved': 'Saved',
            'pf.deleteAccount': 'Delete account',
            'pf.deleteDesc': 'Permanently delete your account and personal data. This cannot be undone.',
            'pf.deleteIntro': 'When you delete your account:',
            'pf.deleteLi1': 'Personal details, addresses and payment methods are permanently deleted.',
            'pf.deleteLi2': 'Order history is kept but anonymised (no longer linked to you).',
            'pf.deleteLi3': 'You will not be able to sign in with this account again.',
            'pf.deletePwLabel': 'Enter your password to confirm',
            'pf.deleteConfirm': 'Delete permanently',
            'pf.deleting': 'Deleting…',
            'pf.errPwEmpty': 'Please enter your password',
            'pf.errDeleteAcct': 'Could not delete the account',
            'pf.acctDeleted': 'Your account has been deleted',
            'pf.netRetry': 'Server connection error, please try again',
            'pf.sessionExpired': 'Your session has expired — please sign in again.',
            'pf.closeAria': 'Close'
        }
    });

    /* --- login / signup / forgot-password (au.*) ---------------------- */
    reg({
        vi: {
            'au.loginDocTitle': 'Đăng Nhập - BREEZE',
            'au.signupDocTitle': 'Tạo Tài Khoản - BREEZE',
            'au.forgotDocTitle': 'Quên Mật Khẩu - BREEZE',
            'au.tabSignin': 'Đăng nhập',
            'au.tabSignup': 'Tạo tài khoản',
            'au.phEmail': '* ĐỊA CHỈ EMAIL',
            'au.phPassword': '* MẬT KHẨU',
            'au.phPassword6': '* MẬT KHẨU (ít nhất 6 ký tự)',
            'au.phConfirm': '* XÁC NHẬN MẬT KHẨU',
            'au.phFullname': '* HỌ VÀ TÊN',
            'au.forgot': 'Quên mật khẩu?',
            'au.required': '* Bắt buộc',
            'au.remember': 'Ghi nhớ đăng nhập',
            'au.details': 'Chi tiết',
            'au.btnSignin': 'ĐĂNG NHẬP',
            'au.btnSignup': 'TẠO TÀI KHOẢN',
            'au.or': 'HOẶC',
            'au.forgotTitle': 'Bạn đã là thành viên Breeze Club tại cửa hàng?',
            'au.forgotDesc': 'Vui lòng nhập địa chỉ email của bạn.',
            'au.btnReset': 'GỬI LIÊN KẾT ĐẶT LẠI',
            'au.backSignin': '← Quay lại đăng nhập',
            // Thông báo (js/auth.js)
            'au.errFillAll': 'Vui lòng nhập đầy đủ thông tin.',
            'au.errConfirm': 'Mật khẩu xác nhận không khớp.',
            'au.errShortPw': 'Mật khẩu phải ít nhất 6 ký tự.',
            'au.signupOk': 'Đăng ký thành công! Đang chuyển trang...',
            'au.signupVerify': 'Đăng ký thành công! Vui lòng kiểm tra email để xác minh tài khoản. Đang chuyển trang...',
            'au.errNeedEmailPw': 'Vui lòng nhập email và mật khẩu.',
            'au.errRoleCheck': 'Không kiểm tra được quyền tài khoản. Kiểm tra kết nối máy chủ rồi thử đăng nhập lại.',
            'au.errRateLimit': 'Máy chủ đang giới hạn lượt truy cập. Vui lòng chờ một lát rồi thử lại.',
            'au.errRateLimitWait': 'Máy chủ đang giới hạn lượt truy cập. Vui lòng thử lại sau {seconds} giây.',
            'au.errSupportSession': 'Chưa đồng bộ được phiên hỗ trợ. Kiểm tra kết nối rồi thử đăng nhập lại.',
            'au.errBadAccount': 'Tài khoản không hợp lệ.',
            'au.notLoggedIn': 'Bạn chưa đăng nhập tài khoản',
            'au.eInUse': 'Email này đã được sử dụng.',
            'au.eBadEmail': 'Email không hợp lệ.',
            'au.eWeakPw': 'Mật khẩu phải ít nhất 6 ký tự.',
            'au.eNoUser': 'Tài khoản không tồn tại.',
            'au.eWrongPw': 'Sai mật khẩu, vui lòng thử lại.',
            'au.eBadCred': 'Sai mật khẩu, vui lòng thử lại.',
            'au.eTooMany': 'Quá nhiều lần thử. Vui lòng thử lại sau.',

            /* --- modal đổi mật khẩu trong profile.html (au.cp*) --- cho người ĐÃ đăng
               nhập. Khác forgot-password: luồng kia gửi email cho người ở ngoài.
               Nhãn nút để dạng câu thường: .addr-btn trong profile.css đã
               text-transform:uppercase, viết hoa sẵn ở đây là hoa hai lần. */
            'au.cpTitle': 'Đổi mật khẩu',
            'au.cpCurrent': 'Mật khẩu hiện tại',
            'au.cpNew': 'Mật khẩu mới',
            'au.cpConfirm': 'Xác nhận mật khẩu mới',
            'au.cpShow': 'Hiện mật khẩu',
            'au.cpHide': 'Ẩn mật khẩu',
            'au.cpSubmit': 'Đổi mật khẩu',
            'au.cpSaving': 'Đang đổi…',
            'au.cpOk': 'Đã đổi mật khẩu thành công.',
            'au.cpErrCurrent': 'Mật khẩu hiện tại không đúng.',
            'au.cpErrSame': 'Mật khẩu mới phải khác mật khẩu hiện tại.',
            'au.cpErrShort': 'Mật khẩu mới phải có ít nhất 8 ký tự.',
            'au.cpErrWeak': 'Mật khẩu mới quá yếu. Hãy chọn mật khẩu dài và khó đoán hơn.',
            'au.cpNoPassword': 'Tài khoản này đăng nhập bằng nhà cung cấp bên ngoài nên không có mật khẩu để đổi.',
            'au.cpErrStale': 'Phiên đăng nhập đã cũ. Vui lòng đăng nhập lại rồi thử lần nữa.',
            'au.cpErrNetwork': 'Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.',
            'au.cpErrGeneric': 'Không đổi được mật khẩu. Vui lòng thử lại.'
        },
        en: {
            'au.loginDocTitle': 'Sign In - BREEZE',
            'au.signupDocTitle': 'Create Account - BREEZE',
            'au.forgotDocTitle': 'Forgot Password - BREEZE',
            'au.tabSignin': 'Sign in',
            'au.tabSignup': 'Create Account',
            'au.phEmail': '* EMAIL ADDRESS',
            'au.phPassword': '* PASSWORD',
            'au.phPassword6': '* PASSWORD (At least 6 characters)',
            'au.phConfirm': '* CONFIRM PASSWORD',
            'au.phFullname': '* FULL NAME',
            'au.forgot': 'Forgot Password?',
            'au.required': '* Required',
            'au.remember': 'Remember Me',
            'au.details': 'Details',
            'au.btnSignin': 'SIGN IN',
            'au.btnSignup': 'CREATE ACCOUNT',
            'au.or': 'OR',
            'au.forgotTitle': 'Are you already a Breeze Club member in store?',
            'au.forgotDesc': 'Please enter your email address.',
            'au.btnReset': 'SEND RESET LINK',
            'au.backSignin': '← Back to Sign in',
            'au.errFillAll': 'Please fill in every field.',
            'au.errConfirm': 'Passwords do not match.',
            'au.errShortPw': 'Password must be at least 6 characters.',
            'au.signupOk': 'Account created! Redirecting...',
            'au.signupVerify': 'Account created! Please check your email to verify your account. Redirecting...',
            'au.errNeedEmailPw': 'Please enter your email and password.',
            'au.errRoleCheck': 'Unable to check your account permissions. Check the server connection and sign in again.',
            'au.errRateLimit': 'The server is limiting requests. Please wait a moment and try again.',
            'au.errRateLimitWait': 'The server is limiting requests. Please try again in {seconds} seconds.',
            'au.errSupportSession': 'Unable to sync your support session. Check the connection and sign in again.',
            'au.errBadAccount': 'Invalid account.',
            'au.notLoggedIn': 'You are not signed in',
            'au.eInUse': 'This email is already in use.',
            'au.eBadEmail': 'Invalid email address.',
            'au.eWeakPw': 'Password must be at least 6 characters.',
            'au.eNoUser': 'Account does not exist.',
            'au.eWrongPw': 'Incorrect password, please try again.',
            'au.eBadCred': 'Incorrect password, please try again.',
            'au.eTooMany': 'Too many attempts. Please try again later.',

            /* --- modal đổi mật khẩu trong profile.html (au.cp*) --- */
            'au.cpTitle': 'Change password',
            'au.cpCurrent': 'Current password',
            'au.cpNew': 'New password',
            'au.cpConfirm': 'Confirm new password',
            'au.cpShow': 'Show password',
            'au.cpHide': 'Hide password',
            'au.cpSubmit': 'Change password',
            'au.cpSaving': 'Changing…',
            'au.cpOk': 'Your password has been changed.',
            'au.cpErrCurrent': 'Your current password is incorrect.',
            'au.cpErrSame': 'The new password must differ from the current one.',
            'au.cpErrShort': 'The new password must be at least 8 characters.',
            'au.cpErrWeak': 'That new password is too weak. Pick a longer, harder-to-guess one.',
            'au.cpNoPassword': 'This account signs in through an external provider, so it has no password to change.',
            'au.cpErrStale': 'Your session is too old. Please sign in again and retry.',
            'au.cpErrNetwork': 'Could not reach the server. Check your connection and retry.',
            'au.cpErrGeneric': 'Could not change your password. Please try again.'
        }
    });

    /* --- index.html (ix.*), search.html (sr.*), product.html (pd.*) --- */
    reg({
        vi: {
            'ix.docTitle': 'BREEZE',
            'ix.eyebrow': 'Bộ sưu tập 2026',
            'ix.shopNow': 'Mua ngay',
            'ix.scroll': 'Cuộn xuống',
            'ix.newArrivals': 'Hàng Mới Về',
            'ix.searchPh': 'Tìm sản phẩm...',
            'ix.searchAria': 'Tìm sản phẩm',
            'ix.searchBtnAria': 'Tìm kiếm',
            'ix.flashTitle': 'Flash Sale',
            'ix.flashEndsIn': 'Kết thúc sau',
            'ix.flashEnded': 'Đã kết thúc',
            'ix.flashTimerAria': 'Thời gian còn lại của Flash Sale',
            'ix.flashUpNext': 'Sắp tới: {name} lúc {time} — còn {left}',
            'ix.flashMore': 'Xem thêm khuyến mãi',
            'ix.flashPrev': 'Sản phẩm trước',
            'ix.flashNext': 'Sản phẩm tiếp theo',
            'ix.flashEndedNotice': 'Đã hết giá sale, hẹn lần sau',

            'sr.docTitle': 'Kết quả tìm kiếm - BREEZE',
            'sr.noResult': 'Không tìm thấy sản phẩm nào phù hợp với từ khóa.',
            'sr.backHome': 'Quay về trang chủ',
            'sr.enterKeyword': 'Nhập từ khoá để tìm sản phẩm.',
            'sr.searching': 'Đang tìm...',
            'sr.resultLine': 'Tìm kiếm: <span>"{q}"</span> — {n} kết quả',
            'sr.loadErr': 'Không tải được sản phẩm ({msg}). Kiểm tra server đã chạy chưa?',
            'sr.soldOut': 'Hết hàng',

            'pd.docTitle': 'Sản phẩm - BREEZE',
            'pd.fallbackName': 'Sản phẩm',
            'pd.chooseSize': 'Chọn size',
            'pd.selectSize': 'Vui lòng chọn kích thước.',
            'pd.chooseColor': 'Chọn màu',
            'pd.selectColor': 'Vui lòng chọn màu.',
            'pd.gallery': 'Bộ ảnh sản phẩm',
            'pd.thumbnails': 'Ảnh thu nhỏ sản phẩm',
            'pd.prevImage': 'Ảnh trước',
            'pd.nextImage': 'Ảnh tiếp',
            'pd.imageN': 'Ảnh {n}',
            'pd.inStock': 'Còn hàng',
            'pd.details': 'Chi tiết sản phẩm',
            'pd.cartReview': 'Một số sản phẩm không thể thêm vào giỏ. Vui lòng chọn lại size và kiểm tra tồn kho.',
            'pd.sizeGuide': 'Bảng size',
            'pd.addToCart': 'Thêm vào giỏ',
            'pd.buyNow': 'Mua ngay',
            'pd.purchaseLogin': 'Đăng nhập để tiếp tục mua sản phẩm đã chọn.',
            'pd.purchaseAuth': 'Chưa xác định được phiên mua hàng. Vui lòng tải lại trang rồi thử Mua ngay.',
            'pd.purchaseRateLimit': 'Bạn thao tác quá nhanh. Vui lòng chờ một lát rồi thử lại Mua ngay.',
            'pd.purchaseExpired': 'Yêu cầu mua ngay đã hết hạn hoặc không hợp lệ. Vui lòng chọn lại sản phẩm.',
            'pd.purchaseUnavailable': 'Sản phẩm hoặc biến thể đã chọn không còn khả dụng. Vui lòng quay lại kiểm tra.',
            'pd.purchaseUnknown': 'Chưa xác định được kết quả thêm giỏ. Hãy kiểm tra giỏ hàng trước khi mua lại; hệ thống sẽ không tự gửi lại yêu cầu.',
            'pd.purchaseStorage': 'Không lưu được yêu cầu mua ngay trong phiên này. Vui lòng kiểm tra quyền lưu trữ của trình duyệt.',
            'pd.purchaseSync': 'Chưa đồng bộ xong giỏ hàng. Vui lòng kiểm tra giỏ rồi tải lại trang để thử tiếp.',
            'pd.purchaseMax': 'Biến thể này đã đạt số lượng tối đa trong giỏ hàng.',
            'pd.purchaseBack': 'Quay lại sản phẩm',
            'pd.purchaseCheckCart': 'Kiểm tra giỏ hàng',
            'pd.purchaseCancel': 'Hủy mua ngay',
            'pd.reviewProduct': 'Đánh giá sản phẩm',
            'pd.reviewLoginRequired': 'Vui lòng đăng nhập để đánh giá sản phẩm.',
            'pd.reviewNotEligible': 'Bạn không thể đánh giá nếu chưa từng mua',
            'pd.reviewAlreadyExists': 'Bạn đã đánh giá sản phẩm này. Hãy mở Chỉnh sửa đánh giá để thay đổi.',
            'pd.reviewChecking': 'Đang kiểm tra điều kiện…',
            'pd.reviewSubmitting': 'Đang gửi đánh giá…',
            'pd.reviewCreated': 'Đã gửi đánh giá thành công.',
            'pd.reviewUpdated': 'Đã lưu thay đổi đánh giá.',
            'pd.reviewDeleted': 'Đã xóa đánh giá.',
            'pd.reviewDeleting': 'Đang xóa…',
            'pd.reviewInvalidImages': 'Danh sách ảnh cần xóa không hợp lệ. Vui lòng mở lại đánh giá.',
            'pd.reviewReplyTitle': 'Phản hồi từ nhân viên',
            'pd.reviewReplied': 'Đánh giá đã có phản hồi từ nhân viên nên không thể chỉnh sửa.',
            'pd.reviewNotFound': 'Không tìm thấy đánh giá của bạn. Vui lòng thử lại.',
            'pd.reviewRequestError': 'Không gửi hoặc kiểm tra được đánh giá. Vui lòng thử lại.',
            'pd.reviewInvalidComment': 'Bình luận tối đa 1000 ký tự.',
            'pd.reviewImageSize': 'Mỗi ảnh tối đa 2MB.',
            'pd.reviewVariantSize': 'Size {size}',
            'pd.reviewVariantReference': 'Phân loại #{id}',
            'pd.writeReview': 'Viết đánh giá',
            'pd.editReview': 'Chỉnh sửa đánh giá',
            'pd.reviewSaveChanges': 'Lưu thay đổi',
            'pd.reviewDeleteTitle': 'Xóa đánh giá?',
            'pd.reviewDeleteDescription': 'Bạn có chắc muốn xóa đánh giá này?',
            'pd.reviewEditUnavailable': 'Hiện chưa thể lưu thay đổi đánh giá.',
            'pd.reviewDeleteUnavailable': 'Hiện chưa thể xóa đánh giá.',
            'pd.reviewExperience': 'Chia sẻ trải nghiệm của bạn',
            'pd.reviewRating': 'Đánh giá',
            'pd.reviewStar': '{n} sao',
            'pd.reviewPurchasedVariant': 'Phân loại đã mua',
            'pd.reviewChooseVariant': 'Chọn phân loại đã mua',
            'pd.reviewComment': 'Bình luận',
            'pd.reviewCommentPlaceholder': 'Chia sẻ cảm nhận của bạn về sản phẩm...',
            'pd.reviewImages': 'Hình ảnh',
            'pd.reviewAddImage': 'Thêm ảnh',
            'pd.reviewMaxImages': 'Tối đa 5 ảnh PNG, JPEG hoặc WEBP · 2MB/ảnh',
            'pd.reviewPreview': 'Ảnh đã chọn {n}',
            'pd.reviewRemoveImage': 'Xóa ảnh {n}',
            'pd.reviewImageLimit': 'Chỉ nhận tối đa 5 ảnh. Các ảnh vượt giới hạn chưa được thêm.',
            'pd.reviewInvalidImage': 'Vui lòng chọn ảnh PNG, JPEG hoặc WEBP hợp lệ.',
            'pd.reviewPreviewError': 'Không thể xem trước ảnh này. Vui lòng chọn ảnh khác.',
            'pd.reviewImageProcessing': 'Đang xử lý ảnh…',
            'pd.reviewImageFailed': 'Không xử lý được ảnh',
            'pd.reviewSubmit': 'Gửi đánh giá',
            'pd.reviewChooseRating': 'Vui lòng chọn số sao.',
            'pd.reviewChoosePurchased': 'Vui lòng chọn phân loại đã mua.',
            'pd.reviewUnavailable': 'Hiện chưa thể gửi đánh giá.',
            'pd.reviewNoReviews': 'Chưa có đánh giá',
            'pd.reviewSectionTitle': 'Đánh giá sản phẩm',
            'pd.reviewListLoading': 'Đang tải đánh giá…',
            'pd.reviewListError': 'Không thể tải đánh giá.',
            'pd.reviewRetry': 'Thử lại',
            'pd.reviewPagination': 'Phân trang đánh giá',
            'pd.reviewPrevious': '← Trước',
            'pd.reviewNext': 'Sau →',
            'pd.reviewTotalCount': '{count} đánh giá',
            'pd.reviewSummaryLabel': '{rating} trên 5 sao, {count} đánh giá',
            'pd.reviewFilteredEmpty': 'Không có đánh giá phù hợp bộ lọc.',
            'pd.reviewUnnamed': 'Người đánh giá',
            'pd.reviewVariantLabel': 'Phân loại: {variant}',
            'pd.reviewEmptyDescription': 'Chưa có đánh giá nào cho sản phẩm này.',
            'pd.reviewFilters': 'Lọc đánh giá',
            'pd.reviewFilterAll': 'Tất cả',
            'pd.reviewFilter5': '5 sao',
            'pd.reviewFilter4': '4 sao',
            'pd.reviewFilter3': '3 sao',
            'pd.reviewFilter2': '2 sao',
            'pd.reviewFilter1': '1 sao',
            'pd.reviewFilterImages': 'Có hình ảnh',
            'pd.youMayLike': 'Có thể bạn thích',
            'pd.sizeSub': 'Số đo tham khảo (cm). Chọn size lớn hơn nếu bạn thích form rộng.',
            'pd.thSize': 'Size', 'pd.thChest': 'Ngực', 'pd.thLength': 'Dài áo', 'pd.thShoulder': 'Vai',
            'pd.notFound': 'Không tìm thấy sản phẩm'
        },
        en: {
            'ix.docTitle': 'BREEZE',
            'ix.eyebrow': '2026 Collection',
            'ix.shopNow': 'Shop Now',
            'ix.scroll': 'Scroll',
            'ix.newArrivals': 'New Arrivals',
            'ix.searchPh': 'Search products...',
            'ix.searchAria': 'Search products',
            'ix.searchBtnAria': 'Search',
            'ix.flashTitle': 'Flash Sale',
            'ix.flashEndsIn': 'Ends in',
            'ix.flashEnded': 'Ended',
            'ix.flashTimerAria': 'Flash Sale time remaining',
            'ix.flashUpNext': 'Up next: {name} at {time} — in {left}',
            'ix.flashMore': 'View more deals',
            'ix.flashPrev': 'Previous products',
            'ix.flashNext': 'Next products',
            'ix.flashEndedNotice': 'The sale price has ended — see you next time',

            'sr.docTitle': 'Search results - BREEZE',
            'sr.noResult': 'No products matched your search.',
            'sr.backHome': 'Back to home',
            'sr.enterKeyword': 'Enter a keyword to search for products.',
            'sr.searching': 'Searching...',
            'sr.resultLine': 'Search: <span>"{q}"</span> — {n} result(s)',
            'sr.loadErr': 'Could not load products ({msg}). Is the server running?',
            'sr.soldOut': 'Sold out',

            'pd.docTitle': 'Product - BREEZE',
            'pd.fallbackName': 'Product',
            'pd.chooseSize': 'Choose size',
            'pd.selectSize': 'Please select a size.',
            'pd.chooseColor': 'Choose color',
            'pd.selectColor': 'Please select a color.',
            'pd.gallery': 'Product gallery',
            'pd.thumbnails': 'Product thumbnails',
            'pd.prevImage': 'Previous image',
            'pd.nextImage': 'Next image',
            'pd.imageN': 'Image {n}',
            'pd.inStock': 'In stock',
            'pd.details': 'Product details',
            'pd.cartReview': 'Some items could not be added. Please select their sizes again and check availability.',
            'pd.sizeGuide': 'Size guide',
            'pd.addToCart': 'Add to cart',
            'pd.buyNow': 'Buy now',
            'pd.purchaseLogin': 'Sign in to continue buying your selected product.',
            'pd.purchaseAuth': 'Unable to determine your purchase session. Reload the page and try Buy now again.',
            'pd.purchaseRateLimit': 'Too many purchase requests. Please wait a moment and try Buy now again.',
            'pd.purchaseExpired': 'This purchase request has expired or is invalid. Please select the product again.',
            'pd.purchaseUnavailable': 'The selected product or variant is no longer available. Please go back and check.',
            'pd.purchaseUnknown': 'The cart update result is unknown. Check your cart before buying again; this request will not be sent automatically again.',
            'pd.purchaseStorage': 'Unable to save this purchase request for this session. Please check your browser storage permissions.',
            'pd.purchaseSync': 'Your cart has not finished syncing. Check your cart and reload this page to try again.',
            'pd.purchaseMax': 'This variant has reached the maximum cart quantity.',
            'pd.purchaseBack': 'Back to product',
            'pd.purchaseCheckCart': 'Check cart',
            'pd.purchaseCancel': 'Cancel buy now',
            'pd.reviewProduct': 'Review product',
            'pd.reviewLoginRequired': 'Please sign in to review this product.',
            'pd.reviewNotEligible': 'You cannot review a product you have not purchased',
            'pd.reviewAlreadyExists': 'You have already reviewed this product. Open Edit review to make changes.',
            'pd.reviewChecking': 'Checking eligibility…',
            'pd.reviewSubmitting': 'Submitting review…',
            'pd.reviewCreated': 'Your review has been submitted.',
            'pd.reviewUpdated': 'Your review changes have been saved.',
            'pd.reviewDeleted': 'Your review has been deleted.',
            'pd.reviewDeleting': 'Deleting…',
            'pd.reviewInvalidImages': 'The images selected for removal are invalid. Please reopen your review.',
            'pd.reviewReplyTitle': 'Reply from staff',
            'pd.reviewReplied': 'This review has a reply from our staff and can no longer be edited.',
            'pd.reviewNotFound': 'Your review could not be found. Please try again.',
            'pd.reviewRequestError': 'Unable to submit or check reviews. Please try again.',
            'pd.reviewInvalidComment': 'Comments can contain up to 1000 characters.',
            'pd.reviewImageSize': 'Each image must be 2MB or smaller.',
            'pd.reviewVariantSize': 'Size {size}',
            'pd.reviewVariantReference': 'Variant #{id}',
            'pd.writeReview': 'Write a review',
            'pd.editReview': 'Edit review',
            'pd.reviewSaveChanges': 'Save changes',
            'pd.reviewDeleteTitle': 'Delete review?',
            'pd.reviewDeleteDescription': 'Are you sure you want to delete this review?',
            'pd.reviewEditUnavailable': 'Review changes cannot be saved yet.',
            'pd.reviewDeleteUnavailable': 'Reviews cannot be deleted yet.',
            'pd.reviewExperience': 'Share your experience',
            'pd.reviewRating': 'Rating',
            'pd.reviewStar': '{n} out of 5 stars',
            'pd.reviewPurchasedVariant': 'Purchased variant',
            'pd.reviewChooseVariant': 'Choose a purchased variant',
            'pd.reviewComment': 'Comment',
            'pd.reviewCommentPlaceholder': 'Share your thoughts about this product...',
            'pd.reviewImages': 'Images',
            'pd.reviewAddImage': 'Add image',
            'pd.reviewMaxImages': 'Up to 5 PNG, JPEG or WEBP images · 2MB each',
            'pd.reviewPreview': 'Selected image {n}',
            'pd.reviewRemoveImage': 'Remove image {n}',
            'pd.reviewImageLimit': 'Only 5 images can be selected. Extra images were not added.',
            'pd.reviewInvalidImage': 'Please choose a valid PNG, JPEG or WEBP image.',
            'pd.reviewPreviewError': 'Cannot preview this image. Please choose another image.',
            'pd.reviewImageProcessing': 'Processing image…',
            'pd.reviewImageFailed': 'Image could not be processed',
            'pd.reviewSubmit': 'Submit review',
            'pd.reviewChooseRating': 'Please choose a star rating.',
            'pd.reviewChoosePurchased': 'Please choose a purchased variant.',
            'pd.reviewUnavailable': 'Reviews cannot be submitted yet.',
            'pd.reviewNoReviews': 'No reviews yet',
            'pd.reviewSectionTitle': 'Product reviews',
            'pd.reviewListLoading': 'Loading reviews…',
            'pd.reviewListError': 'Unable to load reviews.',
            'pd.reviewRetry': 'Try again',
            'pd.reviewPagination': 'Review pagination',
            'pd.reviewPrevious': '← Previous',
            'pd.reviewNext': 'Next →',
            'pd.reviewTotalCount': '{count} reviews',
            'pd.reviewSummaryLabel': '{rating} out of 5 stars, {count} reviews',
            'pd.reviewFilteredEmpty': 'No reviews match this filter.',
            'pd.reviewUnnamed': 'Reviewer',
            'pd.reviewVariantLabel': 'Variant: {variant}',
            'pd.reviewEmptyDescription': 'There are no reviews for this product yet.',
            'pd.reviewFilters': 'Filter reviews',
            'pd.reviewFilterAll': 'All',
            'pd.reviewFilter5': '5 stars',
            'pd.reviewFilter4': '4 stars',
            'pd.reviewFilter3': '3 stars',
            'pd.reviewFilter2': '2 stars',
            'pd.reviewFilter1': '1 star',
            'pd.reviewFilterImages': 'With images',
            'pd.youMayLike': 'You may also like',
            'pd.sizeSub': 'Reference measurements (cm). Size up for a looser fit.',
            'pd.thSize': 'Size', 'pd.thChest': 'Chest', 'pd.thLength': 'Length', 'pd.thShoulder': 'Shoulder',
            'pd.notFound': 'Product not found'
        }
    });

    /* --- menu tài khoản + giỏ hàng dùng chung (acc.*) ------------------ */
    reg({
        vi: {
            'acc.helloName': 'Xin chào, {name}',
            'acc.you': 'bạn',
            'acc.profile': 'Thông tin tài khoản',
            'acc.cart': 'Giỏ hàng',
            'acc.favourites': 'Yêu thích',
            'acc.orders': 'Đơn hàng',
            'acc.faq': 'Câu hỏi thường gặp',
            'acc.signedOut': 'Đã đăng xuất',
            'acc.avatarAlt': 'Ảnh đại diện',
            'acc.cartEmpty': 'Giỏ hàng của bạn đang trống.',
            'acc.adminBlocked': 'Tài Khoản Không Đúng — tài khoản quản trị không thể thanh toán đơn hàng.',
            'acc.blocked': 'Không Thể Thực Hiện Hành Động',
            'acc.errAddCart': 'Không thêm được vào giỏ',
            'acc.errUpdCart': 'Không cập nhật được giỏ',
            'acc.maxQty': 'Tối đa {max} sản phẩm cho mỗi mặt hàng',
            'acc.product': 'Sản phẩm'
        },
        en: {
            'acc.helloName': 'Hello, {name}',
            'acc.you': 'there',
            'acc.profile': 'Account details',
            'acc.cart': 'Cart',
            'acc.favourites': 'Favorites',
            'acc.orders': 'Orders',
            'acc.faq': 'FAQ',
            'acc.signedOut': 'Signed out',
            'acc.avatarAlt': 'Profile picture',
            'acc.cartEmpty': 'Your cart is empty.',
            'acc.adminBlocked': 'Wrong Account — a back-office account cannot place orders.',
            'acc.blocked': 'Action Not Allowed',
            'acc.errAddCart': 'Could not add to cart',
            'acc.errUpdCart': 'Could not update the cart',
            'acc.maxQty': 'Maximum {max} per item',
            'acc.product': 'Product'
        }
    });

    /* --- Tiêu đề tab trình duyệt (title.*) ----------------------------- */
    reg({
        vi: {
            'title.index': 'BREEZE - Thời trang',
            'title.cart': 'Giỏ Hàng - BREEZE',
            'title.orders': 'Đơn Hàng Của Tôi - BREEZE',
            'title.favourites': 'Sản Phẩm Yêu Thích - BREEZE',
            'title.faq': 'Câu hỏi thường gặp - BREEZE',
            'title.privacy': 'Chính sách bảo mật - BREEZE',
            'title.returns': 'Chính sách đổi trả - BREEZE',
            'title.shipping': 'Chính sách giao hàng - BREEZE',
            'title.shirt': 'Áo - BREEZE',
            'title.pants': 'Quần - BREEZE',
            'title.shoes': 'Giày & Dép - BREEZE',
            'title.accessories': 'Phụ Kiện - BREEZE',
            'title.handbags': 'Túi Xách - BREEZE',
            'title.sale': 'Khuyến Mãi - BREEZE'
        },
        en: {
            'title.index': 'BREEZE - Fashion',
            'title.cart': 'Shopping Cart - BREEZE',
            'title.orders': 'My Orders - BREEZE',
            'title.favourites': 'My Favorites - BREEZE',
            'title.faq': 'FAQ - BREEZE',
            'title.privacy': 'Privacy Policy - BREEZE',
            'title.returns': 'Return Policy - BREEZE',
            'title.shipping': 'Shipping Policy - BREEZE',
            'title.shirt': 'Shirt - BREEZE',
            'title.pants': 'Pants - BREEZE',
            'title.shoes': 'Shoes & Sandals - BREEZE',
            'title.accessories': 'Accessories - BREEZE',
            'title.handbags': 'Handbags - BREEZE',
            'title.sale': 'Sale - BREEZE'
        }
    });

    /* --- checkout: thông báo sau khi đặt hàng (co.msg*) ---------------- */
    reg({
        vi: {
            'co.msgFixFields': 'Vui lòng kiểm tra lại các trường được đánh dấu.',
            'co.msgSessionExpired': 'Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại.',
            'co.msgOk': 'Đặt hàng thành công! Mã đơn #{id}. Đang chuyển tới trang đơn hàng...',
            'co.msgOkVoucherDropped': 'Mã giảm giá đã hết hiệu lực, đơn hàng được tính theo giá gốc. Mã đơn #{id}. Đang chuyển tới trang đơn hàng...',
            'co.msgEmptyCart': 'Giỏ hàng trống, không thể đặt đơn',
            'co.msgStock': 'Một số sản phẩm không đủ tồn kho',
            'co.msgStockLine': '{name} (còn {stock}, cần {want})',
            'co.msgFailed': 'Không tạo được đơn hàng, vui lòng thử lại.',
            'co.msgNetErr': 'Lỗi kết nối, vui lòng thử lại.',
            'co.priceHeld': 'Giá {name} được giữ đến {time}',
            'co.priceChanged': 'Giá sản phẩm đã thay đổi, vui lòng kiểm tra lại đơn hàng'
        },
        en: {
            'co.msgFixFields': 'Please check the highlighted fields.',
            'co.msgSessionExpired': 'Your session has expired, please sign in again.',
            'co.msgOk': 'Order placed! Order #{id}. Redirecting to your orders...',
            'co.msgOkVoucherDropped': 'The discount code is no longer valid, the order was charged at full price. Order #{id}. Redirecting to your orders...',
            'co.msgEmptyCart': 'Your cart is empty, cannot place the order',
            'co.msgStock': 'Some items are out of stock',
            'co.msgStockLine': '{name} ({stock} left, {want} requested)',
            'co.msgFailed': 'Could not place the order, please try again.',
            'co.msgNetErr': 'Connection error, please try again.',
            'co.priceHeld': '{name} price held until {time}',
            'co.priceChanged': 'Product prices have changed, please review your order'
        }
    });

    /* --- CSKH: giao diện và tích hợp API ----------------------------- */
    reg({
        vi: {
            'support.contact': 'Liên hệ',
            'support.title': 'Chăm sóc khách hàng',
            'support.close': 'Đóng cửa sổ chat',
            'support.messages': 'Nội dung trao đổi',
            'support.details': 'Thông tin liên hệ',
            'support.name': 'Tên của bạn',
            'support.email': 'Email',
            'support.message': 'Nội dung',
            'support.placeholder': 'Nhập nội dung…',
            'support.unavailable': 'Chức năng gửi tin nhắn hiện chưa khả dụng.',
            'support.send': 'Gửi',
            'support.account': 'Tài khoản: {name}',
            'support.customer': 'Khách hàng',
            'support.refresh': 'Làm mới',
            'support.connecting': 'Đang kết nối cập nhật tin nhắn…',
            'support.reconnecting': 'Đang kết nối lại. Bạn vẫn có thể gửi tin hoặc làm mới.',
            'support.realtimeUnavailable': 'Cập nhật tự động chưa khả dụng. Bấm làm mới để nhận tin.',
            'support.older': 'Xem tin nhắn trước',
            'support.you': 'Bạn',
            'support.staff': 'Nhân viên',
            'support.loading': 'Đang tải tin nhắn…',
            'support.sending': 'Đang gửi…',
            'support.requestError': 'Không tải hoặc gửi được tin nhắn. Nội dung chưa gửi vẫn được giữ; vui lòng thử lại.',
            'support.rateLimit': 'Bạn thao tác quá nhanh. Vui lòng đợi một phút rồi thử lại.',
            'support.conflict': 'Lần gửi này bị xung đột. Vui lòng làm mới hội thoại và kiểm tra nội dung trước khi thử lại.',
            'support.invalid': 'Vui lòng kiểm tra tên, email và nội dung tin nhắn.',
            'support.authExpired': 'Phiên đăng nhập không hợp lệ. Vui lòng đăng nhập lại.',
            'support.sessionExpired': 'Phiên chat đã hết hạn. Nhập lại tên và email để bắt đầu phiên mới.'
        },
        en: {
            'support.contact': 'Contact',
            'support.title': 'Customer care',
            'support.close': 'Close chat',
            'support.messages': 'Messages',
            'support.details': 'Contact details',
            'support.name': 'Your name',
            'support.email': 'Email',
            'support.message': 'Message',
            'support.placeholder': 'Type a message…',
            'support.unavailable': 'Sending messages is currently unavailable.',
            'support.send': 'Send',
            'support.account': 'Account: {name}',
            'support.customer': 'Customer',
            'support.refresh': 'Refresh',
            'support.connecting': 'Connecting message updates…',
            'support.reconnecting': 'Reconnecting. You can still send messages or refresh.',
            'support.realtimeUnavailable': 'Automatic updates are unavailable. Refresh to receive messages.',
            'support.older': 'Load earlier messages',
            'support.you': 'You',
            'support.staff': 'Staff',
            'support.loading': 'Loading messages…',
            'support.sending': 'Sending…',
            'support.requestError': 'Unable to load or send messages. Your unsent text is kept; please try again.',
            'support.rateLimit': 'Too many requests. Please wait a minute and try again.',
            'support.conflict': 'This send conflicts with an earlier request. Refresh the conversation and check its content before retrying.',
            'support.invalid': 'Please check your name, email and message.',
            'support.authExpired': 'Your login session is invalid. Please sign in again.',
            'support.sessionExpired': 'Your chat session has expired. Enter your name and email to start a new session.'
        }
    });

    /* --- Task 2: giao diện quản lý hội thoại CSKH --------------------- */
    reg({
        vi: {
            'admSupport.title': 'Phản hồi của khách hàng',
            'admSupport.inbox': 'Hội thoại',
            'admSupport.thread': 'Nội dung trao đổi',
            'admSupport.unavailable': 'Hội thoại hiện chưa khả dụng.',
            'admSupport.loading': 'Đang tải hội thoại…',
            'admSupport.error': 'Không tải được hội thoại. Vui lòng thử lại sau.',
            'admSupport.empty': 'Chưa có hội thoại nào.',
            'admSupport.choose': 'Chọn một hội thoại',
            'admSupport.chooseDescription': 'Nội dung trao đổi với khách hàng sẽ hiển thị tại đây.',
            'admSupport.back': 'Quay lại danh sách hội thoại',
            'admSupport.messages': 'Tin nhắn',
            'admSupport.reply': 'Nội dung phản hồi',
            'admSupport.replyPlaceholder': 'Nhập phản hồi…',
            'admSupport.replyUnavailable': 'Chức năng phản hồi hiện chưa khả dụng.',
            'admSupport.send': 'Gửi',
            'admSupport.unread': 'Chưa đọc',
            'admSupport.readError': 'Chưa cập nhật được trạng thái đã đọc. Hãy làm mới hội thoại để thử lại.',
            'admSupport.guest': 'Khách vãng lai',
            'admSupport.customer': 'Khách hàng',
            'admSupport.admin': 'Nhân viên',
            'admSupport.auto': 'Tin tự động',
            'admSupport.previous': 'Trước',
            'admSupport.next': 'Sau',
            'admSupport.expired': 'Hội thoại không còn khả dụng hoặc phiên khách đã hết hạn. Vui lòng làm mới danh sách.'
        },
        en: {
            'admSupport.title': 'Customer feedback',
            'admSupport.inbox': 'Conversations',
            'admSupport.thread': 'Conversation',
            'admSupport.unavailable': 'Conversations are currently unavailable.',
            'admSupport.loading': 'Loading conversations…',
            'admSupport.error': 'Unable to load conversations. Please try again later.',
            'admSupport.empty': 'No conversations yet.',
            'admSupport.choose': 'Select a conversation',
            'admSupport.chooseDescription': 'Your conversation with the customer will appear here.',
            'admSupport.back': 'Back to conversations',
            'admSupport.messages': 'Messages',
            'admSupport.reply': 'Reply',
            'admSupport.replyPlaceholder': 'Type a reply…',
            'admSupport.replyUnavailable': 'Sending replies is currently unavailable.',
            'admSupport.send': 'Send',
            'admSupport.unread': 'Unread',
            'admSupport.readError': 'Unable to update read status. Refresh the conversation to try again.',
            'admSupport.guest': 'Guest',
            'admSupport.customer': 'Customer',
            'admSupport.admin': 'Staff',
            'admSupport.auto': 'Automatic message',
            'admSupport.previous': 'Previous',
            'admSupport.next': 'Next',
            'admSupport.expired': 'This conversation is unavailable or its guest session has expired. Please refresh the list.'
        }
    });

    // Tab "Nhật ký hoạt động" (admin-audit.js). Khoá động: admAudit.action.<ACTION>, admAudit.entity.<type>,
    // admAudit.role.<role> — giá trị lạ không có bản dịch thì admin-audit.js hiện nguyên chuỗi gốc.
    reg({
        vi: {
            'admAudit.title': 'Nhật ký hoạt động',
            'admAudit.group': 'Nhóm', 'admAudit.groupAll': 'Tất cả', 'admAudit.groupAdmin': 'Quản trị', 'admAudit.groupCustomer': 'Khách hàng',
            'admAudit.customerOnly': 'Chỉ hiển thị hoạt động của khách hàng',
            'admAudit.actor': 'Người thực hiện', 'admAudit.action': 'Hành động', 'admAudit.entityType': 'Loại đối tượng',
            'admAudit.entityId': 'Mã đối tượng', 'admAudit.from': 'Từ ngày', 'admAudit.to': 'Đến ngày', 'admAudit.any': 'Tất cả',
            'admAudit.apply': 'Lọc', 'admAudit.clear': 'Xóa lọc',
            'admAudit.details': 'Chi tiết', 'admAudit.hideDetails': 'Ẩn chi tiết',
            'admAudit.colTime': 'Thời gian', 'admAudit.colEntity': 'Đối tượng', 'admAudit.colIp': 'IP',
            'admAudit.key': 'Khóa', 'admAudit.before': 'Trước', 'admAudit.after': 'Sau',
            'admAudit.viewing': 'Đang xem lịch sử: {type} #{id}', 'admAudit.chipRemove': 'Bỏ lọc đối tượng',
            'admAudit.empty': 'Không có nhật ký phù hợp', 'admAudit.deleted': 'Tài khoản đã xóa',
            'admAudit.noChanges': 'Không có dữ liệu thay đổi',
            'admAudit.pageInfo': 'Trang {page} / {pages} ({total} bản ghi)', 'admAudit.loading': 'Đang tải…',
            'admAudit.forbidden': 'Bạn không có quyền xem nhật ký này',
            'admAudit.loadError': 'Không tải được nhật ký. Kiểm tra kết nối.', 'admAudit.retry': 'Thử lại',
            'admAudit.errRange': 'Từ ngày phải trước hoặc bằng Đến ngày',
            'admAudit.logId': 'Mã nhật ký', 'admAudit.userAgent': 'User agent',
            'admAudit.action.PRODUCT_CREATE': 'Tạo sản phẩm', 'admAudit.action.PRODUCT_UPDATE': 'Sửa sản phẩm',
            'admAudit.action.PRODUCT_HIDE': 'Ẩn sản phẩm', 'admAudit.action.PRODUCT_VARIANT_CHANGE': 'Đổi size / màu sản phẩm',
            'admAudit.action.ORDER_STATUS_CHANGE': 'Đổi trạng thái đơn', 'admAudit.action.ORDER_SHIPPING_CHANGE': 'Đổi trạng thái vận chuyển',
            'admAudit.action.ORDER_DELETE': 'Xóa đơn hàng', 'admAudit.action.USER_BLACKLIST': 'Thêm vào danh sách đen',
            'admAudit.action.USER_UNBLACKLIST': 'Gỡ khỏi danh sách đen', 'admAudit.action.REVIEW_VISIBILITY': 'Ẩn / hiện đánh giá',
            'admAudit.action.ROLE_CHANGE': 'Đổi vai trò tài khoản', 'admAudit.action.ORDER_PLACE': 'Đặt đơn hàng',
            'admAudit.action.ORDER_CANCEL_BY_CUSTOMER': 'Khách hủy đơn', 'admAudit.action.REVIEW_CREATE': 'Viết đánh giá',
            'admAudit.action.REVIEW_UPDATE': 'Sửa đánh giá', 'admAudit.action.REVIEW_DELETE': 'Xóa đánh giá',
            'admAudit.action.REVIEW_REPLY_CREATE': 'Trả lời đánh giá', 'admAudit.action.REVIEW_REPLY_UPDATE': 'Sửa phản hồi đánh giá',
            'admAudit.action.REVIEW_REPLY_DELETE': 'Xóa phản hồi đánh giá',
            'admAudit.action.SUPPLIER_CREATE': 'Thêm nhà cung cấp', 'admAudit.action.SUPPLIER_UPDATE': 'Sửa nhà cung cấp',
            'admAudit.action.SUPPLIER_STATUS': 'Ngừng / mở lại hợp tác NCC',
            'admAudit.action.RECEIPT_CREATE': 'Lập phiếu nhập', 'admAudit.action.RECEIPT_UPDATE': 'Sửa phiếu nhập',
            'admAudit.action.RECEIPT_SUBMIT': 'Gửi duyệt phiếu nhập', 'admAudit.action.RECEIPT_APPROVE': 'Duyệt phiếu nhập',
            'admAudit.action.RECEIPT_REJECT': 'Từ chối phiếu nhập', 'admAudit.action.RECEIPT_CANCEL': 'Hủy phiếu nhập',
            'admAudit.action.RECEIPT_RECEIVE': 'Nhận hàng nhập kho',
            'admAudit.action.FLASH_SALE_CREATE': 'Tạo chương trình Flash Sale', 'admAudit.action.FLASH_SALE_UPDATE': 'Sửa chương trình Flash Sale',
            'admAudit.action.FLASH_SALE_STOP': 'Ngưng chương trình Flash Sale',
            'admAudit.action.VOUCHER_CREATE': 'Tạo mã giảm giá', 'admAudit.action.VOUCHER_UPDATE': 'Sửa mã giảm giá',
            'admAudit.action.VOUCHER_STATUS': 'Ngưng / mở lại mã giảm giá', 'admAudit.action.VOUCHER_DELETE': 'Xoá mã giảm giá',
            'admAudit.action.FAQ_CREATE': 'Thêm câu hỏi thường gặp', 'admAudit.action.FAQ_UPDATE': 'Sửa câu hỏi thường gặp',
            'admAudit.action.FAQ_DELETE': 'Xoá câu hỏi thường gặp',
            'admAudit.entity.order': 'Đơn hàng', 'admAudit.entity.product': 'Sản phẩm', 'admAudit.entity.user': 'Tài khoản',
            'admAudit.entity.review': 'Đánh giá', 'admAudit.entity.supplier': 'Nhà cung cấp', 'admAudit.entity.receipt': 'Phiếu nhập',
            'admAudit.entity.flash_sale': 'Chương trình Flash Sale', 'admAudit.entity.voucher': 'Mã giảm giá',
            'admAudit.entity.faq': 'Câu hỏi thường gặp',
            'admAudit.role.admin': 'Quản trị viên', 'admAudit.role.staff': 'Nhân viên', 'admAudit.role.customer': 'Khách hàng',
            'admAudit.role.cli': 'Dòng lệnh (CLI)'
        },
        en: {
            'admAudit.title': 'Activity log',
            'admAudit.group': 'Group', 'admAudit.groupAll': 'All', 'admAudit.groupAdmin': 'Back office', 'admAudit.groupCustomer': 'Customers',
            'admAudit.customerOnly': 'Showing customer activity only',
            'admAudit.actor': 'Actor', 'admAudit.action': 'Action', 'admAudit.entityType': 'Entity type',
            'admAudit.entityId': 'Entity ID', 'admAudit.from': 'From', 'admAudit.to': 'To', 'admAudit.any': 'All',
            'admAudit.apply': 'Filter', 'admAudit.clear': 'Clear filters',
            'admAudit.details': 'Details', 'admAudit.hideDetails': 'Hide details',
            'admAudit.colTime': 'Time', 'admAudit.colEntity': 'Entity', 'admAudit.colIp': 'IP',
            'admAudit.key': 'Key', 'admAudit.before': 'Before', 'admAudit.after': 'After',
            'admAudit.viewing': 'Viewing history: {type} #{id}', 'admAudit.chipRemove': 'Remove entity filter',
            'admAudit.empty': 'No matching activity', 'admAudit.deleted': 'Deleted account',
            'admAudit.noChanges': 'No changed data',
            'admAudit.pageInfo': 'Page {page} / {pages} ({total} records)', 'admAudit.loading': 'Loading…',
            'admAudit.forbidden': 'You do not have permission to view this log',
            'admAudit.loadError': 'Could not load the log. Check your connection.', 'admAudit.retry': 'Retry',
            'admAudit.errRange': 'From date must be on or before To date',
            'admAudit.logId': 'Log ID', 'admAudit.userAgent': 'User agent',
            'admAudit.action.PRODUCT_CREATE': 'Create product', 'admAudit.action.PRODUCT_UPDATE': 'Update product',
            'admAudit.action.PRODUCT_HIDE': 'Hide product', 'admAudit.action.PRODUCT_VARIANT_CHANGE': 'Change product variants',
            'admAudit.action.ORDER_STATUS_CHANGE': 'Change order status', 'admAudit.action.ORDER_SHIPPING_CHANGE': 'Change shipping status',
            'admAudit.action.ORDER_DELETE': 'Delete order', 'admAudit.action.USER_BLACKLIST': 'Add to blacklist',
            'admAudit.action.USER_UNBLACKLIST': 'Remove from blacklist', 'admAudit.action.REVIEW_VISIBILITY': 'Change review visibility',
            'admAudit.action.ROLE_CHANGE': 'Change account role', 'admAudit.action.ORDER_PLACE': 'Place order',
            'admAudit.action.ORDER_CANCEL_BY_CUSTOMER': 'Order cancelled by customer', 'admAudit.action.REVIEW_CREATE': 'Write review',
            'admAudit.action.REVIEW_UPDATE': 'Edit review', 'admAudit.action.REVIEW_DELETE': 'Delete review',
            'admAudit.action.REVIEW_REPLY_CREATE': 'Reply to review', 'admAudit.action.REVIEW_REPLY_UPDATE': 'Edit review reply',
            'admAudit.action.REVIEW_REPLY_DELETE': 'Delete review reply',
            'admAudit.action.SUPPLIER_CREATE': 'Add supplier', 'admAudit.action.SUPPLIER_UPDATE': 'Update supplier',
            'admAudit.action.SUPPLIER_STATUS': 'Deactivate / reactivate supplier',
            'admAudit.action.RECEIPT_CREATE': 'Create purchase receipt', 'admAudit.action.RECEIPT_UPDATE': 'Update purchase receipt',
            'admAudit.action.RECEIPT_SUBMIT': 'Submit purchase receipt', 'admAudit.action.RECEIPT_APPROVE': 'Approve purchase receipt',
            'admAudit.action.RECEIPT_REJECT': 'Reject purchase receipt', 'admAudit.action.RECEIPT_CANCEL': 'Cancel purchase receipt',
            'admAudit.action.RECEIPT_RECEIVE': 'Receive goods',
            'admAudit.action.FLASH_SALE_CREATE': 'Create Flash Sale program', 'admAudit.action.FLASH_SALE_UPDATE': 'Update Flash Sale program',
            'admAudit.action.FLASH_SALE_STOP': 'Stop Flash Sale program',
            'admAudit.action.VOUCHER_CREATE': 'Create voucher', 'admAudit.action.VOUCHER_UPDATE': 'Update voucher',
            'admAudit.action.VOUCHER_STATUS': 'Deactivate / reactivate voucher', 'admAudit.action.VOUCHER_DELETE': 'Delete voucher',
            'admAudit.action.FAQ_CREATE': 'Create FAQ', 'admAudit.action.FAQ_UPDATE': 'Update FAQ',
            'admAudit.action.FAQ_DELETE': 'Delete FAQ',
            'admAudit.entity.order': 'Order', 'admAudit.entity.product': 'Product', 'admAudit.entity.user': 'Account',
            'admAudit.entity.review': 'Review', 'admAudit.entity.supplier': 'Supplier', 'admAudit.entity.receipt': 'Purchase receipt',
            'admAudit.entity.flash_sale': 'Flash Sale program', 'admAudit.entity.voucher': 'Voucher',
            'admAudit.entity.faq': 'FAQ',
            'admAudit.role.admin': 'Admin', 'admAudit.role.staff': 'Staff', 'admAudit.role.customer': 'Customer',
            'admAudit.role.cli': 'Command line (CLI)'
        }
    });

    // Trang "Nhà cung cấp" (admin-suppliers.js). admSup.err.<trường> = lỗi theo ô, dùng cho cả kiểm phía client lẫn
    // field server trả về (không hiện câu tiếng Việt của server khi đang ở EN).
    reg({
        vi: {
            'admSup.title': 'Nhà cung cấp',
            'admSup.searchLabel': 'Tìm kiếm', 'admSup.search': 'Mã, tên hoặc SĐT', 'admSup.searchBtn': 'Tìm',
            'admSup.status': 'Trạng thái', 'admSup.statusAll': 'Tất cả', 'admSup.statusActive': 'Đang hợp tác',
            'admSup.statusInactive': 'Ngừng hợp tác',
            'admSup.add': 'Thêm nhà cung cấp',
            'admSup.thCode': 'Mã', 'admSup.thName': 'Tên', 'admSup.thContact': 'Người liên hệ', 'admSup.thPhone': 'Số điện thoại',
            'admSup.thEmail': 'Email', 'admSup.thStatus': 'Trạng thái', 'admSup.thActions': 'Thao tác',
            'admSup.empty': 'Chưa có nhà cung cấp nào.', 'admSup.noMatch': 'Không có nhà cung cấp phù hợp.',
            'admSup.loadError': 'Không tải được danh sách nhà cung cấp.', 'admSup.retry': 'Thử lại',
            'admSup.view': 'Xem', 'admSup.edit': 'Sửa', 'admSup.stop': 'Ngừng hợp tác', 'admSup.resume': 'Mở lại hợp tác',
            'admSup.viewAria': 'Xem nhà cung cấp {code}', 'admSup.editAria': 'Sửa nhà cung cấp {code}',
            'admSup.stopAria': 'Ngừng hợp tác với nhà cung cấp {code}', 'admSup.resumeAria': 'Mở lại hợp tác với nhà cung cấp {code}',
            'admSup.modalAdd': 'Thêm nhà cung cấp', 'admSup.modalEdit': 'Sửa nhà cung cấp {code}', 'admSup.modalView': 'Nhà cung cấp {code}',
            'admSup.f.code': 'Mã nhà cung cấp', 'admSup.f.name': 'Tên nhà cung cấp', 'admSup.f.contact_name': 'Người liên hệ',
            'admSup.f.phone': 'Số điện thoại', 'admSup.f.email': 'Email', 'admSup.f.address': 'Địa chỉ',
            'admSup.f.tax_code': 'Mã số thuế', 'admSup.f.note': 'Ghi chú', 'admSup.f.created': 'Ngày tạo',
            'admSup.f.updated': 'Cập nhật lần cuối', 'admSup.required': 'bắt buộc',
            'admSup.codeHint': 'Chữ, số hoặc dấu gạch ngang, 2–20 ký tự. Không sửa được sau khi tạo.',
            'admSup.codeLocked': 'Mã nhà cung cấp không sửa được sau khi tạo.',
            'admSup.save': 'Lưu', 'admSup.saving': 'Đang lưu…',
            'admSup.err.code': 'Mã gồm 2–20 ký tự chữ (A–Z), số hoặc dấu gạch ngang.',
            'admSup.err.name': 'Nhập tên nhà cung cấp (tối đa 200 ký tự).',
            'admSup.err.contact_name': 'Người liên hệ tối đa 120 ký tự.',
            'admSup.err.phone': 'Số điện thoại gồm 8–20 chữ số hoặc dấu +.',
            'admSup.err.email': 'Email không đúng định dạng (vd ten@congty.vn).',
            'admSup.err.address': 'Địa chỉ tối đa 300 ký tự.',
            'admSup.err.tax_code': 'Mã số thuế gồm 10–14 chữ số hoặc dấu gạch ngang.',
            'admSup.err.note': 'Ghi chú tối đa 500 ký tự.',
            'admSup.err.codeExists': 'Mã nhà cung cấp đã tồn tại.',
            'admSup.err.codeImmutable': 'Không sửa được mã nhà cung cấp.',
            'admSup.err.forbidden': 'Tài khoản không có quyền thực hiện thao tác này.',
            'admSup.err.notFound': 'Không tìm thấy nhà cung cấp.',
            'admSup.err.invalid': 'Dữ liệu chưa hợp lệ, vui lòng kiểm tra lại.',
            'admSup.err.generic': 'Không lưu được. Vui lòng thử lại.',
            'admSup.err.status': 'Không đổi được trạng thái. Vui lòng thử lại.',
            'admSup.confirmStopTitle': 'Ngừng hợp tác?',
            'admSup.confirmStop': 'Ngừng hợp tác với {name} ({code})? Không lập được phiếu nhập mới với nhà cung cấp này; phiếu đang dở vẫn xử lý tiếp.',
            'admSup.confirmResumeTitle': 'Mở lại hợp tác?',
            'admSup.confirmResume': 'Mở lại hợp tác với {name} ({code})?',
            'admSup.toastCreated': 'Đã thêm nhà cung cấp {code}', 'admSup.toastUpdated': 'Đã lưu nhà cung cấp {code}',
            'admSup.toastStopped': 'Đã ngừng hợp tác với {code}', 'admSup.toastResumed': 'Đã mở lại hợp tác với {code}'
        },
        en: {
            'admSup.title': 'Suppliers',
            'admSup.searchLabel': 'Search', 'admSup.search': 'Code, name or phone', 'admSup.searchBtn': 'Search',
            'admSup.status': 'Status', 'admSup.statusAll': 'All', 'admSup.statusActive': 'Active',
            'admSup.statusInactive': 'Inactive',
            'admSup.add': 'Add supplier',
            'admSup.thCode': 'Code', 'admSup.thName': 'Name', 'admSup.thContact': 'Contact person', 'admSup.thPhone': 'Phone',
            'admSup.thEmail': 'Email', 'admSup.thStatus': 'Status', 'admSup.thActions': 'Actions',
            'admSup.empty': 'No suppliers yet.', 'admSup.noMatch': 'No matching suppliers.',
            'admSup.loadError': 'Could not load suppliers.', 'admSup.retry': 'Retry',
            'admSup.view': 'View', 'admSup.edit': 'Edit', 'admSup.stop': 'Deactivate', 'admSup.resume': 'Reactivate',
            'admSup.viewAria': 'View supplier {code}', 'admSup.editAria': 'Edit supplier {code}',
            'admSup.stopAria': 'Deactivate supplier {code}', 'admSup.resumeAria': 'Reactivate supplier {code}',
            'admSup.modalAdd': 'Add supplier', 'admSup.modalEdit': 'Edit supplier {code}', 'admSup.modalView': 'Supplier {code}',
            'admSup.f.code': 'Supplier code', 'admSup.f.name': 'Supplier name', 'admSup.f.contact_name': 'Contact person',
            'admSup.f.phone': 'Phone', 'admSup.f.email': 'Email', 'admSup.f.address': 'Address',
            'admSup.f.tax_code': 'Tax code', 'admSup.f.note': 'Note', 'admSup.f.created': 'Created',
            'admSup.f.updated': 'Last updated', 'admSup.required': 'required',
            'admSup.codeHint': 'Letters, digits or hyphens, 2–20 characters. Cannot be changed later.',
            'admSup.codeLocked': 'The supplier code cannot be changed after creation.',
            'admSup.save': 'Save', 'admSup.saving': 'Saving…',
            'admSup.err.code': 'Code must be 2–20 letters (A–Z), digits or hyphens.',
            'admSup.err.name': 'Enter the supplier name (up to 200 characters).',
            'admSup.err.contact_name': 'Contact person: up to 120 characters.',
            'admSup.err.phone': 'Phone must be 8–20 digits or +.',
            'admSup.err.email': 'Invalid email (e.g. name@company.com).',
            'admSup.err.address': 'Address: up to 300 characters.',
            'admSup.err.tax_code': 'Tax code must be 10–14 digits or hyphens.',
            'admSup.err.note': 'Note: up to 500 characters.',
            'admSup.err.codeExists': 'This supplier code already exists.',
            'admSup.err.codeImmutable': 'The supplier code cannot be changed.',
            'admSup.err.forbidden': 'Your account is not allowed to do this.',
            'admSup.err.notFound': 'Supplier not found.',
            'admSup.err.invalid': 'Some data is invalid, please check again.',
            'admSup.err.generic': 'Could not save. Please try again.',
            'admSup.err.status': 'Could not change the status. Please try again.',
            'admSup.confirmStopTitle': 'Deactivate supplier?',
            'admSup.confirmStop': 'Deactivate {name} ({code})? New stock receipts cannot use this supplier; receipts in progress continue.',
            'admSup.confirmResumeTitle': 'Reactivate supplier?',
            'admSup.confirmResume': 'Reactivate {name} ({code})?',
            'admSup.toastCreated': 'Supplier {code} added', 'admSup.toastUpdated': 'Supplier {code} saved',
            'admSup.toastStopped': 'Deactivated {code}', 'admSup.toastResumed': 'Reactivated {code}'
        }
    });

    // Trang "Nhập kho" (admin-receipts.js). Khoá động: admRcp.st.<trạng thái>, admRcp.act.<thao tác>, admRcp.actor.<mốc>,
    // admRcp.mode.<chế độ SP>, admRcp.warn.<cờ>, admRcp.reason.<lý do server>, admRcp.toast.<thao tác>, admRcp.<thao tác>Title / Msg.
    reg({
        vi: {
            'admRcp.title': 'Nhập kho', 'admRcp.searchLabel': 'Mã phiếu', 'admRcp.searchPh': 'VD: PN-000012', 'admRcp.searchBtn': 'Tìm',
            'admRcp.status': 'Trạng thái', 'admRcp.thStatus': 'Trạng thái', 'admRcp.all': 'Tất cả', 'admRcp.add': 'Lập phiếu nhập',
            'admRcp.st.draft': 'Nháp', 'admRcp.st.pending': 'Chờ duyệt', 'admRcp.st.approved': 'Đã duyệt',
            'admRcp.st.received': 'Đã nhận hàng', 'admRcp.st.cancelled': 'Đã huỷ',
            'admRcp.thCode': 'Mã phiếu', 'admRcp.thLines': 'Số dòng', 'admRcp.thQty': 'Tổng SL', 'admRcp.thTotal': 'Tổng tiền',
            'admRcp.thCreated': 'Ngày tạo', 'admRcp.thActions': 'Thao tác', 'admRcp.thSku': 'SKU', 'admRcp.thProduct': 'Sản phẩm',
            'admRcp.thSize': 'Size', 'admRcp.thColor': 'Màu', 'admRcp.thStock': 'Tồn hiện tại', 'admRcp.thWarn': 'Cảnh báo',
            'admRcp.thQtyCol': 'Số lượng', 'admRcp.thUnitCost': 'Giá nhập (₫)', 'admRcp.thLineTotal': 'Thành tiền',
            'admRcp.thBefore': 'Tồn trước', 'admRcp.thAdded': 'Nhập thêm', 'admRcp.thAfter': 'Tồn sau',
            'admRcp.empty': 'Chưa có phiếu nhập nào.', 'admRcp.noMatch': 'Không có phiếu nhập phù hợp.',
            'admRcp.loadError': 'Không tải được danh sách phiếu nhập.', 'admRcp.retry': 'Thử lại',
            'admRcp.view': 'Xem', 'admRcp.viewAria': 'Xem phiếu {code}', 'admRcp.inactiveSuffix': '(đã ngừng)',
            'admRcp.editorAdd': 'Lập phiếu nhập', 'admRcp.editorEdit': 'Sửa phiếu {code}',
            'admRcp.f.supplier': 'Nhà cung cấp', 'admRcp.f.expected': 'Ngày dự kiến nhận', 'admRcp.f.note': 'Ghi chú',
            'admRcp.chooseSupplier': '— Chọn nhà cung cấp —',
            'admRcp.supplierLocked': 'NCC này đã ngừng hợp tác: chỉ giữ nguyên được; muốn đổi thì chọn NCC đang hợp tác.',
            'admRcp.productSearch': 'Tìm sản phẩm', 'admRcp.productSearchPh': 'Tên, slug hoặc mã sản phẩm',
            'admRcp.productHint': 'Gõ tên, slug hoặc mã sản phẩm để tìm.', 'admRcp.productNone': 'Không có sản phẩm phù hợp.',
            'admRcp.productLoadError': 'Không tải được danh sách sản phẩm.',
            'admRcp.variantsOf': 'Biến thể nhập được của {name}', 'admRcp.variantsLoading': 'Đang tải biến thể…',
            'admRcp.variantsError': 'Không tải được biến thể.', 'admRcp.variantsNone': 'Sản phẩm không có biến thể nhập kho được.',
            'admRcp.mode.base': 'Không biến thể', 'admRcp.mode.size': 'Theo size', 'admRcp.mode.color': 'Theo màu',
            'admRcp.mode.size_color': 'Theo size + màu',
            'admRcp.addLine': 'Thêm', 'admRcp.added': 'Đã thêm', 'admRcp.addAria': 'Thêm {sku} vào phiếu', 'admRcp.removeAria': 'Xoá dòng {sku}',
            'admRcp.warn.product': 'Sản phẩm đang ẩn', 'admRcp.warn.variant': 'Biến thể đang tắt', 'admRcp.warn.color': 'Màu đang tắt',
            'admRcp.warn.invalid': 'Không còn hợp lệ',
            'admRcp.itemsEmpty': 'Chưa có dòng hàng nào. Tìm sản phẩm ở trên để thêm.',
            'admRcp.qtyAria': 'Số lượng {sku}', 'admRcp.costAria': 'Giá nhập {sku}',
            'admRcp.totals': 'Tổng: {lines} dòng · {qty} sản phẩm · {total}',
            'admRcp.saveDraft': 'Lưu nháp', 'admRcp.saving': 'Đang gửi…',
            'admRcp.err.supplier': 'Chọn nhà cung cấp.', 'admRcp.err.supplierInactive': 'Nhà cung cấp đã ngừng hợp tác, không lập phiếu mới được.',
            'admRcp.err.supplierNotFound': 'Không tìm thấy nhà cung cấp.', 'admRcp.err.expected_date': 'Ngày dự kiến không hợp lệ.',
            'admRcp.err.note': 'Ghi chú tối đa 500 ký tự.', 'admRcp.err.items': 'Phiếu cần ít nhất 1 dòng hàng.',
            'admRcp.err.tooMany': 'Phiếu tối đa 200 dòng hàng.', 'admRcp.err.qty': 'Số lượng từ 1 đến 100.000.',
            'admRcp.err.cost': 'Giá nhập từ 0 đến 1.000.000.000.',
            'admRcp.err.rowsInvalid': 'Có dòng hàng không hợp lệ — xem các dòng báo đỏ.',
            'admRcp.err.state': 'Phiếu đã đổi trạng thái (hiện là: {status}). Đã tải lại.',
            'admRcp.err.reason': 'Bắt buộc nhập lý do (tối đa 250 ký tự).',
            'admRcp.err.forbidden': 'Tài khoản không có quyền thực hiện thao tác này.', 'admRcp.err.notFound': 'Không tìm thấy phiếu nhập.',
            'admRcp.err.invalid': 'Dữ liệu chưa hợp lệ, vui lòng kiểm tra lại.', 'admRcp.err.generic': 'Không xử lý được. Vui lòng thử lại.',
            'admRcp.reason.NOT_FOUND': 'Không tìm thấy biến thể.', 'admRcp.reason.PRODUCT_MISMATCH': 'Biến thể không thuộc sản phẩm này.',
            'admRcp.reason.NOT_LEAF': 'Không còn là biến thể nhập kho hợp lệ.', 'admRcp.reason.OVERFLOW': 'Tồn sau khi nhập vượt giới hạn cho phép.',
            'admRcp.rowLine': 'Dòng {n} ({sku})',
            'admRcp.detailTitle': 'Phiếu nhập {code}', 'admRcp.detailError': 'Không tải được phiếu nhập.', 'admRcp.detailItems': 'Dòng hàng',
            'admRcp.rejectedBox': 'Bị từ chối lần gần nhất', 'admRcp.cancelReason': 'Lý do huỷ', 'admRcp.timeline': 'Lịch sử xử lý',
            'admRcp.deletedAccount': 'Tài khoản đã xóa',
            'admRcp.actor.created': 'Lập phiếu', 'admRcp.actor.submitted': 'Gửi duyệt', 'admRcp.actor.approved': 'Duyệt',
            'admRcp.actor.rejected': 'Từ chối', 'admRcp.actor.received': 'Nhận hàng', 'admRcp.actor.cancelled': 'Huỷ phiếu',
            'admRcp.act.edit': 'Sửa', 'admRcp.act.submit': 'Gửi duyệt', 'admRcp.act.approve': 'Duyệt', 'admRcp.act.reject': 'Từ chối',
            'admRcp.act.cancel': 'Huỷ phiếu', 'admRcp.act.receive': 'Nhận hàng',
            'admRcp.submitTitle': 'Gửi duyệt phiếu {code}?', 'admRcp.submitMsg': 'Phiếu chuyển sang Chờ duyệt và không sửa được nữa, trừ khi bị từ chối.',
            'admRcp.approveTitle': 'Duyệt phiếu {code}?', 'admRcp.approveMsg': 'Sau khi duyệt, kho có thể nhận hàng theo phiếu này.',
            'admRcp.rejectTitle': 'Từ chối phiếu {code}', 'admRcp.rejectMsg': 'Phiếu quay về Nháp để người lập sửa rồi gửi lại.',
            'admRcp.cancelTitle': 'Huỷ phiếu {code}', 'admRcp.cancelMsg': 'Phiếu đã huỷ không dùng lại được.',
            'admRcp.receiveTitle': 'Nhận hàng theo phiếu {code}',
            'admRcp.receiveMsg': 'Số lượng dưới đây sẽ được cộng vào tồn kho của từng biến thể. Chỉ nhận được 1 lần.',
            'admRcp.receiveDoneTitle': 'Đã nhận hàng — phiếu {code}', 'admRcp.receiveDoneMsg': 'Tồn kho từng biến thể trước và sau khi nhận:',
            'admRcp.reasonLabel': 'Lý do', 'admRcp.reasonCount': '{n}/250 ký tự',
            'admRcp.toast.created': 'Đã lưu nháp phiếu {code}', 'admRcp.toast.updated': 'Đã lưu phiếu {code}',
            'admRcp.toast.submit': 'Đã gửi duyệt phiếu {code}', 'admRcp.toast.approve': 'Đã duyệt phiếu {code}',
            'admRcp.toast.reject': 'Đã từ chối phiếu {code}', 'admRcp.toast.cancel': 'Đã huỷ phiếu {code}',
            'admRcp.toast.receive': 'Đã nhận hàng theo phiếu {code}'
        },
        en: {
            'admRcp.title': 'Stock receipts', 'admRcp.searchLabel': 'Receipt code', 'admRcp.searchPh': 'e.g. PN-000012', 'admRcp.searchBtn': 'Search',
            'admRcp.status': 'Status', 'admRcp.thStatus': 'Status', 'admRcp.all': 'All', 'admRcp.add': 'New receipt',
            'admRcp.st.draft': 'Draft', 'admRcp.st.pending': 'Pending', 'admRcp.st.approved': 'Approved',
            'admRcp.st.received': 'Received', 'admRcp.st.cancelled': 'Cancelled',
            'admRcp.thCode': 'Receipt', 'admRcp.thLines': 'Lines', 'admRcp.thQty': 'Total qty', 'admRcp.thTotal': 'Total cost',
            'admRcp.thCreated': 'Created', 'admRcp.thActions': 'Actions', 'admRcp.thSku': 'SKU', 'admRcp.thProduct': 'Product',
            'admRcp.thSize': 'Size', 'admRcp.thColor': 'Color', 'admRcp.thStock': 'Current stock', 'admRcp.thWarn': 'Warnings',
            'admRcp.thQtyCol': 'Quantity', 'admRcp.thUnitCost': 'Unit cost (₫)', 'admRcp.thLineTotal': 'Line total',
            'admRcp.thBefore': 'Before', 'admRcp.thAdded': 'Added', 'admRcp.thAfter': 'After',
            'admRcp.empty': 'No receipts yet.', 'admRcp.noMatch': 'No matching receipts.',
            'admRcp.loadError': 'Could not load receipts.', 'admRcp.retry': 'Retry',
            'admRcp.view': 'View', 'admRcp.viewAria': 'View receipt {code}', 'admRcp.inactiveSuffix': '(inactive)',
            'admRcp.editorAdd': 'New stock receipt', 'admRcp.editorEdit': 'Edit receipt {code}',
            'admRcp.f.supplier': 'Supplier', 'admRcp.f.expected': 'Expected date', 'admRcp.f.note': 'Note',
            'admRcp.chooseSupplier': '— Choose a supplier —',
            'admRcp.supplierLocked': 'This supplier is inactive: it can only be kept; to change, pick an active supplier.',
            'admRcp.productSearch': 'Find product', 'admRcp.productSearchPh': 'Name, slug or product ID',
            'admRcp.productHint': 'Type a product name, slug or ID to search.', 'admRcp.productNone': 'No matching products.',
            'admRcp.productLoadError': 'Could not load products.',
            'admRcp.variantsOf': 'Receivable variants of {name}', 'admRcp.variantsLoading': 'Loading variants…',
            'admRcp.variantsError': 'Could not load variants.', 'admRcp.variantsNone': 'This product has no receivable variants.',
            'admRcp.mode.base': 'No variants', 'admRcp.mode.size': 'By size', 'admRcp.mode.color': 'By color',
            'admRcp.mode.size_color': 'By size + color',
            'admRcp.addLine': 'Add', 'admRcp.added': 'Added', 'admRcp.addAria': 'Add {sku} to the receipt', 'admRcp.removeAria': 'Remove line {sku}',
            'admRcp.warn.product': 'Product hidden', 'admRcp.warn.variant': 'Variant disabled', 'admRcp.warn.color': 'Color disabled',
            'admRcp.warn.invalid': 'No longer valid',
            'admRcp.itemsEmpty': 'No lines yet. Search for a product above to add one.',
            'admRcp.qtyAria': 'Quantity {sku}', 'admRcp.costAria': 'Unit cost {sku}',
            'admRcp.totals': 'Total: {lines} lines · {qty} items · {total}',
            'admRcp.saveDraft': 'Save draft', 'admRcp.saving': 'Sending…',
            'admRcp.err.supplier': 'Choose a supplier.', 'admRcp.err.supplierInactive': 'This supplier is inactive; new receipts are not allowed.',
            'admRcp.err.supplierNotFound': 'Supplier not found.', 'admRcp.err.expected_date': 'Invalid expected date.',
            'admRcp.err.note': 'Note: up to 500 characters.', 'admRcp.err.items': 'A receipt needs at least 1 line.',
            'admRcp.err.tooMany': 'A receipt can have at most 200 lines.', 'admRcp.err.qty': 'Quantity must be 1–100,000.',
            'admRcp.err.cost': 'Unit cost must be 0–1,000,000,000.',
            'admRcp.err.rowsInvalid': 'Some lines are invalid — see the lines marked in red.',
            'admRcp.err.state': 'The receipt status has changed (now: {status}). Reloaded.',
            'admRcp.err.reason': 'A reason is required (up to 250 characters).',
            'admRcp.err.forbidden': 'Your account is not allowed to do this.', 'admRcp.err.notFound': 'Receipt not found.',
            'admRcp.err.invalid': 'Some data is invalid, please check again.', 'admRcp.err.generic': 'Something went wrong. Please try again.',
            'admRcp.reason.NOT_FOUND': 'Variant not found.', 'admRcp.reason.PRODUCT_MISMATCH': 'Variant does not belong to this product.',
            'admRcp.reason.NOT_LEAF': 'No longer a valid receivable variant.', 'admRcp.reason.OVERFLOW': 'Stock would exceed the allowed limit.',
            'admRcp.rowLine': 'Line {n} ({sku})',
            'admRcp.detailTitle': 'Stock receipt {code}', 'admRcp.detailError': 'Could not load the receipt.', 'admRcp.detailItems': 'Lines',
            'admRcp.rejectedBox': 'Last rejection', 'admRcp.cancelReason': 'Cancel reason', 'admRcp.timeline': 'History',
            'admRcp.deletedAccount': 'Deleted account',
            'admRcp.actor.created': 'Created', 'admRcp.actor.submitted': 'Submitted', 'admRcp.actor.approved': 'Approved',
            'admRcp.actor.rejected': 'Rejected', 'admRcp.actor.received': 'Received', 'admRcp.actor.cancelled': 'Cancelled',
            'admRcp.act.edit': 'Edit', 'admRcp.act.submit': 'Submit', 'admRcp.act.approve': 'Approve', 'admRcp.act.reject': 'Reject',
            'admRcp.act.cancel': 'Cancel receipt', 'admRcp.act.receive': 'Receive goods',
            'admRcp.submitTitle': 'Submit receipt {code}?', 'admRcp.submitMsg': 'The receipt becomes Pending and can no longer be edited unless rejected.',
            'admRcp.approveTitle': 'Approve receipt {code}?', 'admRcp.approveMsg': 'Once approved, the warehouse can receive goods for this receipt.',
            'admRcp.rejectTitle': 'Reject receipt {code}', 'admRcp.rejectMsg': 'The receipt goes back to Draft for the creator to fix and resubmit.',
            'admRcp.cancelTitle': 'Cancel receipt {code}', 'admRcp.cancelMsg': 'A cancelled receipt cannot be reused.',
            'admRcp.receiveTitle': 'Receive goods for {code}',
            'admRcp.receiveMsg': 'The quantities below will be added to each variant\'s stock. This can only be done once.',
            'admRcp.receiveDoneTitle': 'Goods received — {code}', 'admRcp.receiveDoneMsg': 'Stock of each variant before and after receiving:',
            'admRcp.reasonLabel': 'Reason', 'admRcp.reasonCount': '{n}/250 characters',
            'admRcp.toast.created': 'Draft {code} saved', 'admRcp.toast.updated': 'Receipt {code} saved',
            'admRcp.toast.submit': 'Receipt {code} submitted', 'admRcp.toast.approve': 'Receipt {code} approved',
            'admRcp.toast.reject': 'Receipt {code} rejected', 'admRcp.toast.cancel': 'Receipt {code} cancelled',
            'admRcp.toast.receive': 'Goods received for {code}'
        }
    });

    reg({
        vi: {
            'admFlash.title': 'Flash Sale', 'admFlash.searchLabel': 'Tìm kiếm', 'admFlash.search': 'Tên chương trình', 'admFlash.searchBtn': 'Tìm',
            'admFlash.status': 'Trạng thái', 'admFlash.statusAll': 'Tất cả',
            'admFlash.st.scheduled': 'Chờ bắt đầu', 'admFlash.st.active': 'Đang chạy', 'admFlash.st.stopping': 'Chờ ngưng',
            'admFlash.st.stopped': 'Đã ngưng',
            'admFlash.thName': 'Tên chương trình', 'admFlash.thStart': 'Bắt đầu', 'admFlash.thDuration': 'Thời lượng',
            'admFlash.thItems': 'Số sản phẩm', 'admFlash.thStatus': 'Trạng thái', 'admFlash.thCreatedBy': 'Người tạo',
            'admFlash.thActions': 'Thao tác', 'admFlash.durationMin': '{n} phút',
            'admFlash.view': 'Xem', 'admFlash.viewAria': 'Xem chương trình {name}', 'admFlash.retry': 'Thử lại',
            'admFlash.stop': 'Ngưng chương trình', 'admFlash.stopAria': 'Ngưng chương trình {name}',
            'admFlash.empty': 'Chưa có chương trình Flash Sale nào.', 'admFlash.noMatch': 'Không có chương trình Flash Sale phù hợp.',
            'admFlash.loadError': 'Không tải được danh sách Flash Sale.', 'admFlash.deletedAccount': 'Tài khoản đã xóa',
            'admFlash.err.forbidden': 'Tài khoản không có quyền thực hiện thao tác này.',
            'admFlash.err.notFound': 'Không tìm thấy chương trình Flash Sale.',
            'admFlash.err.generic': 'Không tải được dữ liệu. Vui lòng thử lại.',
            'admFlash.modalView': 'Chương trình Flash Sale', 'admFlash.modalViewName': 'Chương trình Flash Sale: {name}',
            'admFlash.itemsTitle': 'Sản phẩm trong chương trình', 'admFlash.thImage': 'Ảnh', 'admFlash.thProduct': 'Sản phẩm',
            'admFlash.thPrice': 'Giá gốc', 'admFlash.thSalePrice': 'Giá Khuyến Mãi', 'admFlash.thFlashPrice': 'Giá flash',
            'admFlash.thPct': 'Giảm', 'admFlash.inactive': 'Ngừng bán', 'admFlash.notOnSale': 'Rời Khuyến Mãi',
            'admFlash.f.name': 'Tên chương trình', 'admFlash.f.status': 'Trạng thái', 'admFlash.f.startsAt': 'Giờ bắt đầu (giờ Việt Nam)',
            'admFlash.f.duration': 'Thời lượng mỗi vòng', 'admFlash.f.round': 'Vòng hiện tại',
            'admFlash.roundProgram': '{name} — tới {time}', 'admFlash.roundDefault': 'Flash Sale mặc định — tới {time}',
            'admFlash.f.nextRounds': 'Giờ bắt đầu 3 vòng kế tiếp', 'admFlash.f.createdBy': 'Người tạo',
            'admFlash.f.updatedBy': 'Sửa lần cuối', 'admFlash.f.stoppedBy': 'Người bấm ngưng', 'admFlash.f.stoppedAt': 'Ngưng có hiệu lực lúc',
            'admFlash.pendingTitle': 'Thay đổi chờ áp dụng từ {time}',
            'admFlash.diff.name': 'Tên: {from} → {to}', 'admFlash.diff.duration': 'Thời lượng: {from} → {to} phút',
            'admFlash.diff.add': 'Thêm: {name} ({price})', 'admFlash.diff.remove': 'Bỏ: {name}',
            'admFlash.diff.price': 'Đổi giá: {name} {from} → {to}', 'admFlash.diff.none': 'Không có khác biệt',
            'admFlash.warn.FLASH_PRODUCT_INACTIVE': '{name} đã ngừng bán.',
            'admFlash.warn.FLASH_PRODUCT_NOT_ON_SALE': '{name} không còn trong mục Khuyến Mãi.',
            'admFlash.historyTitle': 'Lịch sử phiên bản', 'admFlash.version': 'Phiên bản {n}', 'admFlash.versionFrom': 'Từ {from}',
            'admFlash.versionCreatedBy': 'Tạo: {name}', 'admFlash.versionUpdatedBy': 'Sửa: {name}', 'admFlash.voided': 'Đã hủy do ngưng',
            'admFlash.add': 'Tạo chương trình', 'admFlash.edit': 'Sửa', 'admFlash.editAria': 'Sửa chương trình {name}',
            'admFlash.editorAdd': 'Tạo chương trình Flash Sale', 'admFlash.editorEdit': 'Sửa chương trình: {name}',
            'admFlash.f.start': 'Giờ bắt đầu (giờ Việt Nam)',
            'admFlash.f.startDate': 'Ngày bắt đầu', 'admFlash.f.startHour': 'Giờ (2 số, 00–23)', 'admFlash.f.startMinute': 'Phút (2 số, 00–59)',
            'admFlash.f.durationMin': 'Thời lượng mỗi vòng (phút)', 'admFlash.durationHint': 'Từ 15 đến 60 phút',
            'admFlash.startHint': 'Trong vòng 60 phút tới (giờ Việt Nam)',
            'admFlash.startLocked': 'Không đổi được giờ bắt đầu sau khi chương trình đã chạy',
            'admFlash.effectiveNext': 'Thay đổi sẽ áp dụng từ vòng kế tiếp lúc {time}',
            'admFlash.preview': '{name} chạy {from}–{to}, sau đó Flash Sale 60 phút, rồi lặp lại',
            'admFlash.toastSaved': 'Đã lưu', 'admFlash.toastSavedFrom': 'Đã lưu, áp dụng từ {time}',
            'admFlash.err.startTooFar': 'Giờ bắt đầu chỉ được trong vòng 60 phút tới.',
            'admFlash.err.startWholeMinute': 'Giờ bắt đầu phải tròn phút.',
            'admFlash.err.startLocked': 'Chương trình đã chạy nên không đổi được giờ bắt đầu.',
            'admFlash.err.duration': 'Thời lượng phải là số phút nguyên từ 15 đến 60.',
            'admFlash.err.removeIneligible': 'Xoá các dòng sản phẩm không còn đủ điều kiện để lưu.',
            'admFlash.err.activeExists': 'Đang có chương trình "{name}" ({status}). Hãy ngưng chương trình đó trước khi tạo mới.',
            'admFlash.err.activeExistsAny': 'Đang có chương trình chưa ngưng. Hãy ngưng chương trình đó trước khi tạo mới.',
            'admFlash.productSearch': 'Tìm sản phẩm Khuyến Mãi', 'admFlash.productSearchPh': 'Tên hoặc mã sản phẩm',
            'admFlash.productHint': 'Gõ tên hoặc mã sản phẩm để tìm.', 'admFlash.productNone': 'Không có sản phẩm Khuyến Mãi phù hợp.',
            'admFlash.productLoadError': 'Không tải được danh sách sản phẩm Khuyến Mãi.', 'admFlash.added': '(đã thêm)',
            'admFlash.limitReached': 'Đã đủ {max} sản phẩm — xoá bớt dòng để thêm sản phẩm khác.',
            'admFlash.linesEmpty': 'Chưa có sản phẩm nào trong chương trình.', 'admFlash.flashPriceAria': 'Giá flash của {name}',
            'admFlash.removeAria': 'Xoá {name} khỏi chương trình',
            'admFlash.ineligible': 'Sản phẩm không còn trong mục Khuyến Mãi hoặc đã ngừng bán — xoá dòng này để lưu',
            'admFlash.save': 'Lưu', 'admFlash.saving': 'Đang lưu…',
            'admFlash.toastCreated': 'Đã tạo chương trình "{name}"',
            'admFlash.err.name': 'Tên chương trình từ 1 đến 120 ký tự.', 'admFlash.err.time': 'Thời gian không hợp lệ.',
            'admFlash.err.timeRequired': 'Vui lòng chọn ngày giờ.', 'admFlash.err.timeTwoDigits': 'Giờ và phút phải gõ đủ 2 số, ví dụ 01:05.',
            'admFlash.err.startNotFuture': 'Giờ bắt đầu phải sau thời điểm hiện tại.',
            'admFlash.err.items': 'Chương trình Flash Sale phải có từ 1 đến 10 sản phẩm.',
            'admFlash.err.itemsRequired': 'Chọn ít nhất 1 sản phẩm Khuyến Mãi.',
            'admFlash.err.row.price': 'Nhập giá flash là số nguyên dương.', 'admFlash.err.row.priceNotBelow': 'Giá flash phải thấp hơn giá gốc.',
            'admFlash.err.row.invalid': 'Dòng này không hợp lệ.',
            'admFlash.err.row.FLASH_ITEM_INVALID_PRODUCT_ID': 'Sản phẩm không hợp lệ.',
            'admFlash.err.row.FLASH_ITEM_DUPLICATE_PRODUCT': 'Sản phẩm bị trùng trong chương trình.',
            'admFlash.err.row.FLASH_ITEM_INVALID_PRICE': 'Giá flash không hợp lệ.',
            'admFlash.err.row.FLASH_PRODUCT_NOT_FOUND': 'Sản phẩm không còn tồn tại.',
            'admFlash.err.row.FLASH_PRODUCT_INACTIVE': 'Sản phẩm đã ngừng bán.',
            'admFlash.err.row.FLASH_PRODUCT_NOT_ON_SALE': 'Sản phẩm không còn trong mục Khuyến Mãi.',
            'admFlash.err.row.FLASH_PRICE_NOT_BELOW_PRICE': 'Giá flash phải thấp hơn giá gốc.',
            'admFlash.err.busy': 'Hệ thống đang bận, vui lòng thử lại.', 'admFlash.err.gone': 'Chương trình Flash Sale không còn tồn tại.',
            'admFlash.err.stopped': 'Chương trình đã ngưng hoặc đang chờ ngưng.',
            'admFlash.err.invalid': 'Dữ liệu chưa hợp lệ. Vui lòng kiểm tra lại.', 'admFlash.err.save': 'Không lưu được. Vui lòng thử lại.',
            'admFlash.stopTitle': 'Ngưng chương trình?', 'admFlash.stopMsgRound': 'Vòng đang chạy sẽ tiếp tục tới {time} rồi dừng.',
            'admFlash.stopMsgNow': 'Chương trình sẽ dừng ngay.', 'admFlash.stopNote': 'Chương trình "{name}" không thể mở lại sau khi ngưng.',
            'admFlash.stopBtn': 'Ngưng chương trình', 'admFlash.back': 'Quay lại', 'admFlash.processing': 'Đang xử lý…',
            'admFlash.toastStopping': 'Chương trình "{name}" sẽ ngưng lúc {time}', 'admFlash.toastStopped': 'Đã ngưng chương trình "{name}"',
            'admFlash.err.action': 'Không thực hiện được. Vui lòng thử lại.'
        },
        en: {
            'admFlash.title': 'Flash Sale', 'admFlash.searchLabel': 'Search', 'admFlash.search': 'Program name', 'admFlash.searchBtn': 'Search',
            'admFlash.status': 'Status', 'admFlash.statusAll': 'All',
            'admFlash.st.scheduled': 'Scheduled', 'admFlash.st.active': 'Active', 'admFlash.st.stopping': 'Stopping',
            'admFlash.st.stopped': 'Stopped',
            'admFlash.thName': 'Program name', 'admFlash.thStart': 'Starts', 'admFlash.thDuration': 'Duration',
            'admFlash.thItems': 'Products', 'admFlash.thStatus': 'Status', 'admFlash.thCreatedBy': 'Created by',
            'admFlash.thActions': 'Actions', 'admFlash.durationMin': '{n} min',
            'admFlash.view': 'View', 'admFlash.viewAria': 'View program {name}', 'admFlash.retry': 'Retry',
            'admFlash.stop': 'Stop program', 'admFlash.stopAria': 'Stop program {name}',
            'admFlash.empty': 'No flash sale programs yet.', 'admFlash.noMatch': 'No matching flash sale programs.',
            'admFlash.loadError': 'Could not load flash sales.', 'admFlash.deletedAccount': 'Deleted account',
            'admFlash.err.forbidden': 'Your account is not allowed to do this.',
            'admFlash.err.notFound': 'Flash sale program not found.',
            'admFlash.err.generic': 'Could not load data. Please try again.',
            'admFlash.modalView': 'Flash sale program', 'admFlash.modalViewName': 'Flash sale program: {name}',
            'admFlash.itemsTitle': 'Products in this program', 'admFlash.thImage': 'Image', 'admFlash.thProduct': 'Product',
            'admFlash.thPrice': 'Original price', 'admFlash.thSalePrice': 'Sale price', 'admFlash.thFlashPrice': 'Flash price',
            'admFlash.thPct': 'Off', 'admFlash.inactive': 'Not for sale', 'admFlash.notOnSale': 'Off sale',
            'admFlash.f.name': 'Program name', 'admFlash.f.status': 'Status', 'admFlash.f.startsAt': 'Start time (Vietnam time)',
            'admFlash.f.duration': 'Round duration', 'admFlash.f.round': 'Current round',
            'admFlash.roundProgram': '{name} — until {time}', 'admFlash.roundDefault': 'Default Flash Sale — until {time}',
            'admFlash.f.nextRounds': 'Next 3 rounds start at', 'admFlash.f.createdBy': 'Created by',
            'admFlash.f.updatedBy': 'Last edited', 'admFlash.f.stoppedBy': 'Stopped by', 'admFlash.f.stoppedAt': 'Stop takes effect at',
            'admFlash.pendingTitle': 'Pending changes from {time}',
            'admFlash.diff.name': 'Name: {from} → {to}', 'admFlash.diff.duration': 'Duration: {from} → {to} min',
            'admFlash.diff.add': 'Added: {name} ({price})', 'admFlash.diff.remove': 'Removed: {name}',
            'admFlash.diff.price': 'Price change: {name} {from} → {to}', 'admFlash.diff.none': 'No differences',
            'admFlash.warn.FLASH_PRODUCT_INACTIVE': '{name} has been discontinued.',
            'admFlash.warn.FLASH_PRODUCT_NOT_ON_SALE': '{name} is no longer on sale.',
            'admFlash.historyTitle': 'Version history', 'admFlash.version': 'Version {n}', 'admFlash.versionFrom': 'From {from}',
            'admFlash.versionCreatedBy': 'Created: {name}', 'admFlash.versionUpdatedBy': 'Edited: {name}', 'admFlash.voided': 'Cancelled by stop',
            'admFlash.add': 'Create program', 'admFlash.edit': 'Edit', 'admFlash.editAria': 'Edit program {name}',
            'admFlash.editorAdd': 'Create flash sale program', 'admFlash.editorEdit': 'Edit flash sale program: {name}',
            'admFlash.f.start': 'Start time (Vietnam time)',
            'admFlash.f.startDate': 'Start date', 'admFlash.f.startHour': 'Hour (2 digits, 00–23)', 'admFlash.f.startMinute': 'Minute (2 digits, 00–59)',
            'admFlash.f.durationMin': 'Round duration (minutes)', 'admFlash.durationHint': 'From 15 to 60 minutes',
            'admFlash.startHint': 'Within the next 60 minutes (Vietnam time)',
            'admFlash.startLocked': 'The start time cannot be changed after the program has run',
            'admFlash.effectiveNext': 'Changes will apply from the next round at {time}',
            'admFlash.preview': '{name} runs {from}–{to}, then the default Flash Sale for 60 minutes, and repeats',
            'admFlash.toastSaved': 'Saved', 'admFlash.toastSavedFrom': 'Saved, applies from {time}',
            'admFlash.err.startTooFar': 'Start time must be within the next 60 minutes.',
            'admFlash.err.startWholeMinute': 'Start time must be on a whole minute.',
            'admFlash.err.startLocked': 'The program has already run, so its start time cannot be changed.',
            'admFlash.err.duration': 'Duration must be a whole number of minutes from 15 to 60.',
            'admFlash.err.removeIneligible': 'Remove the products that are no longer eligible to save.',
            'admFlash.err.activeExists': 'Program "{name}" is still open ({status}). Stop that program before creating a new one.',
            'admFlash.err.activeExistsAny': 'Another program is still open. Stop that program before creating a new one.',
            'admFlash.productSearch': 'Find sale products', 'admFlash.productSearchPh': 'Product name or ID',
            'admFlash.productHint': 'Type a product name or ID to search.', 'admFlash.productNone': 'No matching sale products.',
            'admFlash.productLoadError': 'Could not load sale products.', 'admFlash.added': '(added)',
            'admFlash.limitReached': '{max} products already added — remove a line to add another product.',
            'admFlash.linesEmpty': 'No products in this program yet.', 'admFlash.flashPriceAria': 'Flash price of {name}',
            'admFlash.removeAria': 'Remove {name} from the program',
            'admFlash.ineligible': 'This product is no longer on sale or has been discontinued — remove this line to save',
            'admFlash.save': 'Save', 'admFlash.saving': 'Saving…',
            'admFlash.toastCreated': 'Flash sale program "{name}" created',
            'admFlash.err.name': 'Program name must be 1 to 120 characters.', 'admFlash.err.time': 'Invalid date and time.',
            'admFlash.err.timeRequired': 'Please choose a date and time.', 'admFlash.err.timeTwoDigits': 'Type the hour and minute with 2 digits each, e.g. 01:05.',
            'admFlash.err.startNotFuture': 'Start time must be in the future.',
            'admFlash.err.items': 'A flash sale program must have 1 to 10 products.',
            'admFlash.err.itemsRequired': 'Choose at least one sale product.',
            'admFlash.err.row.price': 'Enter a whole positive flash price.', 'admFlash.err.row.priceNotBelow': 'Flash price must be below the original price.',
            'admFlash.err.row.invalid': 'This line is invalid.',
            'admFlash.err.row.FLASH_ITEM_INVALID_PRODUCT_ID': 'Invalid product.',
            'admFlash.err.row.FLASH_ITEM_DUPLICATE_PRODUCT': 'This product appears more than once.',
            'admFlash.err.row.FLASH_ITEM_INVALID_PRICE': 'Invalid flash price.',
            'admFlash.err.row.FLASH_PRODUCT_NOT_FOUND': 'This product no longer exists.',
            'admFlash.err.row.FLASH_PRODUCT_INACTIVE': 'This product has been discontinued.',
            'admFlash.err.row.FLASH_PRODUCT_NOT_ON_SALE': 'This product is no longer on sale.',
            'admFlash.err.row.FLASH_PRICE_NOT_BELOW_PRICE': 'Flash price must be below the original price.',
            'admFlash.err.busy': 'The system is busy, please try again.', 'admFlash.err.gone': 'This flash sale program no longer exists.',
            'admFlash.err.stopped': 'This program has been stopped or is already stopping.',
            'admFlash.err.invalid': 'Some data is invalid. Please check again.', 'admFlash.err.save': 'Could not save. Please try again.',
            'admFlash.stopTitle': 'Stop this program?', 'admFlash.stopMsgRound': 'The current round will continue until {time}, then stop.',
            'admFlash.stopMsgNow': 'The program will stop immediately.', 'admFlash.stopNote': 'Program "{name}" cannot be reopened once stopped.',
            'admFlash.stopBtn': 'Stop program', 'admFlash.back': 'Go back', 'admFlash.processing': 'Processing…',
            'admFlash.toastStopping': 'Program "{name}" will stop at {time}', 'admFlash.toastStopped': 'Program "{name}" stopped',
            'admFlash.err.action': 'Could not complete the action. Please try again.'
        }
    });

    reg({
        vi: {
            'admVch.title': 'Mã giảm giá',
            'admVch.searchLabel': 'Tìm kiếm',
            'admVch.search': 'Mã hoặc mô tả',
            'admVch.searchBtn': 'Tìm',
            'admVch.status': 'Trạng thái',
            'admVch.statusAll': 'Tất cả',
            'admVch.statusActive': 'Đang áp dụng',
            'admVch.statusInactive': 'Đã ngưng',
            'admVch.add': 'Tạo mã giảm giá',
            'admVch.thCode': 'Mã',
            'admVch.thLabel': 'Mô tả',
            'admVch.thDiscount': 'Giảm',
            'admVch.thConditions': 'Điều kiện',
            'admVch.thUsage': 'Lượt dùng',
            'admVch.thStatus': 'Trạng thái',
            'admVch.thActions': 'Thao tác',
            'admVch.maxDiscount': 'Tối đa {amount}',
            'admVch.aud.all': 'Mọi khách',
            'admVch.aud.new': 'Khách mới',
            'admVch.aud.returning': 'Khách đã mua',
            'admVch.aud.walkin': 'Khách vãng lai',
            'admVch.aud.occasional': 'Khách đến không thường xuyên',
            'admVch.aud.loyal': 'Khách hàng thân thiết',
            'admVch.itemsRange': 'Từ {min} đến {max} sản phẩm',
            'admVch.itemsMin': 'Từ {min} sản phẩm',
            'admVch.itemsMax': 'Tối đa {max} sản phẩm',
            'admVch.minSubtotal': 'Đơn từ {amount}',
            'admVch.usageUnlimited': '{used} / Không giới hạn',
            'admVch.perCustomer': 'Mỗi khách {n} lần',
            'admVch.edit': 'Sửa',
            'admVch.editAria': 'Sửa mã {code}',
            'admVch.stop': 'Ngưng',
            'admVch.stopAria': 'Ngưng mã {code}',
            'admVch.resume': 'Mở lại',
            'admVch.resumeAria': 'Mở lại mã {code}',
            'admVch.delete': 'Xoá',
            'admVch.deleteAria': 'Xoá mã {code}',
            'admVch.confirmStopTitle': 'Ngưng mã giảm giá?',
            'admVch.confirmStop': 'Ngưng mã {code}? Khách đang giữ mã ở trang thanh toán vẫn dùng được tối đa 10 phút.',
            'admVch.confirmResumeTitle': 'Mở lại mã giảm giá?',
            'admVch.confirmResume': 'Mở lại mã {code}?',
            'admVch.confirmDeleteTitle': 'Xoá mã giảm giá?',
            'admVch.confirmDelete': 'Xoá vĩnh viễn mã {code}? Không thể hoàn tác.',
            'admVch.confirmDeleteUsed': 'Mã {code} đã dùng trong {n} đơn. Các đơn đó vẫn giữ mã và số tiền đã giảm. Khách đang áp mã ở checkout sẽ mất mã ngay. Xoá vĩnh viễn? Không thể hoàn tác.',
            'admVch.working': 'Đang xử lý…',
            'admVch.toastStopped': 'Đã ngưng mã {code}',
            'admVch.toastResumed': 'Đã mở lại mã {code}',
            'admVch.toastDeleted': 'Đã xoá mã {code}',
            'admVch.empty': 'Chưa có mã giảm giá nào',
            'admVch.noMatch': 'Không tìm thấy mã phù hợp',
            'admVch.loadError': 'Không tải được danh sách mã giảm giá.',
            'admVch.retry': 'Thử lại',
            'admVch.modalAdd': 'Tạo mã giảm giá',
            'admVch.modalEdit': 'Sửa mã {code}',
            'admVch.f.code': 'Mã giảm giá',
            'admVch.f.label': 'Mô tả',
            'admVch.f.percent_off': '% giảm',
            'admVch.f.max_discount': 'Giảm tối đa (VNĐ)',
            'admVch.f.audience': 'Đối tượng',
            'admVch.f.items': 'Số sản phẩm',
            'admVch.f.itemsFrom': 'Từ',
            'admVch.f.itemsTo': 'đến',
            'admVch.f.usage_limit': 'Tổng lượt dùng',
            'admVch.f.per_customer_limit': 'Lượt dùng mỗi khách',
            'admVch.save': 'Lưu',
            'admVch.saving': 'Đang lưu…',
            'admVch.noChanges': 'Chưa có thay đổi nào',
            'admVch.toastCreated': 'Đã tạo mã {code}',
            'admVch.toastUpdated': 'Đã cập nhật mã {code}',
            'admVch.v.code': 'Mã gồm 3–30 ký tự chữ in hoa (A-Z) hoặc số',
            'admVch.v.label': 'Mô tả cần từ 1 đến {max} ký tự',
            'admVch.v.required': 'Không được để trống',
            'admVch.v.int': 'Nhập số nguyên từ {min} đến {max}',
            'admVch.v.audience': 'Chọn đối tượng áp dụng',
            'admVch.v.itemsOrder': 'Số sản phẩm "đến" phải lớn hơn hoặc bằng "từ"',
            'admVch.err.forbidden': 'Tài khoản không có quyền thực hiện thao tác này.',
            'admVch.err.notFound': 'Không tìm thấy mã giảm giá',
            'admVch.err.codeExists': 'Mã giảm giá đã tồn tại',
            'admVch.err.codeUsed': 'Mã này đã từng dùng trong đơn hàng, hãy đặt tên khác',
            'admVch.err.codeImmutable': 'Không thể đổi mã giảm giá',
            'admVch.err.invalid': 'Dữ liệu không hợp lệ',
            'admVch.err.generic': 'Không xử lý được mã giảm giá. Vui lòng thử lại.',
            'admVch.err.status': 'Không đổi được trạng thái. Vui lòng thử lại.',
            'admVch.err.delete': 'Không xoá được mã. Vui lòng thử lại.'
        },
        en: {
            'admVch.title': 'Vouchers',
            'admVch.searchLabel': 'Search',
            'admVch.search': 'Code or description',
            'admVch.searchBtn': 'Search',
            'admVch.status': 'Status',
            'admVch.statusAll': 'All',
            'admVch.statusActive': 'Active',
            'admVch.statusInactive': 'Inactive',
            'admVch.add': 'Create voucher',
            'admVch.thCode': 'Code',
            'admVch.thLabel': 'Description',
            'admVch.thDiscount': 'Discount',
            'admVch.thConditions': 'Conditions',
            'admVch.thUsage': 'Usage',
            'admVch.thStatus': 'Status',
            'admVch.thActions': 'Actions',
            'admVch.maxDiscount': 'Up to {amount}',
            'admVch.aud.all': 'All customers',
            'admVch.aud.new': 'New customers',
            'admVch.aud.returning': 'Returning customers',
            'admVch.aud.walkin': 'Walk-in customers',
            'admVch.aud.occasional': 'Occasional customers',
            'admVch.aud.loyal': 'Loyal customers',
            'admVch.itemsRange': '{min} to {max} items',
            'admVch.itemsMin': 'At least {min} items',
            'admVch.itemsMax': 'Up to {max} items',
            'admVch.minSubtotal': 'Orders from {amount}',
            'admVch.usageUnlimited': '{used} / Unlimited',
            'admVch.perCustomer': '{n} per customer',
            'admVch.edit': 'Edit',
            'admVch.editAria': 'Edit voucher {code}',
            'admVch.stop': 'Deactivate',
            'admVch.stopAria': 'Deactivate voucher {code}',
            'admVch.resume': 'Reactivate',
            'admVch.resumeAria': 'Reactivate voucher {code}',
            'admVch.delete': 'Delete',
            'admVch.deleteAria': 'Delete voucher {code}',
            'admVch.confirmStopTitle': 'Deactivate voucher?',
            'admVch.confirmStop': 'Deactivate voucher {code}? Customers already holding it at checkout can still use it for up to 10 minutes.',
            'admVch.confirmResumeTitle': 'Reactivate voucher?',
            'admVch.confirmResume': 'Reactivate voucher {code}?',
            'admVch.confirmDeleteTitle': 'Delete voucher?',
            'admVch.confirmDelete': 'Permanently delete voucher {code}? This cannot be undone.',
            'admVch.confirmDeleteUsed': 'Voucher {code} has been used in {n} order(s). Those orders keep the code and the discounted amount. Customers applying it at checkout will lose it immediately. Delete permanently? This cannot be undone.',
            'admVch.working': 'Working…',
            'admVch.toastStopped': 'Voucher {code} deactivated',
            'admVch.toastResumed': 'Voucher {code} reactivated',
            'admVch.toastDeleted': 'Voucher {code} deleted',
            'admVch.empty': 'No vouchers yet',
            'admVch.noMatch': 'No matching vouchers',
            'admVch.loadError': 'Could not load vouchers.',
            'admVch.retry': 'Retry',
            'admVch.modalAdd': 'Create voucher',
            'admVch.modalEdit': 'Edit voucher {code}',
            'admVch.f.code': 'Voucher code',
            'admVch.f.label': 'Description',
            'admVch.f.percent_off': 'Discount %',
            'admVch.f.max_discount': 'Max discount (VND)',
            'admVch.f.audience': 'Audience',
            'admVch.f.items': 'Number of items',
            'admVch.f.itemsFrom': 'From',
            'admVch.f.itemsTo': 'to',
            'admVch.f.usage_limit': 'Total uses',
            'admVch.f.per_customer_limit': 'Uses per customer',
            'admVch.save': 'Save',
            'admVch.saving': 'Saving…',
            'admVch.noChanges': 'No changes yet',
            'admVch.toastCreated': 'Voucher {code} created',
            'admVch.toastUpdated': 'Voucher {code} updated',
            'admVch.v.code': 'Code must be 3–30 uppercase letters (A-Z) or digits',
            'admVch.v.label': 'Description must be 1 to {max} characters',
            'admVch.v.required': 'This field is required',
            'admVch.v.int': 'Enter a whole number from {min} to {max}',
            'admVch.v.audience': 'Choose an audience',
            'admVch.v.itemsOrder': 'The "to" item count must be greater than or equal to "from"',
            'admVch.err.forbidden': 'Your account is not allowed to do this.',
            'admVch.err.notFound': 'Voucher not found',
            'admVch.err.codeExists': 'This voucher code already exists',
            'admVch.err.codeUsed': 'This code was already used in an order, please choose another name',
            'admVch.err.codeImmutable': 'Voucher code cannot be changed',
            'admVch.err.invalid': 'Invalid input',
            'admVch.err.generic': 'Could not process the voucher. Please try again.',
            'admVch.err.status': 'Could not change the status. Please try again.',
            'admVch.err.delete': 'Could not delete the voucher. Please try again.'
        }
    });

    reg({
        vi: {
            'faq.group.returns': 'Đổi trả',
            'faq.group.shipping': 'Giao hàng',
            'faq.group.orders': 'Đơn hàng và thanh toán',
            'faq.group.shopping': 'Mua sắm và ưu đãi',
            'faq.group.account': 'Tài khoản',
            'admFaq.title': 'Câu hỏi thường gặp',
            'admFaq.group': 'Nhóm',
            'admFaq.groupAll': 'Tất cả',
            'admFaq.groupPick': 'Chọn nhóm',
            'admFaq.searchLabel': 'Tìm kiếm',
            'admFaq.search': 'Tìm câu hỏi',
            'admFaq.searchBtn': 'Tìm',
            'admFaq.add': 'Thêm câu hỏi',
            'admFaq.thGroup': 'Nhóm',
            'admFaq.thOrder': 'Thứ tự',
            'admFaq.thQuestion': 'Câu hỏi',
            'admFaq.thAnswer': 'Câu trả lời',
            'admFaq.thActions': 'Thao tác',
            'admFaq.edit': 'Sửa',
            'admFaq.editAria': 'Sửa câu hỏi: {question}',
            'admFaq.delete': 'Xoá',
            'admFaq.deleteAria': 'Xoá câu hỏi: {question}',
            'admFaq.empty': 'Chưa có câu hỏi nào',
            'admFaq.noMatch': 'Không tìm thấy câu hỏi phù hợp',
            'admFaq.loadError': 'Không tải được danh sách câu hỏi.',
            'admFaq.retry': 'Thử lại',
            'admFaq.modalAdd': 'Thêm câu hỏi',
            'admFaq.modalEdit': 'Sửa câu hỏi',
            'admFaq.f.group_code': 'Nhóm',
            'admFaq.f.display_order': 'Thứ tự',
            'admFaq.f.question_vi': 'Câu hỏi (Tiếng Việt)',
            'admFaq.f.answer_vi': 'Câu trả lời (Tiếng Việt)',
            'admFaq.f.question_en': 'Câu hỏi (Tiếng Anh)',
            'admFaq.f.answer_en': 'Câu trả lời (Tiếng Anh)',
            'admFaq.orderHint': 'Số nhỏ hiển thị trước',
            'admFaq.enHint': 'Để trống thì khách xem tiếng Anh sẽ thấy bản tiếng Việt',
            'admFaq.save': 'Lưu',
            'admFaq.saving': 'Đang lưu…',
            'admFaq.noChanges': 'Chưa có thay đổi nào',
            'admFaq.toastCreated': 'Đã thêm câu hỏi',
            'admFaq.toastUpdated': 'Đã cập nhật câu hỏi',
            'admFaq.toastDeleted': 'Đã xoá câu hỏi',
            'admFaq.confirmTitle': 'Xoá câu hỏi?',
            'admFaq.confirmDelete': 'Xoá câu hỏi "{question}"? Thao tác này không hoàn tác được.',
            'admFaq.deleting': 'Đang xoá…',
            'admFaq.v.required': 'Không được để trống',
            'admFaq.v.group': 'Chọn nhóm trong danh sách',
            'admFaq.v.order': 'Nhập số nguyên từ 0 đến {max}',
            'admFaq.v.max': 'Tối đa {max} ký tự',
            'admFaq.err.notFound': 'Câu hỏi này không còn tồn tại',
            'admFaq.err.invalid': 'Dữ liệu không hợp lệ',
            'admFaq.err.forbidden': 'Tài khoản không có quyền thực hiện thao tác này.',
            'admFaq.err.load': 'Không tải được câu hỏi. Vui lòng thử lại.',
            'admFaq.err.save': 'Không lưu được câu hỏi. Vui lòng thử lại.',
            'admFaq.err.delete': 'Không xoá được câu hỏi. Vui lòng thử lại.'
        },
        en: {
            'faq.group.returns': 'Returns',
            'faq.group.shipping': 'Delivery',
            'faq.group.orders': 'Orders and payment',
            'faq.group.shopping': 'Shopping and offers',
            'faq.group.account': 'Account',
            'admFaq.title': 'FAQ',
            'admFaq.group': 'Group',
            'admFaq.groupAll': 'All',
            'admFaq.groupPick': 'Select a group',
            'admFaq.searchLabel': 'Search',
            'admFaq.search': 'Search questions',
            'admFaq.searchBtn': 'Search',
            'admFaq.add': 'Add question',
            'admFaq.thGroup': 'Group',
            'admFaq.thOrder': 'Order',
            'admFaq.thQuestion': 'Question',
            'admFaq.thAnswer': 'Answer',
            'admFaq.thActions': 'Actions',
            'admFaq.edit': 'Edit',
            'admFaq.editAria': 'Edit question: {question}',
            'admFaq.delete': 'Delete',
            'admFaq.deleteAria': 'Delete question: {question}',
            'admFaq.empty': 'No questions yet',
            'admFaq.noMatch': 'No matching questions',
            'admFaq.loadError': 'Could not load questions.',
            'admFaq.retry': 'Retry',
            'admFaq.modalAdd': 'Add question',
            'admFaq.modalEdit': 'Edit question',
            'admFaq.f.group_code': 'Group',
            'admFaq.f.display_order': 'Order',
            'admFaq.f.question_vi': 'Question (Vietnamese)',
            'admFaq.f.answer_vi': 'Answer (Vietnamese)',
            'admFaq.f.question_en': 'Question (English)',
            'admFaq.f.answer_en': 'Answer (English)',
            'admFaq.orderHint': 'Smaller numbers appear first',
            'admFaq.enHint': 'If left blank, English visitors will see the Vietnamese version',
            'admFaq.save': 'Save',
            'admFaq.saving': 'Saving…',
            'admFaq.noChanges': 'No changes yet',
            'admFaq.toastCreated': 'Question added',
            'admFaq.toastUpdated': 'Question updated',
            'admFaq.toastDeleted': 'Question deleted',
            'admFaq.confirmTitle': 'Delete question?',
            'admFaq.confirmDelete': 'Delete the question "{question}"? This cannot be undone.',
            'admFaq.deleting': 'Deleting…',
            'admFaq.v.required': 'This field is required',
            'admFaq.v.group': 'Select a group from the list',
            'admFaq.v.order': 'Enter a whole number from 0 to {max}',
            'admFaq.v.max': 'Maximum {max} characters',
            'admFaq.err.notFound': 'This question no longer exists',
            'admFaq.err.invalid': 'Invalid input',
            'admFaq.err.forbidden': 'Your account is not allowed to do this.',
            'admFaq.err.load': 'Could not load the question. Please try again.',
            'admFaq.err.save': 'Could not save the question. Please try again.',
            'admFaq.err.delete': 'Could not delete the question. Please try again.'
        }
    });

    reg({
    "vi": {
        "notif.bell": "Thông báo",
        "notif.title": "Thông báo",
        "notif.panelAria": "Danh sách thông báo",
        "notif.unreadCount": "{n} thông báo chưa đọc",
        "notif.supportBadgeAria": "{n} tin nhắn chưa đọc",
        "notif.readAll": "Đánh dấu tất cả đã đọc",
        "notif.loading": "Đang tải…",
        "notif.empty": "Bạn chưa có thông báo nào.",
        "notif.error": "Không tải được thông báo.",
        "notif.retry": "Thử lại",
        "notif.more": "Tải thêm",
        "notif.supportUnread": "Tin nhắn CSKH chưa đọc ({n})",
        "notif.unreadItem": "Chưa đọc",
        "notif.justNow": "vừa xong",
        "notif.minAgo": "{n} phút trước",
        "notif.hourAgo": "{n} giờ trước",
        "notif.dayAgo": "{n} ngày trước",
        "notif.order.confirmed": "Đơn hàng #{code} đã được xác nhận",
        "notif.order.processing": "Đơn hàng #{code} đang được xử lý",
        "notif.order.shipping": "Đơn hàng #{code} đang được giao",
        "notif.order.shipped": "Đơn hàng #{code} đang được giao",
        "notif.order.completed": "Đơn hàng #{code} đã hoàn tất",
        "notif.order.cancelled": "Đơn hàng #{code} đã bị huỷ",
        "notif.order.paid": "Đơn hàng #{code} đã được thanh toán",
        "notif.order.generic": "Đơn hàng #{code} vừa được cập nhật",
        "notif.ship.picked_up": "Đơn hàng #{code} đã được lấy hàng",
        "notif.ship.in_transit": "Đơn hàng #{code} đang trên đường vận chuyển",
        "notif.ship.out_for_delivery": "Đơn hàng #{code} đang được giao đến bạn",
        "notif.ship.delivered": "Đơn hàng #{code} đã được giao thành công",
        "notif.ship.cancelled": "Việc giao đơn hàng #{code} đã bị huỷ",
        "notif.voucher.percent": "Mã giảm giá mới {code}: giảm {percent}%",
        "notif.voucher.percentMax": "Mã giảm giá mới {code}: giảm {percent}%, tối đa {amount}",
        "notif.voucher.generic": "Cửa hàng vừa có mã giảm giá mới",
        "notif.stock.back": "{item} đã có hàng trở lại",
        "notif.stock.size": "size {size}",
        "notif.stock.color": "màu {color}",
        "notif.stock.generic": "Sản phẩm bạn yêu thích đã có hàng trở lại",
        "notif.reply.new": "Đánh giá của bạn về {item} có phản hồi từ nhân viên",
        "notif.reply.generic": "Đánh giá của bạn có phản hồi từ nhân viên"
    },
    "en": {
        "notif.bell": "Notifications",
        "notif.title": "Notifications",
        "notif.panelAria": "Notification list",
        "notif.unreadCount": "{n} unread notifications",
        "notif.supportBadgeAria": "{n} unread messages",
        "notif.readAll": "Mark all as read",
        "notif.loading": "Loading…",
        "notif.empty": "You have no notifications yet.",
        "notif.error": "Could not load notifications.",
        "notif.retry": "Try again",
        "notif.more": "Load more",
        "notif.supportUnread": "Unread support messages ({n})",
        "notif.unreadItem": "Unread",
        "notif.justNow": "just now",
        "notif.minAgo": "{n} min ago",
        "notif.hourAgo": "{n} h ago",
        "notif.dayAgo": "{n} d ago",
        "notif.order.confirmed": "Order #{code} has been confirmed",
        "notif.order.processing": "Order #{code} is being processed",
        "notif.order.shipping": "Order #{code} is on its way",
        "notif.order.shipped": "Order #{code} is on its way",
        "notif.order.completed": "Order #{code} has been completed",
        "notif.order.cancelled": "Order #{code} has been cancelled",
        "notif.order.paid": "Order #{code} has been paid",
        "notif.order.generic": "Order #{code} was just updated",
        "notif.ship.picked_up": "Order #{code} has been picked up",
        "notif.ship.in_transit": "Order #{code} is in transit",
        "notif.ship.out_for_delivery": "Order #{code} is out for delivery",
        "notif.ship.delivered": "Order #{code} has been delivered",
        "notif.ship.cancelled": "Delivery of order #{code} has been cancelled",
        "notif.voucher.percent": "New discount code {code}: {percent}% off",
        "notif.voucher.percentMax": "New discount code {code}: {percent}% off, up to {amount}",
        "notif.voucher.generic": "A new discount code is available",
        "notif.stock.back": "{item} is back in stock",
        "notif.stock.size": "size {size}",
        "notif.stock.color": "color {color}",
        "notif.stock.generic": "A product in your favorites is back in stock",
        "notif.reply.new": "Your review of {item} has a reply from our staff",
        "notif.reply.generic": "Your review has a reply from our staff"
    }
});

reg({
    "vi": {
        "admNotif.title": "Thông báo",
        "admNotif.panelAria": "Danh sách thông báo quản trị",
        "admNotif.unreadCount": "{n} thông báo chưa đọc",
        "admNotif.readAll": "Đánh dấu tất cả đã đọc",
        "admNotif.loading": "Đang tải…",
        "admNotif.empty": "Chưa có thông báo nào.",
        "admNotif.error": "Không tải được thông báo.",
        "admNotif.retry": "Thử lại",
        "admNotif.more": "Tải thêm",
        "admNotif.supportUnread": "Tin nhắn CSKH chưa đọc ({n})",
        "admNotif.unreadItem": "Chưa đọc",
        "admNotif.justNow": "vừa xong",
        "admNotif.minAgo": "{n} phút trước",
        "admNotif.hourAgo": "{n} giờ trước",
        "admNotif.dayAgo": "{n} ngày trước",
        "admNotif.review": "Đánh giá mới {rating} sao cho {name}",
        "admNotif.reviewNoProduct": "Đánh giá mới {rating} sao cho một sản phẩm",
        "admNotif.reviewGeneric": "Có một đánh giá mới"
    },
    "en": {
        "admNotif.title": "Notifications",
        "admNotif.panelAria": "Admin notification list",
        "admNotif.unreadCount": "{n} unread notifications",
        "admNotif.readAll": "Mark all as read",
        "admNotif.loading": "Loading…",
        "admNotif.empty": "No notifications yet.",
        "admNotif.error": "Could not load notifications.",
        "admNotif.retry": "Try again",
        "admNotif.more": "Load more",
        "admNotif.supportUnread": "Unread support messages ({n})",
        "admNotif.unreadItem": "Unread",
        "admNotif.justNow": "just now",
        "admNotif.minAgo": "{n} min ago",
        "admNotif.hourAgo": "{n} h ago",
        "admNotif.dayAgo": "{n} d ago",
        "admNotif.review": "New {rating}-star review for {name}",
        "admNotif.reviewNoProduct": "New {rating}-star review for a product",
        "admNotif.reviewGeneric": "There is a new review"
    }
});

reg({
    "vi": {
        "ordTarget.missing": "Không tìm thấy đơn hàng này",
        "ordTarget.dismiss": "Đóng thông báo"
    },
    "en": {
        "ordTarget.missing": "This order could not be found",
        "ordTarget.dismiss": "Dismiss message"
    }
});

reg({
    "vi": {
        "wish.like": "Yêu thích",
        "wish.liked": "Đã yêu thích",
        "wish.pickBoth": "Chọn size và màu để thả tim",
        "wish.pickSize": "Chọn size để thả tim",
        "wish.pickColor": "Chọn màu để thả tim",
        "wish.notifyBack": "Bạn sẽ nhận thông báo khi có hàng lại",
        "wish.cardLike": "Yêu thích {name}",
        "wish.cardUnlike": "Bỏ yêu thích {name}",
        "wish.cardPick": "Chọn size hoặc màu của {name} để thả tim",
        "wish.cardPickLiked": "Đã yêu thích {name}, chọn size hoặc màu để xem",
        "wish.errBusy": "Bạn thao tác quá nhanh, vui lòng thử lại sau ít phút",
        "wish.errGone": "Sản phẩm không tồn tại hoặc đã ngừng bán",
        "wish.errSave": "Không lưu được yêu thích, vui lòng thử lại"
    },
    "en": {
        "wish.like": "Add to favorites",
        "wish.liked": "In favorites",
        "wish.pickBoth": "Choose a size and color to add to favorites",
        "wish.pickSize": "Choose a size to add to favorites",
        "wish.pickColor": "Choose a color to add to favorites",
        "wish.notifyBack": "You will be notified when it is back in stock",
        "wish.cardLike": "Add {name} to favorites",
        "wish.cardUnlike": "Remove {name} from favorites",
        "wish.cardPick": "Choose a size or color of {name} to add it to favorites",
        "wish.cardPickLiked": "{name} is in your favorites, choose a size or color to view it",
        "wish.errBusy": "Too many actions, please try again in a few minutes",
        "wish.errGone": "This product no longer exists or is no longer sold",
        "wish.errSave": "Could not save your favorite, please try again"
    }
});

reg({
    "vi": {
        "fav.heading": "Sản Phẩm Yêu Thích",
        "fav.listAria": "Danh sách sản phẩm yêu thích",
        "fav.loading": "Đang tải danh sách yêu thích…",
        "fav.error": "Không tải được danh sách yêu thích.",
        "fav.retry": "Thử lại",
        "fav.empty": "Bạn chưa có sản phẩm yêu thích nào.",
        "fav.continue": "Tiếp tục mua sắm",
        "fav.guest": "Vui lòng đăng nhập để xem sản phẩm yêu thích.",
        "fav.login": "Đăng nhập",
        "fav.customerOnly": "Trang này chỉ dành cho tài khoản khách hàng.",
        "fav.size": "Size {size}",
        "fav.color": "Màu {color}",
        "fav.inStock": "Còn hàng",
        "fav.soldOut": "Hết hàng",
        "fav.discontinued": "Ngừng bán"
    },
    "en": {
        "fav.heading": "My Favorites",
        "fav.listAria": "Favorite products",
        "fav.loading": "Loading your favorites…",
        "fav.error": "Could not load your favorites.",
        "fav.retry": "Try again",
        "fav.empty": "You have no favorite products yet.",
        "fav.continue": "Continue shopping",
        "fav.guest": "Please log in to see your favorite products.",
        "fav.login": "Log in",
        "fav.customerOnly": "This page is for customer accounts only.",
        "fav.size": "Size {size}",
        "fav.color": "Color {color}",
        "fav.inStock": "In stock",
        "fav.soldOut": "Out of stock",
        "fav.discontinued": "Discontinued"
    }
});

reg({
    "vi": {
        "faq.heading": "Câu hỏi thường gặp",
        "faq.searchPh": "Bạn cần hỗ trợ gì?",
        "faq.searchAria": "Tìm câu hỏi thường gặp",
        "faq.count": "Có {n} câu hỏi phù hợp",
        "faq.loading": "Đang tải câu hỏi…",
        "faq.error": "Không tải được câu hỏi thường gặp.",
        "faq.retry": "Thử lại",
        "faq.empty": "Chưa có câu hỏi nào.",
        "faq.noMatch": "Không tìm thấy câu hỏi phù hợp",
        "faq.viewAll": "Xem tất cả",
        "faq.showLess": "Thu gọn",
        "faq.contactTitle": "Liên hệ",
        "faq.contactText": "Bạn chưa tìm thấy câu trả lời? Hãy nhắn cho chúng tôi.",
        "faq.chat": "Chat với chúng tôi",
        "faq.chatError": "Chưa mở được khung chat, vui lòng thử lại sau."
    },
    "en": {
        "faq.heading": "Frequently asked questions",
        "faq.searchPh": "What can we help you with?",
        "faq.searchAria": "Search frequently asked questions",
        "faq.count": "Matching questions: {n}",
        "faq.loading": "Loading questions…",
        "faq.error": "Could not load the questions.",
        "faq.retry": "Try again",
        "faq.empty": "No questions yet.",
        "faq.noMatch": "No matching questions found",
        "faq.viewAll": "View all",
        "faq.showLess": "Show less",
        "faq.contactTitle": "Contact us",
        "faq.contactText": "Can't find your answer? Send us a message.",
        "faq.chat": "Chat with us",
        "faq.chatError": "The chat could not be opened. Please try again later."
    }
});

reg({
    "vi": {
        "admWish.title": "Yêu thích",
        "admWish.searchLabel": "Tìm kiếm",
        "admWish.search": "Tên sản phẩm...",
        "admWish.searchBtn": "Tìm",
        "admWish.noMatch": "Không tìm thấy sản phẩm phù hợp",
        "admWish.thProduct": "Sản phẩm",
        "admWish.thVariant": "Size/màu",
        "admWish.thLikes": "Số khách thả tim",
        "admWish.thFirst": "Thả tim sớm nhất",
        "admWish.empty": "Chưa có sản phẩm hết hàng nào được khách thả tim",
        "admWish.loadError": "Không tải được danh sách yêu thích.",
        "admWish.retry": "Thử lại"
    },
    "en": {
        "admWish.title": "Favorites",
        "admWish.searchLabel": "Search",
        "admWish.search": "Product name...",
        "admWish.searchBtn": "Search",
        "admWish.noMatch": "No matching products",
        "admWish.thProduct": "Product",
        "admWish.thVariant": "Size/color",
        "admWish.thLikes": "Customers who liked",
        "admWish.thFirst": "First liked",
        "admWish.empty": "No out-of-stock products have been liked by customers yet",
        "admWish.loadError": "Could not load favorites.",
        "admWish.retry": "Retry"
    }
});

    window.__i18n = {
        current: DEFAULT,
        T: T,                       // giữ nguyên cho filter.js / cart.js / orders.html
        UI: UI,
        /* t('co.total') hoặc t('inv.notFound', { id: 12 }) — {name} được thay thế. */
        t: function (key, params) {
            var d = UI[window.__i18n.current] || UI[DEFAULT] || {};
            var v = d[key];
            if (v == null) return key;
            if (!params) return v;
            return v.replace(/\{(\w+)\}/g, function (m, k) {
                return params[k] == null ? m : params[k];
            });
        },
        /* Cho phép file khác bổ sung khoá (không dùng hiện tại, để mở rộng). */
        extend: function (lang, obj) {
            if (!UI[lang]) UI[lang] = {};
            Object.keys(obj).forEach(function (k) { UI[lang][k] = obj[k]; });
        }
    };

    // Áp từ điển UI lên mọi phần tử có data-i18n*. Chạy trên MỌI trang.
    function applyUI(lang) {
        var d = UI[lang] || UI[DEFAULT] || {};
        var pairs = [
            ['data-i18n', function (el, v) { el.textContent = v; }],
            ['data-i18n-html', function (el, v) { el.innerHTML = v; }],
            ['data-i18n-ph', function (el, v) { el.setAttribute('placeholder', v); }],
            ['data-i18n-title', function (el, v) { el.setAttribute('title', v); }],
            ['data-i18n-aria', function (el, v) { el.setAttribute('aria-label', v); }],
            ['data-i18n-alt', function (el, v) { el.setAttribute('alt', v); }],
            ['data-i18n-value', function (el, v) { el.value = v; }]
        ];
        pairs.forEach(function (p) {
            document.querySelectorAll('[' + p[0] + ']').forEach(function (el) {
                var v = d[el.getAttribute(p[0])];
                if (v != null) p[1](el, v);
            });
        });
        // <option data-i18n> nằm trong <select> vẫn hoạt động qua textContent ở trên.
        var dt = document.body && document.body.getAttribute('data-i18n-doctitle');
        if (dt && d[dt] != null) document.title = d[dt];
        document.documentElement.setAttribute('lang', lang);
    }

    // Khoá trang (tên file bỏ đuôi) do js/routes.js cung cấp — xem file đó để biết vì sao.
    // Trước đây hàm currentPage() tự cắt location.pathname và trả 'index.html', khiến mọi
    // bảng tra cứu bên dưới phải dùng tên file làm khoá; đổi route là hỏng ngầm.
    var EXCLUDED = ['index'];

    function currentPage() { return window.BreezeRoutes.currentPageKey(); }

    function applyLang(lang) {
        window.__i18n.current = lang;
        updateSwitcherUI(lang);

        // Từ điển data-i18n: áp cho MỌI trang (kể cả trang trong EXCLUDED).
        applyUI(lang);

        var t = T[lang];

        // Nav (áp dụng cho MỌI trang)
        document.querySelectorAll('.menu li a').forEach(function (a) {
            // So bằng KHOÁ TRANG chứ không phải tên file, để nhãn vẫn dịch đúng khi
            // link đổi sang dạng không đuôi (/cart thay cho /cart.html).
            var raw = a.getAttribute('href');
            var href = raw ? window.BreezeRoutes.keyOf(raw) : '';
            if (href === 'index') a.textContent = t.nav.home;
            else if (a.classList.contains('mega-trigger')) a.innerHTML = t.nav.cat + ' <span class="mega-arrow">&#9660;</span>';
            else if (href === 'login') a.textContent = t.nav.staff;
        });

        // Header trang chính sách: nhãn "Danh Mục"
        var phLabel = document.querySelector('.ph-menu-label');
        if (phLabel) phLabel.textContent = t.nav.cat;

        // Nút mở menu ở trang chủ: <button class="drawer-trigger"> gồm icon + text "Danh Mục"
        document.querySelectorAll('.drawer-trigger').forEach(function (btn) {
            for (var i = 0; i < btn.childNodes.length; i++) {
                var n = btn.childNodes[i];
                if (n.nodeType === 3 && n.textContent.trim()) { n.textContent = ' ' + t.nav.cat; break; }
            }
        });

        // Drawer menu (mọi trang có drawer)
        translateDrawer(t);

        // Nội dung trang chính sách (song ngữ VI/EN)
        translatePolicy(lang, t);

        // Mega headings (áp dụng cho MỌI trang)
        document.querySelectorAll('.mega-heading').forEach(function (el) {
            var txt = el.textContent.trim();
            if (txt === 'Men' || txt === 'Nam') el.textContent = t.mega.men;
            else if (txt === 'Women' || txt === 'Nữ') el.textContent = t.mega.women;
            else if (txt === 'Accessories' || txt === 'Phụ Kiện') el.textContent = t.mega.gold;
            else if (txt === 'Handbags' || txt === 'Túi Xách') el.textContent = t.mega.handbags;
        });

        // Mega links (áp dụng cho MỌI trang)
        document.querySelectorAll('.mega-col ul li a').forEach(function (a) {
            // So bằng KHOÁ TRANG chứ không phải tên file, để nhãn vẫn dịch đúng khi
            // link đổi sang dạng không đuôi (/cart thay cho /cart.html).
            var raw = a.getAttribute('href');
            var href = raw ? window.BreezeRoutes.keyOf(raw) : '';
            if (href === 'sanpham-ao') a.textContent = t.megaItems.shirt;
            else if (href === 'sanpham-quan') a.textContent = t.megaItems.pants;
            else if (href === 'sanpham-giay') a.textContent = t.megaItems.shoes;
            else if (href === 'gold-jewellery') a.textContent = t.megaItems.accessory;
            else if (href === 'handbags') a.textContent = t.mega.handbags;
            else if (href === 'sale') a.textContent = t.mega.sale;
        });

        // Footer (áp dụng cho MỌI trang, kể cả index)
        // Footer mới (index) dùng data-fk; footer cũ (trang khác) dịch theo href
        document.querySelectorAll('.footer-content a').forEach(function (a) {
            var fk = a.getAttribute('data-fk');
            if (fk) { if (t.footer[fk]) a.textContent = t.footer[fk]; return; }
            // So bằng KHOÁ TRANG chứ không phải tên file, để nhãn vẫn dịch đúng khi
            // link đổi sang dạng không đuôi (/cart thay cho /cart.html).
            var raw = a.getAttribute('href');
            var href = raw ? window.BreezeRoutes.keyOf(raw) : '';
            if (href === 'index') a.textContent = t.footer.home;
            else if (href === 'chinhsachdoitra') a.textContent = t.footer.ret;
            else if (href === 'chinhsachgiaohang') a.textContent = t.footer.ship;
            else if (href === 'chinhsachbaomat') a.textContent = t.footer.priv;
        });
        var fEl;
        fEl = document.getElementById('footer-help-title'); if (fEl) fEl.textContent = t.footer.helpTitle;
        fEl = document.getElementById('footer-company-title'); if (fEl) fEl.textContent = t.footer.companyTitle;
        fEl = document.getElementById('footer-lang-title'); if (fEl) fEl.textContent = t.footer.langTitle;
        fEl = document.getElementById('footer-country-title'); if (fEl) fEl.textContent = t.footer.countryTitle;
        fEl = document.getElementById('footer-country-name'); if (fEl) fEl.textContent = t.footer.countryName;

        // Các trang exclude: chỉ dịch nav/header/mega-menu + data-i18n, bỏ phần
        // sidebar lọc / bảng giỏ hàng (không tồn tại trên các trang này).
        if (EXCLUDED.indexOf(currentPage()) !== -1) {
            document.dispatchEvent(new CustomEvent('langchange', { detail: { lang: lang } }));
            return;
        }

        // Sidebar cũ (.sidebar-*) đã bị xoá khỏi 6 trang danh mục ở TASK 9 vì luôn
        // display:none — bộ lọc thật là #fd-drawer do filter.js tự dựng. Phần dịch
        // cho sidebar cũng bỏ theo. Xem mục D-1 trong CLEANUP.md.

        // Page headline
        var pg = currentPage();
        var h4 = document.querySelector('.headline h4');
        if (h4 && t.page[pg]) h4.textContent = t.page[pg];

        // Filter bar button
        var fdBtn = document.getElementById('fd-open-btn');
        if (fdBtn) {
            var svg = fdBtn.querySelector('svg');
            fdBtn.textContent = '';
            fdBtn.appendChild(document.createTextNode(t.fd.btn + ' '));
            if (svg) fdBtn.appendChild(svg);
        }

        // No product msg
        var noMsg = document.querySelector('.no-product-msg');
        if (noMsg) noMsg.textContent = t.fd.noProduct;

        // Add to cart buttons
        document.querySelectorAll('.btn-add-cart:not(.added)').forEach(function (btn) {
            btn.textContent = t.cart.add;
        });

        // Cart page
        var cp = t.cartPage;
        var el;
        el = document.querySelector('.cart-heading'); if (el) el.textContent = cp.heading;
        el = document.querySelector('.btn-checkout'); if (el) el.textContent = cp.checkout;
        el = document.querySelector('.cart-continue'); if (el) el.textContent = cp.continueLink;
        var totalEl = document.querySelector('.cart-total');
        if (totalEl) {
            var priceSpan = totalEl.querySelector('span');
            totalEl.textContent = cp.total + ' ';
            if (priceSpan) totalEl.appendChild(priceSpan);
        }
        var emptyEl = document.getElementById('cart-empty');
        if (emptyEl) {
            var emptyLink = emptyEl.querySelector('a');
            emptyEl.childNodes.forEach(function(n) { if (n.nodeType === 3) n.textContent = n.textContent.replace(/Giỏ hàng của bạn đang trống\.|Your cart is empty\./g, cp.empty); });
            if (emptyLink) emptyLink.textContent = cp.continueShopping;
        }
        var ths = document.querySelectorAll('.cart-table thead th');
        if (ths.length >= 5) {
            ths[1].textContent = cp.colProduct;
            ths[2].textContent = cp.colPrice;
            ths[3].textContent = cp.colQty;
            ths[4].textContent = cp.colSubtotal;
        }
        document.querySelectorAll('.btn-remove').forEach(function(btn) { btn.title = cp.removeTitle; });
        if (window.BreezeRoutes.is('cart') && typeof window.renderCart === 'function') window.renderCart();

        // Drawer
        refreshDrawer(t);

        document.dispatchEvent(new CustomEvent('langchange', { detail: { lang: lang } }));
    }

    function translateDrawer(t) {
        var d = document.getElementById('drawer-menu');
        if (!d) return;

        var el = d.querySelector('.drawer-title');
        if (el) el.textContent = t.nav.cat;

        var accMap = {
            'Sản phẩm': t.mega.men, 'Products': t.mega.men,
            'Nam': t.mega.men, 'Men': t.mega.men,
            'Phụ Kiện': t.mega.gold, 'Accessories': t.mega.gold,
            'Túi Xách': t.mega.handbags, 'Handbags': t.mega.handbags,
            'Khuyến Mãi': t.mega.sale, 'Sale': t.mega.sale
        };
        d.querySelectorAll('.drawer-acc-btn').forEach(function (btn) {
            var node = btn.firstChild; // text node trước icon
            if (!node) return;
            var key = (node.textContent || '').trim();
            if (accMap[key]) node.textContent = accMap[key] + ' ';
        });

        d.querySelectorAll('.drawer-sub li a').forEach(function (a) {
            // So bằng KHOÁ TRANG chứ không phải tên file, để nhãn vẫn dịch đúng khi
            // link đổi sang dạng không đuôi (/cart thay cho /cart.html).
            var raw = a.getAttribute('href');
            var href = raw ? window.BreezeRoutes.keyOf(raw) : '';
            if (href === 'sanpham-ao') a.textContent = t.megaItems.shirt;
            else if (href === 'sanpham-quan') a.textContent = t.megaItems.pants;
            else if (href === 'sanpham-giay') a.textContent = t.megaItems.shoes;
            else if (href === 'gold-jewellery') a.textContent = t.megaItems.accessory;
            else if (href === 'handbags') a.textContent = t.mega.handbags;
            else if (href === 'sale') a.textContent = t.mega.sale;
        });

        d.querySelectorAll('.drawer-links li a').forEach(function (a) {
            // So bằng KHOÁ TRANG chứ không phải tên file, để nhãn vẫn dịch đúng khi
            // link đổi sang dạng không đuôi (/cart thay cho /cart.html).
            var raw = a.getAttribute('href');
            var href = raw ? window.BreezeRoutes.keyOf(raw) : '';
            if (href === 'login') a.textContent = t.drawer.signin;
            else if (href === 'orders') a.textContent = t.drawer.orders;
        });
    }

    function translatePolicy(lang, t) {
        var body = document.querySelector('.policy-body');
        if (!body) return;
        var titleEl = document.querySelector('.policy-title');

        // Lưu bản tiếng Việt gốc (từ DOM) 1 lần để khôi phục khi chọn VI
        if (!window.__policyVI) {
            window.__policyVI = { title: titleEl ? titleEl.textContent : '', body: body.innerHTML };
        }

        var en = t.policy && t.policy[currentPage()];
        if (lang === 'en' && en) {
            if (titleEl) titleEl.textContent = en.title;
            body.innerHTML = en.body;
        } else {
            if (titleEl) titleEl.textContent = window.__policyVI.title;
            body.innerHTML = window.__policyVI.body;
        }
    }

    function refreshDrawer(t) {
        var drawer = document.getElementById('fd-drawer');
        if (!drawer) return;

        var el;
        el = drawer.querySelector('.fd-title'); if (el) el.textContent = t.fd.title;
        el = drawer.querySelector('.fd-clear-all'); if (el) el.textContent = t.fd.clear;

        drawer.querySelectorAll('.fd-group-heading').forEach(function (h) {
            var txt = h.textContent.trim();
            if (txt === 'Khoảng Giá' || txt === 'Price Range') h.textContent = t.fd.price;
            else if (txt === 'Sắp Xếp' || txt === 'Sort By') h.textContent = t.fd.sort;
        });

        drawer.querySelectorAll('.price-filter-cb').forEach(function (cb) {
            var label = cb.closest('label'); if (!label) return;
            var min = cb.dataset.min;
            var txt = min === '0' ? t.fd.u50 : min === '50000' ? t.fd.r5010 : min === '100001' ? t.fd.r10020 : t.fd.o200;
            if (label.lastChild) label.lastChild.textContent = ' ' + txt;
        });

        var radios = Array.from(drawer.querySelectorAll('input[name="fd-sort"]'));
        var sortTexts = [t.fd.newest, t.fd.asc, t.fd.desc];
        radios.forEach(function (r, i) {
            var label = r.closest('label'); if (!label) return;
            if (label.lastChild) label.lastChild.textContent = ' ' + (sortTexts[i] || '');
        });

        el = document.getElementById('fd-show-btn');
        if (el) {
            var m = el.textContent.match(/\d+/);
            var count = m ? parseInt(m[0], 10) : document.querySelectorAll('ul.products > li').length;
            el.textContent = t.fd.showItems(count);
        }
    }

    // ===== SWITCHER UI =====
    function injectStyles() {
        var css = [
            '#lang-switcher { position: relative; display: inline-flex; align-items: center; z-index: 1100; }',
            '.lang-btn { background: none; border: none; cursor: pointer; padding: 0; line-height: 1; display: flex; align-items: center; }',
            '.lang-btn .fa-globe { font-size: 18px; color: #111; transition: color 0.2s; }',
            '.lang-btn:hover .fa-globe { color: #777; }',
            '.lang-dropdown { display: none; position: absolute; top: calc(100% + 12px); right: 0; background: #fff; border: 1px solid #ddd; box-shadow: 0 8px 24px rgba(0,0,0,0.18); min-width: 155px; border-radius: 4px; padding: 6px 0; z-index: 2000; }',
            '.lang-dropdown.open { display: block; }',
            '.lang-option { display: flex; align-items: center; gap: 10px; width: 100%; background: none; border: none; padding: 10px 16px; font-size: 14px; color: #111; cursor: pointer; text-align: left; font-family: inherit; transition: background .15s; white-space: nowrap; }',
            '.lang-option img { border-radius: 2px; object-fit: cover; flex-shrink: 0; box-shadow: 0 0 2px rgba(0,0,0,0.2); }',
            '.lang-option:hover { background: #f5f5f5; }',
            '.lang-option.active { font-weight: 700; }'
        ].join('\n');
        var s = document.createElement('style');
        s.textContent = css;
        document.head.appendChild(s);
    }

    function buildSwitcher() {
        // Trang có ô chọn ngôn ngữ ở footer (index + các trang chính sách): dùng dropdown footer
        if (document.getElementById('footer-lang')) { buildFooterSwitcher(); return; }
        var host = document.getElementById('lang-switcher-host')
            || document.querySelector('.ph-actions') || document.querySelector('.policy-header') || document.querySelector('header');
        if (!host) return;
        var el = document.createElement('div');
        el.id = 'lang-switcher';
        var base = location.pathname.substring(0, location.pathname.lastIndexOf('/') + 1);
        el.innerHTML = '<button class="lang-btn" id="lang-btn" title="Language"><i class="fa fa-globe" id="lang-flag"></i></button><div class="lang-dropdown" id="lang-dropdown"><button class="lang-option" data-lang="vi"><img src="' + base + 'img/flag-vn.svg" width="24" height="16" alt="VN"> Tiếng Việt</button><button class="lang-option" data-lang="en"><img src="' + base + 'img/flag-us.svg" width="24" height="16" alt="US"> English</button></div>';
        host.appendChild(el);

        document.getElementById('lang-btn').addEventListener('click', function (e) {
            e.stopPropagation();
            document.getElementById('lang-dropdown').classList.toggle('open');
        });
        document.addEventListener('click', function () {
            var dd = document.getElementById('lang-dropdown');
            if (dd) dd.classList.remove('open');
        });
        el.querySelectorAll('.lang-option').forEach(function (btn) {
            btn.addEventListener('click', function (e) {
                e.stopPropagation();
                var lang = this.dataset.lang;
                localStorage.setItem(STORAGE_KEY, lang);
                applyLang(lang);
                document.getElementById('lang-dropdown').classList.remove('open');
            });
        });
    }

    function buildFooterSwitcher() {
        var box = document.getElementById('footer-lang');
        if (!box) return;
        var btn = document.getElementById('footer-lang-btn');
        btn.addEventListener('click', function (e) {
            e.stopPropagation();
            box.classList.toggle('open');
        });
        document.addEventListener('click', function () { box.classList.remove('open'); });
        box.querySelectorAll('.footer-lang-opt').forEach(function (opt) {
            opt.addEventListener('click', function (e) {
                e.stopPropagation();
                var lang = this.dataset.lang;
                localStorage.setItem(STORAGE_KEY, lang);
                applyLang(lang);
                box.classList.remove('open');
            });
        });
    }

    var LANG_NAMES = { vi: 'Tiếng Việt', en: 'English' };

    function updateSwitcherUI(lang) {
        document.querySelectorAll('.lang-option').forEach(function (btn) {
            btn.classList.toggle('active', btn.dataset.lang === lang);
        });
        var cur = document.getElementById('footer-lang-current');
        if (cur) cur.textContent = LANG_NAMES[lang] || lang;
        document.querySelectorAll('.footer-lang-opt').forEach(function (opt) {
            opt.classList.toggle('active', opt.dataset.lang === lang);
        });
    }

    // ===== INIT =====
    document.addEventListener('DOMContentLoaded', function () {
        if (!document.getElementById('footer-lang')) injectStyles();
        buildSwitcher();
        var saved = localStorage.getItem(STORAGE_KEY) || DEFAULT;
        applyLang(saved);
    });

    // Re-apply after filter drawer is built (filter.js fires after i18n.js)
    document.addEventListener('langchange', function () { /* handled above */ });
    window.addEventListener('load', function () {
        var saved = localStorage.getItem(STORAGE_KEY) || DEFAULT;
        if (saved !== 'vi') refreshDrawer(T[saved]);
    });

})();
