"use client";

import { useState } from "react";
import { Submit } from "./forms";

/** الإجراء على الحالات المحددة في دورة الصرف: إرسال / تأجيل للشهر القادم / عدم تسليم هذا الشهر (الأخيرين بسبب) */
export function CycleActions({ sendLabel, sendable }: { sendLabel: string; sendable: boolean }) {
  const [op, setOp] = useState("send");
  return (
    <div className="cycle-actions">
      <label className="field"><span>الإجراء للمحدد</span>
        <select value={op} onChange={(e) => setOp(e.target.value)}>
          <option value="send">{sendLabel}</option>
          <option value="defer">تأجيل للشهر القادم</option>
          <option value="skip">عدم تسليم الحالة هذا الشهر</option>
        </select>
      </label>
      {op !== "send" && (
        <label className="field grow"><span>{op === "defer" ? "سبب التأجيل *" : "سبب عدم التسليم *"}</span>
          <textarea name="reason" rows={2} required placeholder="اكتب السبب" autoFocus />
        </label>
      )}
      <div className="auto">
        <Submit className={op === "skip" ? "btn danger" : "btn primary"} name="op" value={op} disabled={op === "send" && !sendable}>
          {op === "send" ? sendLabel : op === "defer" ? "تأجيل المحدد" : "تسجيل عدم التسليم"}
        </Submit>
      </div>
    </div>
  );
}
