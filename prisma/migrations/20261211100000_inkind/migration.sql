-- العيني: بنود مستقلة عن دورة الصرف (تخصيص التبرعات / الشراء) + سجل حركاتها · العمليات: كود غير مسجل + التكلفة
-- CreateEnum
CREATE TYPE "InKindSource" AS ENUM ('donation', 'purchase');

-- CreateEnum
CREATE TYPE "InKindStatus" AS ENUM ('open', 'received', 'cancelled');

-- AlterTable
ALTER TABLE "Operation" ADD COLUMN     "caseName" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "cost" DECIMAL(12,2),
ADD COLUMN     "extCode" TEXT NOT NULL DEFAULT '';

-- CreateTable
CREATE TABLE "InKindItem" (
    "id" TEXT NOT NULL,
    "no" SERIAL NOT NULL,
    "caseCode" TEXT NOT NULL,
    "caseName" TEXT NOT NULL DEFAULT '',
    "lineId" TEXT,
    "decisionId" TEXT,
    "entitlementId" TEXT,
    "opId" TEXT,
    "noDecision" BOOLEAN NOT NULL DEFAULT false,
    "category" TEXT NOT NULL,
    "item" TEXT NOT NULL,
    "details" TEXT NOT NULL DEFAULT '',
    "qty" INTEGER NOT NULL DEFAULT 1,
    "cost" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "source" "InKindSource" NOT NULL DEFAULT 'donation',
    "donStage" TEXT NOT NULL DEFAULT 'pending',
    "purStage" TEXT NOT NULL DEFAULT 'pending',
    "status" "InKindStatus" NOT NULL DEFAULT 'open',
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "donor" TEXT NOT NULL DEFAULT '',
    "purchaseRef" TEXT NOT NULL DEFAULT '',
    "allocAt" DATE,
    "donDispAt" DATE,
    "orderAt" DATE,
    "purDispAt" DATE,
    "receivedAt" DATE,
    "toPurchaseAt" TIMESTAMP(3),
    "autoPurchase" BOOLEAN NOT NULL DEFAULT false,
    "cancelReason" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InKindItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InKindEvent" (
    "id" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "source" "InKindSource" NOT NULL,
    "stage" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "data" JSONB,
    "userId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InKindEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "InKindItem_no_key" ON "InKindItem"("no");

-- CreateIndex
CREATE UNIQUE INDEX "InKindItem_entitlementId_key" ON "InKindItem"("entitlementId");

-- CreateIndex
CREATE INDEX "InKindItem_caseCode_idx" ON "InKindItem"("caseCode");

-- CreateIndex
CREATE INDEX "InKindItem_status_source_idx" ON "InKindItem"("status", "source");

-- CreateIndex
CREATE INDEX "InKindItem_lineId_idx" ON "InKindItem"("lineId");

-- CreateIndex
CREATE INDEX "InKindItem_decisionId_idx" ON "InKindItem"("decisionId");

-- CreateIndex
CREATE INDEX "InKindItem_category_idx" ON "InKindItem"("category");

-- CreateIndex
CREATE INDEX "InKindEvent_itemId_idx" ON "InKindEvent"("itemId");

-- CreateIndex
CREATE INDEX "InKindEvent_createdAt_idx" ON "InKindEvent"("createdAt");

-- CreateIndex
CREATE INDEX "Operation_extCode_idx" ON "Operation"("extCode");

-- AddForeignKey
ALTER TABLE "InKindItem" ADD CONSTRAINT "InKindItem_lineId_fkey" FOREIGN KEY ("lineId") REFERENCES "DecisionLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InKindItem" ADD CONSTRAINT "InKindItem_decisionId_fkey" FOREIGN KEY ("decisionId") REFERENCES "Decision"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InKindEvent" ADD CONSTRAINT "InKindEvent_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "InKindItem"("id") ON DELETE CASCADE ON UPDATE CASCADE;

