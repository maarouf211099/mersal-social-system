-- CreateEnum
CREATE TYPE "QaVerdict" AS ENUM ('ok', 'partial', 'fail', 'na', 'nv');

-- CreateEnum
CREATE TYPE "QaSeverity" AS ENUM ('critical', 'major', 'minor');

-- CreateEnum
CREATE TYPE "QaFindingStatus" AS ENUM ('new', 'analysis', 'action_required', 'in_progress', 'awaiting_rereview', 'closed', 'recurring');

-- AlterTable
ALTER TABLE "InKindItem" ADD COLUMN     "receiptRef" TEXT NOT NULL DEFAULT '',
ADD COLUMN     "signedReceipt" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "QaItem" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "service" TEXT NOT NULL,
    "ref" TEXT NOT NULL DEFAULT '',
    "version" TEXT NOT NULL DEFAULT '1',
    "question" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT '',
    "evidence" TEXT NOT NULL DEFAULT '',
    "level" TEXT NOT NULL,
    "check" TEXT NOT NULL,
    "severity" "QaSeverity" NOT NULL DEFAULT 'major',
    "validFrom" DATE NOT NULL,
    "validTo" DATE,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "QaItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QaSample" (
    "id" TEXT NOT NULL,
    "no" SERIAL NOT NULL,
    "month" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "population" INTEGER NOT NULL,
    "coverage" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,

    CONSTRAINT "QaSample_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QaSampleCase" (
    "id" TEXT NOT NULL,
    "sampleId" TEXT NOT NULL,
    "caseCode" TEXT NOT NULL,
    "lineId" TEXT,
    "inKindId" TEXT,
    "month" TEXT NOT NULL,
    "serviceName" TEXT NOT NULL,
    "serviceGroup" TEXT NOT NULL,
    "staffId" TEXT,
    "staffIds" TEXT[],
    "executedAt" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "reasonNote" TEXT NOT NULL DEFAULT '',
    "evaluatedAt" TIMESTAMP(3),
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,

    CONSTRAINT "QaSampleCase_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QaResult" (
    "id" TEXT NOT NULL,
    "sampleCaseId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "itemCode" TEXT NOT NULL,
    "itemVersion" TEXT NOT NULL,
    "proposed" "QaVerdict",
    "proposedReason" TEXT NOT NULL DEFAULT '',
    "evidence" JSONB,
    "verdict" "QaVerdict",
    "note" TEXT NOT NULL DEFAULT '',
    "overrideReason" TEXT NOT NULL DEFAULT '',
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),

    CONSTRAINT "QaResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "QaFinding" (
    "id" TEXT NOT NULL,
    "no" SERIAL NOT NULL,
    "caseCode" TEXT NOT NULL,
    "itemCode" TEXT NOT NULL,
    "itemRef" TEXT NOT NULL DEFAULT '',
    "description" TEXT NOT NULL,
    "severity" "QaSeverity" NOT NULL,
    "staffId" TEXT,
    "lineId" TEXT,
    "source" TEXT NOT NULL,
    "sampleId" TEXT,
    "resultId" TEXT,
    "repeatOfId" TEXT,
    "status" "QaFindingStatus" NOT NULL DEFAULT 'new',
    "rootCause" TEXT NOT NULL DEFAULT '',
    "corrective" TEXT NOT NULL DEFAULT '',
    "preventive" TEXT NOT NULL DEFAULT '',
    "ownerId" TEXT,
    "targetDate" DATE,
    "rereviewResult" TEXT NOT NULL DEFAULT '',
    "effectiveness" TEXT NOT NULL DEFAULT '',
    "objection" TEXT NOT NULL DEFAULT '',
    "objectionAt" TIMESTAMP(3),
    "objectionDecision" TEXT NOT NULL DEFAULT '',
    "objectionNote" TEXT NOT NULL DEFAULT '',
    "objectionById" TEXT,
    "voided" BOOLEAN NOT NULL DEFAULT false,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QaFinding_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "QaItem_code_validFrom_key" ON "QaItem"("code", "validFrom");

-- CreateIndex
CREATE UNIQUE INDEX "QaSample_no_key" ON "QaSample"("no");

-- CreateIndex
CREATE INDEX "QaSampleCase_sampleId_idx" ON "QaSampleCase"("sampleId");

-- CreateIndex
CREATE INDEX "QaSampleCase_caseCode_idx" ON "QaSampleCase"("caseCode");

-- CreateIndex
CREATE INDEX "QaResult_itemCode_idx" ON "QaResult"("itemCode");

-- CreateIndex
CREATE UNIQUE INDEX "QaResult_sampleCaseId_itemId_key" ON "QaResult"("sampleCaseId", "itemId");

-- CreateIndex
CREATE UNIQUE INDEX "QaFinding_no_key" ON "QaFinding"("no");

-- CreateIndex
CREATE UNIQUE INDEX "QaFinding_resultId_key" ON "QaFinding"("resultId");

-- CreateIndex
CREATE INDEX "QaFinding_caseCode_itemCode_idx" ON "QaFinding"("caseCode", "itemCode");

-- CreateIndex
CREATE INDEX "QaFinding_staffId_idx" ON "QaFinding"("staffId");

-- CreateIndex
CREATE INDEX "QaFinding_status_idx" ON "QaFinding"("status");

-- AddForeignKey
ALTER TABLE "QaSampleCase" ADD CONSTRAINT "QaSampleCase_sampleId_fkey" FOREIGN KEY ("sampleId") REFERENCES "QaSample"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "QaResult" ADD CONSTRAINT "QaResult_sampleCaseId_fkey" FOREIGN KEY ("sampleCaseId") REFERENCES "QaSampleCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;

