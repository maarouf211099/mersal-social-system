// انتهاء الإقامة: القيمة متخزنة نص بتاريخ ISO (YYYY-MM-DD) — والقيم القديمة النصية (زي «لا يوجد») بتتجاهل
import { addMonths, currentMonth, todayISO } from "./months";

export const RES_EXP_OPTIONS: [string, string][] = [
  ["expired", "منتهية"], ["soon", "تنتهي هذا الشهر أو الجاي"], ["this", "تنتهي هذا الشهر"], ["next", "تنتهي الشهر الجاي"],
];

/** حدود الفلتر كنصوص ISO (المقارنة النصية بتشتغل صح مع YYYY-MM-DD) */
export function resExpRange(kind: string): { gte: string; lt: string } | null {
  const cm = currentMonth(), today = todayISO();
  const first = (m: string) => `${m}-01`;
  switch (kind) {
    case "expired": return { gte: "1900-01-01", lt: today };
    case "this": return { gte: first(cm), lt: first(addMonths(cm, 1)) };
    case "next": return { gte: first(addMonths(cm, 1)), lt: first(addMonths(cm, 2)) };
    case "soon": return { gte: today, lt: first(addMonths(cm, 2)) };
    default: return null;
  }
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;
/** فلتر جاهز (الحدود بتتحسب مرة واحدة) — للقوائم الكبيرة */
export function resExpMatcher(kind: string): (value: string) => boolean {
  const r = resExpRange(kind);
  if (!r) return () => true;
  return (value) => { const v = (value ?? "").trim(); return ISO.test(v) && v >= r.gte && v < r.lt; };
}
export const matchResExp = (value: string, kind: string) => resExpMatcher(kind)(value);
