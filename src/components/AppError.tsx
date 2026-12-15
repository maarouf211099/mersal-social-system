"use client";
// بدل «Application error» الإنجليزي: لو السبب ملفات نسخة قديمة (التاب مفتوح من قبل النشر) ← تحديث تلقائي مرة واحدة،
// وغير كده رسالة عربي + زرار تحديث.
import { useEffect } from "react";

const KEY = "app-error-reload-at";
export const isSkew = (e: unknown) => /ChunkLoad|Loading chunk|Loading CSS chunk|Failed to fetch dynamically imported module|Server Action|older or newer deployment|unexpected response/i.test(`${(e as Error)?.name ?? ""} ${(e as Error)?.message ?? ""}`);

export function AppError({ error, reset }: { error: Error & { digest?: string }; reset?: () => void }) {
  const skew = isSkew(error);
  useEffect(() => {
    console.error(error);
    if (!skew) return;
    let last = 0; try { last = Number(sessionStorage.getItem(KEY) || 0); } catch {}
    if (Date.now() - last > 30000) { try { sessionStorage.setItem(KEY, String(Date.now())); } catch {} location.reload(); }
  }, [error, skew]);
  return (
    <div style={{ maxWidth: 560, margin: "12vh auto", padding: 24, textAlign: "center", fontFamily: "Cairo, system-ui, sans-serif", direction: "rtl" }}>
      <h2 style={{ margin: "0 0 10px" }}>{skew ? "النظام اتحدّث" : "حصلت مشكلة في الصفحة"}</h2>
      <p style={{ color: "#555", lineHeight: 1.8 }}>
        {skew ? "الصفحة دي كانت مفتوحة من قبل التحديث. لو كنتي بتسجّلي حاجة، غالبًا ماتحفظتش — اعملي تحديث وسجّليها تاني." : "اعملي تحديث للصفحة. لو المشكلة اتكررت ابعتي صورة الشاشة دي."}
        {error.digest && <><br /><small style={{ color: "#999" }}>رقم المشكلة: {error.digest}</small></>}
      </p>
      <div style={{ display: "flex", gap: 10, justifyContent: "center", marginTop: 16 }}>
        <button type="button" className="btn primary" onClick={() => location.reload()}>تحديث الصفحة</button>
        {reset && !skew && <button type="button" className="btn secondary" onClick={() => reset()}>جرّب تاني</button>}
      </div>
    </div>
  );
}
