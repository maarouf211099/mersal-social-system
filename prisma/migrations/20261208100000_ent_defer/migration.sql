-- تأجيل استحقاق للشهر القادم بسبب
ALTER TABLE "Entitlement" ADD COLUMN "deferredAt" TIMESTAMP(3),
ADD COLUMN "deferredById" TEXT,
ADD COLUMN "deferReason" TEXT NOT NULL DEFAULT '';
