-- CreateEnum
CREATE TYPE "CommitteeStatus" AS ENUM ('pending', 'correction', 'confirmed', 'source_changed', 'cancelled');

-- CreateTable
CREATE TABLE "CommitteeDecision" (
    "id" TEXT NOT NULL,
    "committeeRef" INTEGER NOT NULL,
    "caseCode" TEXT NOT NULL,
    "caseName" TEXT NOT NULL DEFAULT '',
    "decisionDate" DATE,
    "committeeType" TEXT NOT NULL DEFAULT '',
    "generalStatus" TEXT NOT NULL DEFAULT '',
    "decisionText" TEXT NOT NULL DEFAULT '',
    "lines" JSONB NOT NULL,
    "deleted" BOOLEAN NOT NULL DEFAULT false,
    "sourceVersion" TEXT NOT NULL,
    "pulledAt" TIMESTAMP(3) NOT NULL,
    "firstPulledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" "CommitteeStatus" NOT NULL DEFAULT 'pending',
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "confirmedVersion" TEXT,
    "confirmedSnapshot" JSONB,
    "decisionId" TEXT,
    "responsibleId" TEXT,
    "correctionRequested" BOOLEAN NOT NULL DEFAULT false,
    "correctionReason" TEXT NOT NULL DEFAULT '',
    "correctionAt" TIMESTAMP(3),
    "correctionById" TEXT,
    "sourceChangedAt" TIMESTAMP(3),
    "changeHandledAt" TIMESTAMP(3),
    "changeHandledById" TEXT,
    "changeNote" TEXT NOT NULL DEFAULT '',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CommitteeDecision_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ServiceExclusion" (
    "id" TEXT NOT NULL,
    "caseCode" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "fromMonth" TEXT NOT NULL,
    "decisionDate" DATE NOT NULL,
    "committeeRef" INTEGER,
    "reason" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,

    CONSTRAINT "ServiceExclusion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CommitteeDecision_committeeRef_key" ON "CommitteeDecision"("committeeRef");

-- CreateIndex
CREATE UNIQUE INDEX "CommitteeDecision_decisionId_key" ON "CommitteeDecision"("decisionId");

-- CreateIndex
CREATE INDEX "CommitteeDecision_status_idx" ON "CommitteeDecision"("status");

-- CreateIndex
CREATE INDEX "CommitteeDecision_caseCode_idx" ON "CommitteeDecision"("caseCode");

-- CreateIndex
CREATE INDEX "ServiceExclusion_caseCode_serviceId_idx" ON "ServiceExclusion"("caseCode", "serviceId");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceExclusion_caseCode_serviceId_committeeRef_key" ON "ServiceExclusion"("caseCode", "serviceId", "committeeRef");

