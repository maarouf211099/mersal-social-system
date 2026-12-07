-- بيانات الاستلام لكل خدمة بدل الحالة كلها
ALTER TABLE "DecisionLine"
  ADD COLUMN "recvMethod" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "recvName" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "recvPhone" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "recvIdNo" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "recvBranch" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "idExpiry" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "residencyStatus" TEXT NOT NULL DEFAULT '',
  ADD COLUMN "residencyExpiry" TEXT NOT NULL DEFAULT '';

-- البداية: كل خدمة تاخد بيانات الحالة الحالية (وبعدين تتصحح من الشيت / المكالمات لكل خدمة لوحدها)
UPDATE "DecisionLine" l SET
  "recvMethod" = c."recvMethod", "recvName" = c."recvName", "recvPhone" = c."recvPhone", "recvIdNo" = c."recvIdNo",
  "recvBranch" = c."recvBranch", "idExpiry" = c."idExpiry", "residencyStatus" = c."residencyStatus", "residencyExpiry" = c."residencyExpiry"
FROM "Case" c WHERE c."code" = l."caseCode";

CREATE INDEX "DecisionLine_residencyExpiry_idx" ON "DecisionLine"("residencyExpiry");
