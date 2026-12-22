-- AlterTable
ALTER TABLE "CommitteeDecision" ADD COLUMN     "localLines" JSONB,
ADD COLUMN     "localLinesAt" TIMESTAMP(3),
ADD COLUMN     "localLinesById" TEXT;

