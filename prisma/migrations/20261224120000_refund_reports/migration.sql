-- تقارير الاسترداد: السبب والإجراء والموظف المسؤول + التقارير المرفوعة + الترشيح للغلق بسبب تكرار الاسترداد
ALTER TABLE "Refund" ADD COLUMN "reasonKey" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "actionKey" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "actedAt" TIMESTAMP(3),
  ADD COLUMN "actedById" TEXT,
  ADD COLUMN "staffId" TEXT,
  ADD COLUMN "staffPart" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "points" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "findingId" TEXT,
  ADD COLUMN "reportId" TEXT,
  ADD COLUMN "compEntitlementId" TEXT;
CREATE UNIQUE INDEX "Refund_compEntitlementId_key" ON "Refund"("compEntitlementId");
CREATE INDEX "Refund_caseCode_idx" ON "Refund"("caseCode");
CREATE INDEX "Refund_staffId_idx" ON "Refund"("staffId");

CREATE TABLE "RefundReport" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "fileName" TEXT NOT NULL DEFAULT '',
    "attachmentId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "rows" JSONB NOT NULL,
    "accepted" INTEGER NOT NULL DEFAULT 0,
    "rejected" INTEGER NOT NULL DEFAULT 0,
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "appliedAt" TIMESTAMP(3),
    "appliedById" TEXT,
    CONSTRAINT "RefundReport_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "RefundReport_month_idx" ON "RefundReport"("month");

CREATE TABLE "RefundRepeat" (
    "id" TEXT NOT NULL,
    "caseCode" TEXT NOT NULL,
    "serviceId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "months" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "note" TEXT NOT NULL DEFAULT '',
    CONSTRAINT "RefundRepeat_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "RefundRepeat_caseCode_serviceId_status_idx" ON "RefundRepeat"("caseCode", "serviceId", "status");
CREATE INDEX "RefundRepeat_status_idx" ON "RefundRepeat"("status");

-- «تراجع كامل» يشمل الجداول دي كمان (وملاحظات الجودة اللي بتتعمل مع خصم الاسترداد)
CREATE TRIGGER "row_journal" AFTER INSERT OR UPDATE OR DELETE ON "RefundReport" FOR EACH ROW EXECUTE FUNCTION row_journal('id');
CREATE TRIGGER "row_journal" AFTER INSERT OR UPDATE OR DELETE ON "RefundRepeat" FOR EACH ROW EXECUTE FUNCTION row_journal('id');
CREATE TRIGGER "row_journal" AFTER INSERT OR UPDATE OR DELETE ON "QaFinding" FOR EACH ROW EXECUTE FUNCTION row_journal('id');
