SET XACT_ABORT ON;
DECLARE @vouchers_created BIT = 0;
BEGIN TRY
    BEGIN TRANSACTION;
    IF OBJECT_ID('dbo.users', 'U') IS NULL
        THROW 51320, 'Run schema.sql before 032_vouchers.sql', 1;
    IF OBJECT_ID('dbo.orders', 'U') IS NULL
        THROW 51321, 'Run schema.sql before 032_vouchers.sql', 1;
    IF COL_LENGTH('dbo.orders', 'VoucherCode') IS NULL
        THROW 51322, 'Run scripts/add-voucher-columns.js before 032_vouchers.sql', 1;
    IF OBJECT_ID('dbo.notifications', 'U') IS NULL
        THROW 51323, 'Run 031_notifications.sql before 032_vouchers.sql', 1;

    IF OBJECT_ID('dbo.vouchers', 'U') IS NULL
    BEGIN
        CREATE TABLE dbo.vouchers (
            id                  INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_vouchers PRIMARY KEY,
            code                VARCHAR(30) COLLATE Latin1_General_100_BIN2 NOT NULL,
            label               NVARCHAR(120)   NOT NULL,
            percent_off         TINYINT         NOT NULL,
            max_discount        INT             NULL,
            min_subtotal        INT             NOT NULL CONSTRAINT DF_vouchers_min_subtotal DEFAULT 0,
            audience            VARCHAR(10) COLLATE Latin1_General_100_BIN2 NOT NULL CONSTRAINT DF_vouchers_audience DEFAULT 'all',
            min_items           INT             NULL,
            max_items           INT             NULL,
            usage_limit         INT             NULL,
            per_customer_limit  INT             NULL,
            is_default          BIT             NOT NULL CONSTRAINT DF_vouchers_is_default DEFAULT 0,
            is_active           BIT             NOT NULL CONSTRAINT DF_vouchers_is_active DEFAULT 1,
            created_by          INT             NULL,
            created_at          DATETIME2(3)    NOT NULL CONSTRAINT DF_vouchers_created_at DEFAULT SYSUTCDATETIME(),
            updated_at          DATETIME2(3)    NULL,
            CONSTRAINT UQ_vouchers_code UNIQUE (code),
            CONSTRAINT FK_vouchers_created_by FOREIGN KEY (created_by)
                REFERENCES dbo.users(id) ON DELETE SET NULL,
            CONSTRAINT CK_vouchers_code CHECK (LEN(code) BETWEEN 3 AND 30 AND code NOT LIKE '%[^A-Z0-9]%'),
            CONSTRAINT CK_vouchers_label CHECK (LEN(LTRIM(RTRIM(label))) > 0),
            CONSTRAINT CK_vouchers_percent_off CHECK (percent_off BETWEEN 1 AND 50),
            CONSTRAINT CK_vouchers_max_discount CHECK (max_discount IS NULL OR max_discount > 0),
            CONSTRAINT CK_vouchers_min_subtotal CHECK (min_subtotal >= 0),
            CONSTRAINT CK_vouchers_audience CHECK (audience IN ('all', 'new', 'returning')),
            CONSTRAINT CK_vouchers_min_items CHECK (min_items IS NULL OR min_items >= 1),
            CONSTRAINT CK_vouchers_max_items CHECK (max_items IS NULL OR max_items >= 1),
            CONSTRAINT CK_vouchers_items_range CHECK (min_items IS NULL OR max_items IS NULL OR min_items <= max_items),
            CONSTRAINT CK_vouchers_usage_limit CHECK (usage_limit IS NULL OR usage_limit > 0),
            CONSTRAINT CK_vouchers_per_customer_limit CHECK (per_customer_limit IS NULL OR per_customer_limit > 0)
        );
        SET @vouchers_created = 1;
    END;

    IF COL_LENGTH('dbo.orders', 'voucher_id') IS NULL
        ALTER TABLE dbo.orders ADD voucher_id INT NULL;
    IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys
                   WHERE name = 'FK_orders_voucher' AND parent_object_id = OBJECT_ID('dbo.orders'))
        EXEC(N'ALTER TABLE dbo.orders WITH CHECK ADD CONSTRAINT FK_orders_voucher
            FOREIGN KEY (voucher_id) REFERENCES dbo.vouchers(id) ON DELETE NO ACTION;');
    IF NOT EXISTS (SELECT 1 FROM sys.indexes
                   WHERE name = 'IX_orders_voucher' AND object_id = OBJECT_ID('dbo.orders'))
        EXEC(N'CREATE INDEX IX_orders_voucher ON dbo.orders(voucher_id, user_id) INCLUDE (status) WHERE voucher_id IS NOT NULL;');

    IF @vouchers_created = 1
    BEGIN
        INSERT INTO dbo.vouchers (code, label, percent_off, max_discount, min_subtotal, audience, min_items, max_items, usage_limit, per_customer_limit, is_default, is_active, created_by)
        VALUES ('GIAMGIALANDAU', N'Ưu đãi khách hàng mới', 15, NULL, 0, 'new', NULL, NULL, NULL, NULL, 1, 1, NULL);
        INSERT INTO dbo.vouchers (code, label, percent_off, max_discount, min_subtotal, audience, min_items, max_items, usage_limit, per_customer_limit, is_default, is_active, created_by)
        VALUES ('GIAMGIA5', N'Giảm 5% tổng đơn', 5, NULL, 0, 'returning', NULL, 5, NULL, NULL, 1, 1, NULL);
        INSERT INTO dbo.vouchers (code, label, percent_off, max_discount, min_subtotal, audience, min_items, max_items, usage_limit, per_customer_limit, is_default, is_active, created_by)
        VALUES ('GIAMGIA10', N'Giảm 10% tổng đơn', 10, NULL, 0, 'returning', 6, NULL, NULL, NULL, 1, 1, NULL);
    END;

    EXEC(N'UPDATE o SET o.voucher_id = v.id
        FROM dbo.orders AS o
        INNER JOIN dbo.vouchers AS v
            ON v.code = UPPER(REPLACE(o.VoucherCode, N'' '', N'''')) COLLATE Latin1_General_100_BIN2
        WHERE o.voucher_id IS NULL AND o.VoucherCode IS NOT NULL;');

    IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
                   WHERE name = 'CK_notifications_type' AND parent_object_id = OBJECT_ID('dbo.notifications')
                     AND definition LIKE N'%''voucher_new''%')
    BEGIN
        IF EXISTS (SELECT 1 FROM sys.check_constraints
                   WHERE name = 'CK_notifications_type' AND parent_object_id = OBJECT_ID('dbo.notifications'))
            ALTER TABLE dbo.notifications DROP CONSTRAINT CK_notifications_type;
        ALTER TABLE dbo.notifications WITH CHECK ADD CONSTRAINT CK_notifications_type
            CHECK (type IN ('order_status', 'order_shipping', 'review_new', 'voucher_new'));
    END;

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
