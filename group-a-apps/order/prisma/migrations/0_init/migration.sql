BEGIN TRY

BEGIN TRAN;

-- CreateSchema
IF NOT EXISTS (SELECT * FROM sys.schemas WHERE name = N'dbo') EXEC sp_executesql N'CREATE SCHEMA [dbo];';

-- CreateTable
CREATE TABLE [dbo].[Order] (
    [id] INT NOT NULL IDENTITY(1,1),
    [productId] NVARCHAR(1000) NOT NULL,
    [quantity] INT NOT NULL,
    [unitPrice] DECIMAL(12,2),
    [totalAmount] DECIMAL(12,2),
    [status] NVARCHAR(1000) NOT NULL CONSTRAINT [Order_status_df] DEFAULT 'Pending',
    [invoiceStatus] NVARCHAR(1000) NOT NULL CONSTRAINT [Order_invoiceStatus_df] DEFAULT 'NotRequested',
    [rejectReason] NVARCHAR(1000),
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [Order_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [updatedAt] DATETIME2 NOT NULL,
    CONSTRAINT [Order_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[OutboxMessage] (
    [id] INT NOT NULL IDENTITY(1,1),
    [orderId] INT NOT NULL,
    [type] NVARCHAR(1000) NOT NULL,
    [payload] NVARCHAR(max) NOT NULL,
    [createdAt] DATETIME2 NOT NULL CONSTRAINT [OutboxMessage_createdAt_df] DEFAULT CURRENT_TIMESTAMP,
    [publishedAt] DATETIME2,
    CONSTRAINT [OutboxMessage_pkey] PRIMARY KEY CLUSTERED ([id])
);

-- CreateTable
CREATE TABLE [dbo].[ProcessedEvent] (
    [eventId] NVARCHAR(1000) NOT NULL,
    [processedAt] DATETIME2 NOT NULL CONSTRAINT [ProcessedEvent_processedAt_df] DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT [ProcessedEvent_pkey] PRIMARY KEY CLUSTERED ([eventId])
);

COMMIT TRAN;

END TRY
BEGIN CATCH

IF @@TRANCOUNT > 0
BEGIN
    ROLLBACK TRAN;
END;
THROW

END CATCH

