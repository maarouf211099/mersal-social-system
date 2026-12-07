-- حالة لكل خدمة في القرار
ALTER TABLE "DecisionLine" ADD COLUMN "status" "DecisionStatus" NOT NULL DEFAULT 'active';
UPDATE "DecisionLine" SET "status" = 'closed' WHERE "stoppedAt" IS NOT NULL;
UPDATE "DecisionLine" l SET "status" = d."status" FROM "Decision" d WHERE l."decisionId" = d."id" AND d."status" <> 'active' AND l."status" = 'active';

-- حذف المستخدم (الاسم بيفضل في السجل التاريخي)
ALTER TABLE "User" ADD COLUMN "deletedAt" TIMESTAMP(3);
