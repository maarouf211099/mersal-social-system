"use client";

import { useState } from "react";
import { Submit } from "./forms";

/** الإجراء على البنود المحددة: المرحلة الجاية (بتاريخ وتفاصيل) أو التحويل للشراء */
export function InKindBulk({ nextLabel, stage, source, canPurchase, canRest = false, today }: { nextLabel: string | null; stage: string; source: "donation" | "purchase"; canPurchase: boolean; canRest?: boolean; today: string }) {
  const [op, setOp] = useState(nextLabel ? "advance" : "to_purchase");
  if (!nextLabel && !canPurchase) return null;
  return (
    <div className="cycle-actions">
      <input type="hidden" name="stage" value={stage} />
      <label className="field"><span>الإجراء للمحدد</span>
        <select name="op" value={op} onChange={(e) => setOp(e.target.value)}>
          {nextLabel && <option value="advance">{nextLabel}</option>}
          {canPurchase && <option value="to_purchase">تحويل إلى دورة الشراء</option>}
        </select>
      </label>
      {op === "advance" && <>
        <label className="field"><span>التاريخ</span><input type="date" name="date" defaultValue={today} max={today} /></label>
        {source === "donation" && stage === "allocated" && <label className="field"><span>المتبرع / الجهة</span><input name="donor" placeholder="اسم المتبرع" /></label>}
        {source === "purchase" && stage === "ordered" && <label className="field"><span>رقم طلب الشراء</span><input name="ref" dir="ltr" /></label>}
        <label className="field"><span>التكلفة (لكل بند)</span><input type="number" name="cost" min={0} step="0.01" placeholder="اختياري" style={{ width: 120 }} /></label>
      </>}
      <label className="field grow"><span>{op === "advance" ? "التفاصيل" : "السبب"}</span><input name="note" placeholder={op === "advance" ? "تفاصيل الإجراء (اختياري)" : "ليه بيتحول للشراء"} /></label>
      {op === "advance" && canRest && (
        <label className="check" style={{ flexBasis: "100%" }}><input type="checkbox" name="rest" value="1" /> وحوّل باقي أصناف نفس القرارات (اللي ماتعلّمتش) لدورة الشراء</label>
      )}
      <div className="auto"><Submit className="btn primary">{op === "advance" ? nextLabel : "تحويل للشراء"}</Submit></div>
    </div>
  );
}
