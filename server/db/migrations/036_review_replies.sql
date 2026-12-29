SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRANSACTION;
    IF OBJECT_ID('dbo.reviews', 'U') IS NULL
        THROW 51360, 'Run 019_reviews.sql before 036_review_replies.sql', 1;
    IF OBJECT_ID('dbo.notifications', 'U') IS NULL
        THROW 51361, 'Run 031_notifications.sql before 036_review_replies.sql', 1;

    IF OBJECT_ID('dbo.review_replies', 'U') IS NULL
        CREATE TABLE dbo.review_replies (
            id            INT IDENTITY(1,1) NOT NULL CONSTRAINT PK_review_replies PRIMARY KEY,
            review_id     INT               NOT NULL,
            content       NVARCHAR(1000)    NOT NULL,
            replied_by    INT               NOT NULL,
            replied_role  VARCHAR(20)       NOT NULL,
            created_at    DATETIME2(3)      NOT NULL CONSTRAINT DF_review_replies_created_at DEFAULT SYSUTCDATETIME(),
            CONSTRAINT FK_review_replies_review FOREIGN KEY (review_id)
                REFERENCES dbo.reviews(id) ON DELETE CASCADE,
            CONSTRAINT CK_review_replies_content CHECK (
                LEN(REPLACE(REPLACE(REPLACE(content, NCHAR(9), N' '), NCHAR(10), N' '), NCHAR(13), N' ')) > 0),
            CONSTRAINT CK_review_replies_role CHECK (replied_role IN ('admin', 'staff'))
        );
    IF NOT EXISTS (SELECT 1 FROM sys.indexes
                   WHERE name = 'IX_review_replies_review' AND object_id = OBJECT_ID('dbo.review_replies'))
        CREATE INDEX IX_review_replies_review ON dbo.review_replies(review_id, id);

    IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
                   WHERE name = 'CK_notifications_type' AND parent_object_id = OBJECT_ID('dbo.notifications')
                     AND definition LIKE N'%''review_reply''%')
    BEGIN
        IF EXISTS (SELECT 1 FROM sys.check_constraints
                   WHERE name = 'CK_notifications_type' AND parent_object_id = OBJECT_ID('dbo.notifications'))
            ALTER TABLE dbo.notifications DROP CONSTRAINT CK_notifications_type;
        ALTER TABLE dbo.notifications WITH CHECK ADD CONSTRAINT CK_notifications_type
            CHECK (type IN ('order_status', 'order_shipping', 'review_new', 'voucher_new', 'back_in_stock', 'review_reply'));
    END;

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
