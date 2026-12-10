SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRANSACTION;
    IF OBJECT_ID('dbo.users', 'U') IS NULL
        THROW 51310, 'Run schema.sql before 031_notifications.sql', 1;
    IF OBJECT_ID('dbo.support_conversations', 'U') IS NULL
        THROW 51311, 'Run 020_customer_support.sql before 031_notifications.sql', 1;
    IF OBJECT_ID('dbo.support_messages', 'U') IS NULL
        THROW 51312, 'Run 020_customer_support.sql before 031_notifications.sql', 1;

    IF OBJECT_ID('dbo.notifications', 'U') IS NULL
        CREATE TABLE dbo.notifications (
            id          BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT PK_notifications PRIMARY KEY,
            user_id     INT             NOT NULL,
            type        VARCHAR(30) COLLATE Latin1_General_100_BIN2 NOT NULL,
            ref_id      BIGINT          NOT NULL,
            data        NVARCHAR(1000)  NOT NULL,
            read_at     DATETIME2(3)    NULL,
            created_at  DATETIME2(3)    NOT NULL CONSTRAINT DF_notifications_created_at DEFAULT SYSUTCDATETIME(),
            CONSTRAINT FK_notifications_user FOREIGN KEY (user_id)
                REFERENCES dbo.users(id) ON DELETE CASCADE,
            CONSTRAINT CK_notifications_type CHECK (type IN ('order_status', 'order_shipping', 'review_new')),
            CONSTRAINT CK_notifications_data CHECK (ISJSON(data) = 1),
            CONSTRAINT CK_notifications_read CHECK (read_at IS NULL OR read_at >= created_at)
        );
    IF NOT EXISTS (SELECT 1 FROM sys.indexes
                   WHERE name = 'IX_notifications_user_list' AND object_id = OBJECT_ID('dbo.notifications'))
        CREATE INDEX IX_notifications_user_list ON dbo.notifications(user_id, id DESC)
            INCLUDE (type, ref_id, read_at, created_at);
    IF NOT EXISTS (SELECT 1 FROM sys.indexes
                   WHERE name = 'IX_notifications_unread' AND object_id = OBJECT_ID('dbo.notifications'))
        CREATE INDEX IX_notifications_unread ON dbo.notifications(user_id, type) INCLUDE (read_at) WHERE read_at IS NULL;
    IF NOT EXISTS (SELECT 1 FROM sys.indexes
                   WHERE name = 'IX_notifications_ref' AND object_id = OBJECT_ID('dbo.notifications'))
        CREATE INDEX IX_notifications_ref ON dbo.notifications(type, ref_id);

    IF COL_LENGTH('dbo.support_conversations', 'customer_read_message_id') IS NULL
        ALTER TABLE dbo.support_conversations ADD customer_read_message_id BIGINT NULL;
    IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys
                   WHERE name = 'FK_support_conversations_customer_read' AND parent_object_id = OBJECT_ID('dbo.support_conversations'))
        EXEC(N'ALTER TABLE dbo.support_conversations WITH CHECK ADD CONSTRAINT FK_support_conversations_customer_read
            FOREIGN KEY (id, customer_read_message_id) REFERENCES dbo.support_messages(conversation_id, id) ON DELETE NO ACTION;');

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
