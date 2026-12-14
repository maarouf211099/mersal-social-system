-- AlterTable
ALTER TABLE "Entitlement" ADD COLUMN     "override" JSONB,
ADD COLUMN     "overrideAt" TIMESTAMP(3),
ADD COLUMN     "overrideById" TEXT;

