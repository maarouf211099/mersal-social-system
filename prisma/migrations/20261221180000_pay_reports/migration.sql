-- CreateTable
CREATE TABLE "PayReport" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "fileName" TEXT NOT NULL DEFAULT '',
    "rowsCount" INTEGER NOT NULL DEFAULT 0,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PayReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayReportRow" (
    "id" TEXT NOT NULL,
    "reportId" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "rowNo" INTEGER NOT NULL DEFAULT 0,
    "idNo" TEXT NOT NULL DEFAULT '',
    "caseCode" TEXT NOT NULL DEFAULT '',
    "name" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL DEFAULT '',
    "result" TEXT NOT NULL DEFAULT 'other',
    "payDate" TEXT NOT NULL DEFAULT '',
    "branch" TEXT NOT NULL DEFAULT '',

    CONSTRAINT "PayReportRow_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PayReport_month_kind_idx" ON "PayReport"("month", "kind");

-- CreateIndex
CREATE INDEX "PayReportRow_month_idNo_idx" ON "PayReportRow"("month", "idNo");

-- CreateIndex
CREATE INDEX "PayReportRow_month_caseCode_idx" ON "PayReportRow"("month", "caseCode");

-- CreateIndex
CREATE INDEX "PayReportRow_reportId_idx" ON "PayReportRow"("reportId");

-- AddForeignKey
ALTER TABLE "PayReportRow" ADD CONSTRAINT "PayReportRow_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "PayReport"("id") ON DELETE CASCADE ON UPDATE CASCADE;

