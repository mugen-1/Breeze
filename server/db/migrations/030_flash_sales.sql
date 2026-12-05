SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRANSACTION;
    IF OBJECT_ID('dbo.products', 'U') IS NULL
        THROW 51300, 'Run schema.sql before 030_flash_sales.sql', 1;
    IF OBJECT_ID('dbo.order_items', 'U') IS NULL
        THROW 51301, 'Run schema.sql before 030_flash_sales.sql', 1;

    IF OBJECT_ID('dbo.flash_sales', 'U') IS NULL
        CREATE TABLE dbo.flash_sales (
            id                 INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_flash_sales PRIMARY KEY,
            created_by         INT            NOT NULL,
            created_at         DATETIME2(3)   NOT NULL CONSTRAINT DF_flash_sales_created_at DEFAULT SYSUTCDATETIME(),
            stop_requested_by  INT            NULL,
            stop_requested_at  DATETIME2(3)   NULL,
            stopped_at         DATETIME2(3)   NULL,
            CONSTRAINT CK_flash_sales_stop CHECK (
                (stop_requested_by IS NULL AND stop_requested_at IS NULL AND stopped_at IS NULL)
                OR (stop_requested_by IS NOT NULL AND stop_requested_at IS NOT NULL AND stopped_at IS NOT NULL
                    AND stopped_at >= stop_requested_at))
        );
    IF NOT EXISTS (SELECT 1 FROM sys.indexes
                   WHERE name = 'UX_flash_sales_one_open' AND object_id = OBJECT_ID('dbo.flash_sales'))
        CREATE UNIQUE INDEX UX_flash_sales_one_open ON dbo.flash_sales(stop_requested_at) WHERE stop_requested_at IS NULL;

    IF OBJECT_ID('dbo.flash_sale_versions', 'U') IS NULL
        CREATE TABLE dbo.flash_sale_versions (
            id             INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_flash_sale_versions PRIMARY KEY,
            flash_sale_id  INT            NOT NULL,
            version_no     INT            NOT NULL,
            name           NVARCHAR(120)  NOT NULL,
            duration_min   INT            NOT NULL,
            valid_from     DATETIME2(3)   NOT NULL,
            valid_until    DATETIME2(3)   NULL,
            created_by     INT            NOT NULL,
            created_at     DATETIME2(3)   NOT NULL CONSTRAINT DF_flash_sale_versions_created_at DEFAULT SYSUTCDATETIME(),
            updated_by     INT            NULL,
            updated_at     DATETIME2(3)   NULL,
            CONSTRAINT UQ_flash_sale_versions_no UNIQUE (flash_sale_id, version_no),
            CONSTRAINT FK_flash_sale_versions_sale FOREIGN KEY (flash_sale_id)
                REFERENCES dbo.flash_sales(id) ON DELETE NO ACTION,
            CONSTRAINT CK_flash_sale_versions_name CHECK (LEN(name) > 0),
            CONSTRAINT CK_flash_sale_versions_duration CHECK (duration_min BETWEEN 15 AND 60),
            CONSTRAINT CK_flash_sale_versions_minute
                CHECK (DATEPART(SECOND, valid_from) = 0 AND DATEPART(MILLISECOND, valid_from) = 0),
            CONSTRAINT CK_flash_sale_versions_window
                CHECK (valid_until IS NULL OR (valid_until IS NOT NULL AND valid_until >= valid_from)),
            CONSTRAINT CK_flash_sale_versions_updated CHECK (
                (updated_by IS NULL AND updated_at IS NULL)
                OR (updated_by IS NOT NULL AND updated_at IS NOT NULL))
        );

    IF OBJECT_ID('dbo.flash_sale_items', 'U') IS NULL
        CREATE TABLE dbo.flash_sale_items (
            version_id   INT  NOT NULL,
            product_id   INT  NOT NULL,
            flash_price  INT  NOT NULL,
            CONSTRAINT PK_flash_sale_items PRIMARY KEY (version_id, product_id),
            CONSTRAINT FK_flash_sale_items_version FOREIGN KEY (version_id)
                REFERENCES dbo.flash_sale_versions(id) ON DELETE NO ACTION,
            CONSTRAINT FK_flash_sale_items_product FOREIGN KEY (product_id)
                REFERENCES dbo.products(id) ON DELETE NO ACTION,
            CONSTRAINT CK_flash_sale_items_price CHECK (flash_price > 0)
        );
    IF NOT EXISTS (SELECT 1 FROM sys.indexes
                   WHERE name = 'IX_flash_sale_items_product' AND object_id = OBJECT_ID('dbo.flash_sale_items'))
        CREATE INDEX IX_flash_sale_items_product ON dbo.flash_sale_items(product_id);

    IF COL_LENGTH('dbo.order_items', 'flash_sale_id') IS NULL
        ALTER TABLE dbo.order_items ADD flash_sale_id INT NULL;
    IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys
                   WHERE name = 'FK_order_items_flash_sale' AND parent_object_id = OBJECT_ID('dbo.order_items'))
        EXEC(N'ALTER TABLE dbo.order_items WITH CHECK ADD CONSTRAINT FK_order_items_flash_sale
            FOREIGN KEY (flash_sale_id) REFERENCES dbo.flash_sales(id) ON DELETE NO ACTION;');

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
