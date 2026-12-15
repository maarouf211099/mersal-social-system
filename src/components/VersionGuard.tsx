"use client";
// حماية من «التاب القديم» بعد النشر: كل نشر بيغيّر ملفات الواجهة وأرقام الأزرار (Server Actions)،
// فالتاب اللي كان مفتوح قبل النشر: التنقل بيطلّع «Application error» والحفظ بيروح على الفاضي.
// بنقارن نسخة الصفحة بنسخة السيرفر (/api/health) كل دقيقة + لما التاب يرجع قدام الموظف + قبل أي حفظ:
//   - اتغيّرت ومفيش حاجة مكتوبة في الصفحة ← تحديث تلقائي
//   - اتغيّرت وفيه كتابة ← شريط تحذير، والتنقل بيبقى تحميل كامل، والحفظ بيتوقف ويسأل (بدل ما يضيع من غير ما حد يعرف)
import { useEffect, useRef, useState } from "react";

const MINE = process.env.APP_BUILD || "dev";
const STALE_MSG = "اتنزل تحديث جديد للنظام، والصفحة دي مفتوحة من قبله — أي تسجيل منها مش هيتحفظ.";

export function VersionGuard() {
  const [stale, setStale] = useState(false);
  const st = useRef({ stale: false, dirty: false, last: 0, bypass: new WeakSet<HTMLFormElement>() });

  useEffect(() => {
    const s = st.current;
    if (MINE === "dev") return;
    const check = async (): Promise<boolean> => {
      if (s.stale) return true;
      try {
        const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 2500);
        const r = await fetch("/api/health", { cache: "no-store", signal: ctl.signal }); clearTimeout(t);
        const b = (await r.json().catch(() => ({})))?.build;
        s.last = Date.now();
        if (b && b !== MINE) {
          s.stale = true; setStale(true);
          if (!s.dirty && document.visibilityState === "visible") location.reload();
        }
      } catch { /* السيرفر مش بيرد دلوقتي — مانعطّلش الشغل */ }
      return s.stale;
    };

    const onInput = (e: Event) => { const el = e.target as HTMLElement; if (el.closest("form, .card, .box")) s.dirty = true; };
    const onVisible = () => { if (document.visibilityState === "visible") { if (s.stale && !s.dirty) location.reload(); else void check(); } };
    // التنقل من تاب قديم = تحميل كامل للصفحة (بدل تنقّل داخلي بيطلب ملفات النسخة القديمة اللي اتشالت)
    const onClick = (e: MouseEvent) => {
      if (!s.stale || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as HTMLElement).closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || a.target === "_blank" || a.hasAttribute("download") || a.origin !== location.origin) return;
      if (a.pathname.startsWith("/api/")) return;
      e.preventDefault(); e.stopPropagation(); location.assign(a.href);
    };
    const block = (f: HTMLFormElement) => {
      if (confirm(`${STALE_MSG}\n\nحدّثي الصفحة الأول وبعدين سجّلي تاني.\n(انسخي أي كلام طويل كتبتيه قبل التحديث)\n\nأحدّث الصفحة دلوقتي؟`)) location.reload();
      void f;
    };
    // قبل أي حفظ (ActionForm = data-guard، أو فورم POST): لو آخر فحص من أكتر من 15 ثانية نفحص الأول، ولو النسخة قديمة نوقف الحفظ
    const onSubmit = (e: SubmitEvent) => {
      const f = e.target as HTMLFormElement;
      if (!(f instanceof HTMLFormElement) || !(f.hasAttribute("data-guard") || (f.getAttribute("method") || "").toLowerCase() === "post")) return;
      if (s.bypass.has(f)) { s.bypass.delete(f); return; }
      if (s.stale) { e.preventDefault(); e.stopImmediatePropagation(); block(f); return; }
      if (Date.now() - s.last < 15000) return;
      e.preventDefault(); e.stopImmediatePropagation();
      const submitter = e.submitter as HTMLElement | null;
      void check().then((old) => {
        if (old) return block(f);
        s.bypass.add(f);
        try { f.requestSubmit(submitter && f.contains(submitter) ? submitter as HTMLButtonElement : undefined); } catch { s.bypass.delete(f); }
      });
    };

    const iv = setInterval(() => { if (document.visibilityState === "visible") void check(); }, 60000);
    document.addEventListener("input", onInput, true);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    document.addEventListener("click", onClick, true);
    document.addEventListener("submit", onSubmit, true);
    void check();
    return () => {
      clearInterval(iv);
      document.removeEventListener("input", onInput, true);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("submit", onSubmit, true);
    };
  }, []);

  if (!stale) return null;
  return (
    <div className="version-stale" role="alert">
      <span>⚠️ {STALE_MSG}</span>
      <button type="button" className="btn small" onClick={() => location.reload()}>تحديث الصفحة</button>
    </div>
  );
}
