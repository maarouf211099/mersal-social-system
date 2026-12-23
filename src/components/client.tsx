"use client";
// مكوّنات صغيرة تفاعلية: اختيار الشهر، تحديد الكل، تأكيد قبل التنفيذ
import { useSearchParams, usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import Link from "next/link";

export function MonthSelect({ value, options }: { value: string; options: { v: string; l: string }[] }) {
  const sp = useSearchParams(); const path = usePathname();
  // الاختيار بيفضل ظاهر فوراً لحد ما صفحة الشهر توصل.
  // تنقّل عادي للصفحة (زي باقي الفلاتر): router.push من غير prefetch كان أحياناً ما بيكمّلش ويفضل «جارٍ التحميل» للأبد
  const [cur, setCur] = useState(value);
  useEffect(() => setCur(value), [value]);
  const pending = cur !== value;
  return (
    <label className={`field month-select${pending ? " is-loading" : ""}`} style={{ minWidth: 170 }}><span>الشهر{pending && <small className="muted"> · جارٍ التحميل…</small>}</span>
      <select value={cur} aria-busy={pending} onChange={(e) => {
        const v = e.target.value; if (v === cur) return; setCur(v);
        const q = new URLSearchParams(sp.toString()); q.set("m", v); q.delete("page");
        window.location.assign(`${path}?${q}`);
      }}>
        {options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
      </select>
    </label>
  );
}

/** يحدد أو يلغي كل checkboxes باسم معيّن داخل نفس الفورم */
export function SelectAll({ name, label = "تحديد الكل" }: { name: string; label?: string }) {
  return (
    <input type="checkbox" aria-label={label} title={label}
      onChange={(e) => { e.currentTarget.form?.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name="${name}"], input[type=checkbox][data-group]`).forEach((c) => (c.checked = e.currentTarget.checked)); }} />
  );
}

/** يحدد أو يلغي كل checkboxes باسم معيّن جوه نفس الصف (أصناف قرار واحد) */
export function GroupSelect({ name, label = "تحديد كل أصناف القرار" }: { name: string; label?: string }) {
  return (
    <input type="checkbox" aria-label={label} title={label} data-group=""
      onChange={(e) => { e.currentTarget.closest("tr")?.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name="${name}"]`).forEach((c) => (c.checked = e.currentTarget.checked)); }} />
  );
}

/** فلاتر GET تتطبق فوراً عند التغيير */
export function AutoSubmitSelect(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}

export function PrintButton() {
  return <button type="button" className="btn secondary no-print" onClick={() => window.print()}>طباعة</button>;
}

/** رابط في القائمة الجانبية: بيعرف الصفحة المفتوحة من المتصفح (القائمة نفسها مش بتتحمّل تاني مع كل تنقل) */
// 🧭 كل تاب بيفتكر فلاتره: لما تخرجي من «دورة الصرف» لـ«المتابعة» وترجعي، الفلاتر اللي كانت عليها بترجع زي ما هي
// (لحد ما تقفلي التاب بتاع المتصفح، أو تدوسي «مسح الفلاتر»). بيتحفظ في sessionStorage لكل صفحة من صفحات القائمة.
const FLT = "flt:";
const EPHEMERAL = ["saved", "done", "ok", "err", "msg"]; // علامات بعد الحفظ — مابتتفتكرش
const savedQuery = (href: string) => { try { return sessionStorage.getItem(FLT + href) ?? ""; } catch { return ""; } };

/** بيحفظ فلاتر الصفحة المفتوحة (لو هي صفحة من القائمة) — في الـShell جوه Suspense */
export function FilterMemory({ pages }: { pages: string[] }) {
  const path = usePathname(), sp = useSearchParams();
  useEffect(() => {
    if (!pages.includes(path)) return;
    const q = new URLSearchParams(sp.toString());
    for (const k of EPHEMERAL) q.delete(k);
    const s = q.toString();
    try { sessionStorage.setItem(FLT + path, s ? `?${s}` : ""); } catch {}
  }, [path, sp, pages]);
  return null;
}

export function SideLink({ href, children }: { href: string; children: React.ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const under = (h: string) => path === h || path.startsWith(h + "/");
  const active = href === "/" ? path === "/"
    : href === "/inkind" ? path === "/inkind" || under("/inkind/case") || under("/inkind/item")
    : under(href) || (href === "/cases" && under("/decisions"));
  return (
    <Link href={href} aria-current={active ? "page" : undefined} onClick={(e) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const q = savedQuery(href);
      if (!q) return;
      e.preventDefault();
      router.push(href + q);
    }}>{children}</Link>
  );
}

/** زرار نسخ صغير جنب الكود */
export function CopyCode({ code }: { code: string }) {
  const [done, setDone] = useState(false);
  const copy = async (e: React.MouseEvent) => {
    e.preventDefault(); e.stopPropagation();
    try { await navigator.clipboard.writeText(code); }
    catch {
      const t = document.createElement("textarea"); t.value = code; t.style.position = "fixed"; t.style.opacity = "0";
      document.body.appendChild(t); t.select(); try { document.execCommand("copy"); } finally { t.remove(); }
    }
    setDone(true); setTimeout(() => setDone(false), 1200);
  };
  return (
    <button type="button" className={`copy-code${done ? " done" : ""}`} onClick={copy} title={done ? "اتنسخ" : "نسخ الكود"} aria-label={`نسخ الكود ${code}`}>
      {done
        ? <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M20 6 9 17l-5-5" /></svg>
        : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" /></svg>}
    </button>
  );
}
