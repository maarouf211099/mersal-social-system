-- AlterTable
ALTER TABLE "Service" ADD COLUMN     "recvMethods" TEXT[] DEFAULT ARRAY[]::TEXT[];

