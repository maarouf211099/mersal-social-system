const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" });
const codeCmp = new Intl.Collator("en", { numeric: true }).compare;
export type OrderRow = { id: string; dueAt: Date; createdAt: Date; caseCode: string | null };

/** ترتيب ثابت للمهام المفتوحة: يوم الموعد (الأقدم الأول) ← الكود تصاعدي ← وقت الإنشاء.
 *  (المهام التلقائية موعدها بيفرق بالثواني حسب ترتيب إنشاءها — فالترتيب بالموعد بالظبط كان بيطلع شكله عشوائي) */
export function sortOpenTasks<T extends OrderRow>(rows: T[]): T[] {
  const day = new Map<string, string>();
  const d = (t: T) => { let v = day.get(t.id); if (!v) { v = dayFmt.format(t.dueAt); day.set(t.id, v); } return v; };
  return rows.sort((a, b) => {
    const dd = d(a).localeCompare(d(b)); if (dd) return dd;
    if (a.caseCode !== b.caseCode) { if (!a.caseCode) return 1; if (!b.caseCode) return -1; const c = codeCmp(a.caseCode, b.caseCode); if (c) return c; }
    return a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  });
}
