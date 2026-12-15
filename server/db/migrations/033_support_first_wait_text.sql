SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRANSACTION;
    IF OBJECT_ID('dbo.support_messages', 'U') IS NULL
        THROW 51330, 'Run 020_customer_support.sql before 033_support_first_wait_text.sql', 1;

    IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
                   WHERE name = 'CK_support_messages_system' AND parent_object_id = OBJECT_ID('dbo.support_messages')
                     AND definition COLLATE Latin1_General_100_BIN2 LIKE N'%quý khách vui lòng đợi ít phút%'
                     AND definition COLLATE Latin1_General_100_BIN2 LIKE N'%quý khách chờ giây lát, chúng tôi sẽ trả lời ngay%')
    BEGIN
        IF EXISTS (SELECT 1 FROM sys.check_constraints
                   WHERE name = 'CK_support_messages_system' AND parent_object_id = OBJECT_ID('dbo.support_messages'))
            ALTER TABLE dbo.support_messages DROP CONSTRAINT CK_support_messages_system;
        ALTER TABLE dbo.support_messages WITH CHECK ADD CONSTRAINT CK_support_messages_system CHECK (
            (sender_kind IN ('customer', 'admin') AND system_code IS NULL) OR
            (sender_kind = 'system' AND system_code IS NOT NULL AND system_code = 'first_wait'
                AND ((body COLLATE Latin1_General_100_BIN2 = N'quý khách vui lòng đợi ít phút'
                        AND DATALENGTH(body) = DATALENGTH(N'quý khách vui lòng đợi ít phút'))
                    OR (body COLLATE Latin1_General_100_BIN2 = N'quý khách chờ giây lát, chúng tôi sẽ trả lời ngay'
                        AND DATALENGTH(body) = DATALENGTH(N'quý khách chờ giây lát, chúng tôi sẽ trả lời ngay')))));
    END;

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
