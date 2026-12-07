CREATE TYPE "DailyBreadGiftType" AS ENUM ('grocery', 'cash', 'data', 'fees');

CREATE TYPE "DailyBreadGiftStatus" AS ENUM ('available', 'address_required', 'address_confirmed', 'processing', 'delivered', 'cancelled', 'expired');

CREATE TABLE "Residence" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "addressLine" TEXT NOT NULL,
    "postalCode" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "landmark" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Residence_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "DailyBreadGift" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdById" TEXT,
    "type" "DailyBreadGiftType" NOT NULL,
    "status" "DailyBreadGiftStatus" NOT NULL DEFAULT 'available',
    "title" TEXT NOT NULL,
    "subtitle" TEXT,
    "description" TEXT NOT NULL,
    "metadata" JSONB,
    "residenceSnapshot" JSONB,
    "addressConfirmedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "DailyBreadGift_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Residence_userId_key" ON "Residence"("userId");
CREATE INDEX "DailyBreadGift_userId_type_status_idx" ON "DailyBreadGift"("userId", "type", "status");
CREATE INDEX "DailyBreadGift_createdById_idx" ON "DailyBreadGift"("createdById");
CREATE INDEX "DailyBreadGift_createdAt_idx" ON "DailyBreadGift"("createdAt");

ALTER TABLE "Residence" ADD CONSTRAINT "Residence_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DailyBreadGift" ADD CONSTRAINT "DailyBreadGift_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "DailyBreadGift" ADD CONSTRAINT "DailyBreadGift_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
