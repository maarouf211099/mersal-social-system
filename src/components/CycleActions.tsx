"use client";

import { useState } from "react";
import { Submit } from "./forms";

/** الإجراء على الحالات المحددة في دورة الصرف: إرسال / تأجيل للشهر القادم / عدم تسليم هذا الشهر (بسبب) / رجوع عنهم — والاختيار بيتغيّر عادي لحد الإرسال */
export function CycleActions({ sendLabel, sendable, total = 0, shown = 0 }: { sendLabel: string; sendable: boolean; total?: number; shown?: number }) {
  const [op, setOp] = useState("send");
  return (
    <div className="cycle-actions">
      <label className="field"><span>الإجراء للمحدد</span>
        <select value={op} onChange={(e) => setOp(e.target.value)}>
          <option value="send">{sendLabel}</option>
          <option value="defer">تأجيل للشهر القادم</option>
          <option value="skip">عدم تسليم الحالة هذا الشهر</option>
          <option value="undo">رجوع عن التأجيل / عدم التسليم (يرجع طبيعي)</option>
        </select>
      </label>
      {(op === "defer" || op === "skip") && (
        <label className="field grow"><span>{op === "defer" ? "سبب التأجيل *" : "سبب عدم التسليم *"}</span>
          <textarea name="reason" rows={2} required placeholder="اكتب السبب" autoFocus />
        </label>
      )}
      {total > shown && (
        <label className="check all-matching"><input type="checkbox" name="allMatching" value="1" /> طبّق على كل الـ<b>{total.toLocaleString("en-US")}</b> اللي في الفلتر (مش بس الـ{shown} المعروضين)</label>
      )}
      <div className="auto">
        <Submit className={op === "skip" ? "btn danger" : "btn primary"} name="op" value={op} disabled={op === "send" && !sendable}>
          {op === "send" ? sendLabel : op === "defer" ? "تأجيل المحدد" : op === "undo" ? "رجوع المحدد لطبيعته" : "تسجيل عدم التسليم"}
        </Submit>
      </div>
    </div>
  );
}
