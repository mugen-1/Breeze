SET XACT_ABORT ON;
BEGIN TRY
    BEGIN TRANSACTION;
    IF OBJECT_ID('dbo.vouchers', 'U') IS NULL
        THROW 51350, 'Run 032_vouchers.sql before 035_voucher_segments.sql', 1;

    IF NOT EXISTS (SELECT 1 FROM sys.check_constraints
                   WHERE name = 'CK_vouchers_audience' AND parent_object_id = OBJECT_ID('dbo.vouchers')
                     AND definition LIKE N'%''walkin''%'
                     AND definition LIKE N'%''occasional''%'
                     AND definition LIKE N'%''loyal''%')
    BEGIN
        IF EXISTS (SELECT 1 FROM sys.check_constraints
                   WHERE name = 'CK_vouchers_audience' AND parent_object_id = OBJECT_ID('dbo.vouchers'))
            ALTER TABLE dbo.vouchers DROP CONSTRAINT CK_vouchers_audience;
        ALTER TABLE dbo.vouchers WITH CHECK ADD CONSTRAINT CK_vouchers_audience
            CHECK (audience IN ('all', 'new', 'returning', 'walkin', 'occasional', 'loyal'));
    END;

    COMMIT TRANSACTION;
END TRY
BEGIN CATCH
    IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
    THROW;
END CATCH;
