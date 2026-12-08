-- فهارس للسرعة (الاستردادات لكل استحقاق، وخدمات كل قرار)
CREATE INDEX IF NOT EXISTS "Refund_entitlementId_idx" ON "Refund"("entitlementId");
CREATE INDEX IF NOT EXISTS "DecisionLine_decisionId_idx" ON "DecisionLine"("decisionId");
