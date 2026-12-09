"use client";

import { useState } from "react";
import { INKIND_REQUEST_OP } from "@/lib/inkind-const";

/** نوع العملية بالبحث (اكتب جزء من الاسم أو الفريق) + خانات «تسجيل طلب عيني» لما يتختار */
export function OpTypePicker({ types, cats }: { types: { name: string; team: string; weight: number }[]; cats: string[] }) {
  const [v, setV] = useState("");
  const inkind = v.trim() === INKIND_REQUEST_OP;
  const known = types.some((t) => t.name === v.trim());
  return (
    <>
      <label className="field" style={{ gridColumn: "span 2" }}><span>نوع العملية * <small className="muted">(اكتب للبحث)</small></span>
        <input name="typeName" list="op-types" required value={v} onChange={(e) => setV(e.target.value)} placeholder="ابحث باسم العملية…" autoComplete="off"
          aria-invalid={!!v && !known} />
        <datalist id="op-types">{types.map((t) => <option key={t.name} value={t.name}>{t.team} · وزن {t.weight}</option>)}</datalist>
        {!!v && !known && <small style={{ color: "var(--bad)" }}>اختار نوع من القايمة</small>}
      </label>
      {inkind && (
        <fieldset className="box" style={{ gridColumn: "1 / -1", margin: 0 }}>
          <legend>بيانات الطلب العيني (بيروح «تخصيص التبرعات» مباشرة — تبرعات بس، من غير قرار)</legend>
          <div className="fgrid">
            <label className="field"><span>نوع الخدمة *</span><select name="category" required defaultValue=""><option value="">اختار</option>{cats.map((c) => <option key={c}>{c}</option>)}</select></label>
            <label className="field"><span>الخدمة المطلوبة (الصنف) *</span><input name="item" required placeholder="مثال: غسالة فوق أوتوماتيك" /></label>
            <label className="field"><span>الكمية</span><input type="number" name="qty" min={1} max={1000} defaultValue={1} /></label>
            <label className="field" style={{ gridColumn: "span 2" }}><span>التفاصيل</span><input name="details" placeholder="المقاس، الحالة، أي تفاصيل" /></label>
          </div>
        </fieldset>
      )}
    </>
  );
}
