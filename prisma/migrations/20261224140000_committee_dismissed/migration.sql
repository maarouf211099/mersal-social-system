-- قرار لجنة «غير تابع للإدارة»: مابيتسحبش في الحالات والقرارات ومحدش يشتغل عليه
ALTER TYPE "CommitteeStatus" ADD VALUE IF NOT EXISTS 'dismissed';
ALTER TABLE "CommitteeDecision" ADD COLUMN IF NOT EXISTS "dismissedAt" TIMESTAMP(3);
ALTER TABLE "CommitteeDecision" ADD COLUMN IF NOT EXISTS "dismissedById" TEXT;
ALTER TABLE "CommitteeDecision" ADD COLUMN IF NOT EXISTS "dismissReason" TEXT NOT NULL DEFAULT '';
