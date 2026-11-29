"use client";
// مكوّنات صغيرة تفاعلية: اختيار الشهر، تحديد الكل، تأكيد قبل التنفيذ
import { useRouter, useSearchParams, usePathname } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import Link from "next/link";

export function MonthSelect({ value, options }: { value: string; options: { v: string; l: string }[] }) {
  const router = useRouter(); const sp = useSearchParams(); const path = usePathname();
  // الاختيار بيفضل ظاهر فوراً لحد ما بيانات الشهر توصل (من غير ما يرجع للشهر القديم)
  const [cur, setCur] = useState(value);
  const [pending, start] = useTransition();
  useEffect(() => setCur(value), [value]);
  return (
    <label className={`field month-select${pending ? " is-loading" : ""}`} style={{ minWidth: 170 }}><span>الشهر{pending && <small className="muted"> · جارٍ التحميل…</small>}</span>
      <select value={cur} aria-busy={pending} onChange={(e) => {
        const v = e.target.value; setCur(v);
        const q = new URLSearchParams(sp.toString()); q.set("m", v); q.delete("page");
        start(() => router.push(`${path}?${q}`));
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
      onChange={(e) => { e.currentTarget.form?.querySelectorAll<HTMLInputElement>(`input[type=checkbox][name="${name}"]`).forEach((c) => (c.checked = e.currentTarget.checked)); }} />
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
export function SideLink({ href, children }: { href: string; children: React.ReactNode }) {
  const path = usePathname();
  const under = (h: string) => path === h || path.startsWith(h + "/");
  const active = href === "/" ? path === "/" : under(href) || (href === "/cases" && under("/decisions"));
  return <Link href={href} aria-current={active ? "page" : undefined}>{children}</Link>;
}
