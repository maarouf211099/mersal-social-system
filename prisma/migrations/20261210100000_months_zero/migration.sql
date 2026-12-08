-- مدة القرار بتقبل 0 (الفورم بيسمح بيها من 7/12) — القيد القديم كان بيرفض الحفظ
ALTER TABLE "DecisionLine" DROP CONSTRAINT IF EXISTS line_months_valid;
ALTER TABLE "DecisionLine" ADD CONSTRAINT line_months_valid CHECK ("months" >= 0 AND "startMonth" <= "endMonth");
