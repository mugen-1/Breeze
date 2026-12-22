SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRANSACTION;
    IF OBJECT_ID('dbo.users', 'U') IS NULL
        THROW 51340, 'Run schema.sql before 034_wishlists.sql', 1;
    IF OBJECT_ID('dbo.product_variants', 'U') IS NULL
        THROW 51341, 'Run 012_product_variants.sql before 034_wishlists.sql', 1;
    IF OBJECT_ID('dbo.notifications', 'U') IS NULL
        THROW 51342, 'Run 031_notifications.sql before 034_wishlists.sql', 1;

    IF OBJECT_ID('dbo.wishlists', 'U') IS NULL
        CREATE TABLE dbo.wishlists (
            id          INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_wishlists PRIMARY KEY,
            user_id     INT             NOT NULL,
            product_id  INT             NOT NULL,
            variant_id  INT             NOT NULL,
            created_at  DATETIME2(3)    NOT NULL CONSTRAINT DF_wishlists_created_at DEFAULT SYSUTCDATETIME(),
            CONSTRAINT UQ_wishlists_user_variant UNIQUE (user_id, variant_id),
            CONSTRAINT FK_wishlists_user FOREIGN KEY (user_id)
                REFERENCES dbo.users(id) ON DELETE CASCADE,
            CONSTRAINT FK_wishlists_variant_product FOREIGN KEY (product_id, variant_id)
                REFERENCES dbo.product_variants(product_id, id) ON DELETE NO ACTION
        );
    IF NOT EXISTS (SELECT 1 FROM sys.indexes
                   WHERE name = 'IX_wishlists_variant' AND object_id = OBJECT_ID('dbo.wishlists'))
        CREATE INDEX IX_wishlists_variant ON dbo.wishlists(variant_id) INCLUDE (user_id);

    IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
                   WHERE name = 'CK_notifications_type' AND parent_object_id = OBJECT_ID('dbo.notifications')
                     AND definition LIKE N'%''back_in_stock''%')
    BEGIN
        IF EXISTS (SELECT 1 FROM sys.check_constraints
                   WHERE name = 'CK_notifications_type' AND parent_object_id = OBJECT_ID('dbo.notifications'))
            ALTER TABLE dbo.notifications DROP CONSTRAINT CK_notifications_type;
        ALTER TABLE dbo.notifications WITH CHECK ADD CONSTRAINT CK_notifications_type
            CHECK (type IN ('order_status', 'order_shipping', 'review_new', 'voucher_new', 'back_in_stock'));
    END;

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
