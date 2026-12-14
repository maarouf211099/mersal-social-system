"use client";

import { useState } from "react";
import { Submit } from "./forms";

/** الإجراء على البنود المحددة: المرحلة الجاية (بتاريخ وتفاصيل) أو التحويل للشراء */
export function InKindBulk({ nextLabel, stage, source, canPurchase, canRest = false, canDonation = false, needReview = false, canReview = false, today }: { nextLabel: string | null; stage: string; source: "donation" | "purchase"; canPurchase: boolean; canRest?: boolean; canDonation?: boolean; needReview?: boolean; canReview?: boolean; today: string }) {
  const [op, setOp] = useState(nextLabel ? "advance" : "to_purchase");
  if (!nextLabel && !canPurchase && !canDonation) return null;
  return (
    <div className="cycle-actions">
      <input type="hidden" name="stage" value={stage} />
      <label className="field"><span>الإجراء للمحدد</span>
        <select name="op" value={op} onChange={(e) => setOp(e.target.value)}>
          {nextLabel && <option value="advance">{nextLabel}</option>}
          {canPurchase && <option value="to_purchase">تحويل إلى دورة الشراء</option>}
          {canDonation && <option value="to_donation">رجوع لدورة تخصيص التبرع</option>}
        </select>
      </label>
      {op === "advance" && <>
        <label className="field"><span>التاريخ</span><input type="date" name="date" defaultValue={today} max={today} /></label>
        {source === "donation" && stage === "allocated" && <label className="field"><span>المتبرع / الجهة</span><input name="donor" placeholder="اسم المتبرع" /></label>}
        {source === "purchase" && stage === "ordered" && <label className="field"><span>رقم طلب الشراء</span><input name="ref" dir="ltr" /></label>}
        {stage === "received" && <label className="check"><input type="checkbox" name="signed" value="1" /> إيصال استلام موقّع</label>}
        {stage === "received" && <label className="field"><span>مرجع الإيصال</span><input name="receiptRef" dir="ltr" /></label>}
        <label className="field"><span>التكلفة (لكل بند)</span><input type="number" name="cost" min={0} step="0.01" placeholder="اختياري" style={{ width: 120 }} /></label>
      </>}
      <label className="field grow"><span>{op === "advance" ? "التفاصيل" : op === "to_donation" ? "سبب الرجوع *" : "السبب"}</span><input name="note" required={op === "to_donation"} placeholder={op === "advance" ? "تفاصيل الإجراء (اختياري)" : op === "to_donation" ? "ليه مش هنشتري (مثال: لقينا متبرع)" : "ليه بيتحول للشراء"} /></label>
      {op === "to_donation" && needReview && (
        <label className="field grow"><span>نتيجة المراجعة (مشرف) *</span><input name="review" required disabled={!canReview} placeholder={canReview ? "طلب الشراء اتعمل — مثال: اتلغى طلب الشراء" : "محتاج صلاحية المراجعة (مشرف)"} /></label>
      )}
      {op === "advance" && canRest && (
        <label className="check" style={{ flexBasis: "100%" }}><input type="checkbox" name="rest" value="1" /> وحوّل باقي أصناف نفس القرارات (اللي ماتعلّمتش) لدورة الشراء</label>
      )}
      <div className="auto"><Submit className="btn primary">{op === "advance" ? nextLabel : op === "to_donation" ? "رجوع لتخصيص التبرع" : "تحويل للشراء"}</Submit></div>
    </div>
  );
}
