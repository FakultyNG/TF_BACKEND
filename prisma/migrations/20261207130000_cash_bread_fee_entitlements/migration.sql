CREATE TABLE "CashBreadWallet" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'NGN',
    "balance" INTEGER NOT NULL DEFAULT 0,
    "status" "WalletStatus" NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CashBreadWallet_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CashBreadLedger" (
    "id" TEXT NOT NULL,
    "walletId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "transactionId" TEXT,
    "entryType" "LedgerEntryType" NOT NULL,
    "amount" INTEGER NOT NULL,
    "balanceBefore" INTEGER NOT NULL,
    "balanceAfter" INTEGER NOT NULL,
    "reference" TEXT NOT NULL,
    "description" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CashBreadLedger_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "FeeEntitlement" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdById" TEXT,
    "dailyBreadGiftId" TEXT,
    "originalUses" INTEGER NOT NULL,
    "remainingUses" INTEGER NOT NULL,
    "subtitle" TEXT,
    "description" TEXT,
    "transactionTypes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "FeeEntitlement_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CashBreadWallet_userId_key" ON "CashBreadWallet"("userId");
CREATE INDEX "CashBreadWallet_status_idx" ON "CashBreadWallet"("status");
CREATE UNIQUE INDEX "CashBreadLedger_reference_key" ON "CashBreadLedger"("reference");
CREATE INDEX "CashBreadLedger_walletId_idx" ON "CashBreadLedger"("walletId");
CREATE INDEX "CashBreadLedger_userId_idx" ON "CashBreadLedger"("userId");
CREATE INDEX "CashBreadLedger_transactionId_idx" ON "CashBreadLedger"("transactionId");
CREATE UNIQUE INDEX "FeeEntitlement_dailyBreadGiftId_key" ON "FeeEntitlement"("dailyBreadGiftId");
CREATE INDEX "FeeEntitlement_userId_remainingUses_idx" ON "FeeEntitlement"("userId", "remainingUses");

ALTER TABLE "CashBreadWallet" ADD CONSTRAINT "CashBreadWallet_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CashBreadLedger" ADD CONSTRAINT "CashBreadLedger_walletId_fkey" FOREIGN KEY ("walletId") REFERENCES "CashBreadWallet"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CashBreadLedger" ADD CONSTRAINT "CashBreadLedger_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CashBreadLedger" ADD CONSTRAINT "CashBreadLedger_transactionId_fkey" FOREIGN KEY ("transactionId") REFERENCES "Transaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "FeeEntitlement" ADD CONSTRAINT "FeeEntitlement_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "FeeEntitlement" ADD CONSTRAINT "FeeEntitlement_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "FeeEntitlement" ADD CONSTRAINT "FeeEntitlement_dailyBreadGiftId_fkey" FOREIGN KEY ("dailyBreadGiftId") REFERENCES "DailyBreadGift"("id") ON DELETE SET NULL ON UPDATE CASCADE;
