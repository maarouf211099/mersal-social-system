-- كل العمليات اليدوية «عامة» ما عدا أي عملية فيها «تسليم» (مرتبطة بكود حالة)
UPDATE "OpType" SET "scope" = CASE WHEN "name" LIKE '%تسليم%' THEN 'case' ELSE 'general' END WHERE "auto" = false;
