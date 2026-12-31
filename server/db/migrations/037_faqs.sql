SET XACT_ABORT ON;
DECLARE @faqs_created BIT = 0;
BEGIN TRY
    BEGIN TRANSACTION;

    IF OBJECT_ID('dbo.faqs', 'U') IS NULL
    BEGIN
        CREATE TABLE dbo.faqs (
            id             INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_faqs PRIMARY KEY,
            group_code     VARCHAR(20)       NOT NULL,
            question_vi    NVARCHAR(300)     NOT NULL,
            question_en    NVARCHAR(300)     NULL,
            answer_vi      NVARCHAR(2000)    NOT NULL,
            answer_en      NVARCHAR(2000)    NULL,
            display_order  INT               NOT NULL,
            created_at     DATETIME2(3)      NOT NULL CONSTRAINT DF_faqs_created_at DEFAULT SYSUTCDATETIME(),
            updated_at     DATETIME2(3)      NOT NULL CONSTRAINT DF_faqs_updated_at DEFAULT SYSUTCDATETIME(),
            CONSTRAINT CK_faqs_group CHECK (group_code IN ('returns', 'shipping', 'orders', 'shopping', 'account')),
            CONSTRAINT CK_faqs_order CHECK (display_order BETWEEN 0 AND 9999),
            CONSTRAINT CK_faqs_question_vi CHECK (
                LEN(REPLACE(REPLACE(REPLACE(question_vi, NCHAR(9), N' '), NCHAR(10), N' '), NCHAR(13), N' ')) > 0),
            CONSTRAINT CK_faqs_answer_vi CHECK (
                LEN(REPLACE(REPLACE(REPLACE(answer_vi, NCHAR(9), N' '), NCHAR(10), N' '), NCHAR(13), N' ')) > 0)
        );
        SET @faqs_created = 1;
    END;
    IF NOT EXISTS (SELECT 1 FROM sys.indexes
                   WHERE name = 'IX_faqs_group_order' AND object_id = OBJECT_ID('dbo.faqs'))
        CREATE INDEX IX_faqs_group_order ON dbo.faqs(group_code, display_order, id);

    IF @faqs_created = 1
        INSERT INTO dbo.faqs (group_code, display_order, question_vi, question_en, answer_vi, answer_en)
        VALUES
            ('returns', 10,
             N'Khi nào tôi được đổi hoặc trả hàng?', N'When can I exchange or return an item?',
             N'Bạn hãy kiểm tra hàng khi nhận. Bạn có thể đổi hoặc trả ngay tại thời điểm giao nhận nếu sản phẩm không đúng loại, mẫu mã đã đặt, không đủ số lượng, không đủ bộ, hoặc bên ngoài bị rách bao bì, bong tróc, bể vỡ.',
             N'Please check your items on delivery. You can exchange or return them at that time if they are not the type or design you ordered, if the quantity or set is incomplete, or if they arrive with torn packaging, peeling or breakage.'),
            ('returns', 20,
             N'Tôi cần báo đổi trả trong bao lâu?', N'How soon do I need to report a problem?',
             N'Nếu sản phẩm thiếu phụ kiện, thiếu quà tặng hoặc bị bể vỡ, vui lòng báo cho chúng tôi trong vòng 72 giờ kể từ khi nhận hàng.',
             N'If accessories or gifts are missing or the item is broken, please let us know within 72 hours of receiving it.'),
            ('returns', 30,
             N'Tôi phải gửi trả sản phẩm trong bao lâu?', N'How long do I have to send an item back?',
             N'Bạn cần gửi trả sản phẩm trong vòng 7 ngày kể từ khi nhận hàng.',
             N'Please send the item back within 7 days of receiving it.'),
            ('returns', 40,
             N'Tôi gửi hàng đổi trả ở đâu?', N'Where do I send my return?',
             N'Bạn có thể mang sản phẩm trực tiếp đến văn phòng hoặc cửa hàng của chúng tôi, hoặc gửi qua đường bưu điện.',
             N'You can bring the item to our office or store, or send it by post.'),
            ('shipping', 10,
             N'BREEZE có những phương thức giao hàng nào?', N'Which delivery methods are available?',
             N'Khi thanh toán, bạn có thể chọn GHN giao hàng tiêu chuẩn, GHTK giao hàng tiết kiệm hoặc BREEZE EXPRESS giao hàng nhanh.',
             N'At checkout you can choose GHN standard delivery, GHTK economy delivery or BREEZE EXPRESS express delivery.'),
            ('shipping', 20,
             N'Bao lâu tôi nhận được hàng?', N'How long does delivery take?',
             N'Thời gian dự kiến là 1–2 ngày với BREEZE EXPRESS, 2–4 ngày với GHN và 3–5 ngày với GHTK.',
             N'The estimated time is 1–2 days with BREEZE EXPRESS, 2–4 days with GHN and 3–5 days with GHTK.'),
            ('shipping', 30,
             N'Phí giao hàng là bao nhiêu?', N'How much is delivery?',
             N'Phí giao hàng là 15.000₫ với GHTK, 20.000₫ với GHN và 35.000₫ với BREEZE EXPRESS.',
             N'Delivery costs 15,000₫ with GHTK, 20,000₫ with GHN and 35,000₫ with BREEZE EXPRESS.'),
            ('shipping', 40,
             N'Nhân viên giao hàng có gọi trước khi giao không?', N'Will the courier call before delivery?',
             N'Có. Nhân viên vận chuyển sẽ gọi điện cho bạn trước khi giao hàng.',
             N'Yes. The courier will call you before delivering your order.'),
            ('orders', 10,
             N'Tôi có thể thanh toán bằng cách nào?', N'How can I pay?',
             N'BREEZE nhận tiền mặt khi giao hàng (COD), thẻ Visa, thẻ Mastercard và ví MoMo.',
             N'BREEZE accepts cash on delivery (COD), Visa, Mastercard and MoMo wallet.'),
            ('orders', 20,
             N'Tôi có cần đăng nhập để đặt hàng không?', N'Do I need to sign in to place an order?',
             N'Có. Bạn có thể thêm sản phẩm vào giỏ khi chưa đăng nhập, nhưng cần đăng nhập để thanh toán.',
             N'Yes. You can add items to your cart without signing in, but you need to sign in to check out.'),
            ('orders', 30,
             N'Tôi xem tình trạng đơn hàng ở đâu?', N'Where can I check my order status?',
             N'Sau khi đăng nhập, bấm vào biểu tượng tài khoản ở góc trên bên phải rồi chọn "Đơn hàng".',
             N'After signing in, select the account icon in the top right corner, then choose "Orders".'),
            ('orders', 40,
             N'Tôi có thể hủy đơn hàng không?', N'Can I cancel my order?',
             N'Có, khi đơn đang chờ xử lý hoặc đã được xác nhận. Khi đơn đã chuyển sang bước tiếp theo thì bạn không tự hủy được nữa.',
             N'Yes, while the order is pending or confirmed. Once it moves to the next step you can no longer cancel it yourself.'),
            ('shopping', 10,
             N'Làm sao để chọn đúng size?', N'How do I choose the right size?',
             N'Với sản phẩm có bảng size, bấm "Bảng size" tại trang sản phẩm để xem số đo tham khảo. Hãy chọn size lớn hơn nếu bạn thích mặc rộng.',
             N'For products with a size guide, select "Size guide" on the product page to see reference measurements. Choose a larger size if you prefer a loose fit.'),
            ('shopping', 20,
             N'Tôi nhập mã giảm giá ở đâu?', N'Where do I enter a discount code?',
             N'Bạn nhập hoặc chọn mã giảm giá tại trang thanh toán. Mã không đủ điều kiện sẽ hiện mờ và không chọn được.',
             N'Enter or choose a discount code on the checkout page. Codes you cannot use are greyed out.'),
            ('shopping', 30,
             N'Tôi có dùng được nhiều mã giảm giá trong một đơn không?', N'Can I use more than one discount code per order?',
             N'Không. Mỗi đơn hàng chỉ áp dụng một mã giảm giá.',
             N'No. Only one discount code can be applied to each order.'),
            ('shopping', 40,
             N'Sản phẩm hết hàng, làm sao để biết khi có lại?', N'How will I know when a sold-out item is back?',
             N'Đăng nhập rồi bấm biểu tượng trái tim ở đúng size và màu bạn muốn. BREEZE sẽ gửi thông báo trên web khi sản phẩm có hàng lại.',
             N'Sign in and select the heart icon for the size and colour you want. BREEZE will notify you on the website when it is back in stock.'),
            ('account', 10,
             N'Tôi có cần xác minh email sau khi đăng ký không?', N'Do I need to verify my email after signing up?',
             N'Không bắt buộc. Sau khi đăng ký, BREEZE gửi email có liên kết xác minh. Bạn vẫn đăng nhập và đặt hàng được khi chưa xác minh.',
             N'It is not required. After you sign up, BREEZE sends an email with a verification link. You can still sign in and place orders without verifying.'),
            ('account', 20,
             N'Tôi đổi mật khẩu ở đâu?', N'Where do I change my password?',
             N'Vào "Thông tin tài khoản" rồi chọn đổi mật khẩu. Bạn cần nhập mật khẩu hiện tại.',
             N'Go to "Account details" and choose to change your password. You will need your current password.'),
            ('account', 30,
             N'BREEZE có lưu số thẻ của tôi không?', N'Does BREEZE store my card number?',
             N'BREEZE không lưu đầy đủ số thẻ và mã CVV. Khi bạn lưu thẻ, hệ thống chỉ giữ loại thẻ, 4 số cuối, tên chủ thẻ và ngày hết hạn.',
             N'BREEZE never stores your full card number or CVV. When you save a card, we only keep the card type, the last 4 digits, the cardholder name and the expiry date.'),
            ('account', 40,
             N'Tôi có thể xoá tài khoản không?', N'Can I delete my account?',
             N'Có, trong phần cài đặt tài khoản. Nếu còn đơn hàng đang chờ xử lý, bạn cần hoàn tất hoặc hủy đơn đó trước.',
             N'Yes, in your account settings. If you have a pending order, you need to complete or cancel it first.');

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
