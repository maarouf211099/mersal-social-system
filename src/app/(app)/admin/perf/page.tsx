import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/lib/settings";
import { currentMonth, fmtMonth } from "@/lib/months";
import { cycleList } from "@/lib/cycle-list";
import { dataList } from "@/lib/data-list";
import { metrics } from "@/lib/metrics";
import { closingCandidates } from "@/lib/closing";
import { renewalLists } from "@/lib/renewal-list";
import { PageHead, Table } from "@/components/ui";

export const dynamic = "force-dynamic";

/** فحص سرعة السيرفر: وقت كل جزء تقيل بالمللي ثانية — للمدير (عشان نعرف البطء فين من غير ما ندخل السيرفر) */
export default async function PerfPage() {
  await requirePageUser({ perm: "admin" });
  const m = currentMonth();
  const st = await getSettings();
  const rows: [string, number, string][] = [];
  const time = async <T,>(label: string, fn: () => Promise<T>, info: (r: T) => string = () => "") => {
    const t = performance.now();
    try { const r = await fn(); rows.push([label, Math.round(performance.now() - t), info(r)]); }
    catch (e) { rows.push([label, Math.round(performance.now() - t), `خطأ: ${e instanceof Error ? e.message.slice(0, 120) : "?"}`]); }
  };
  await time("الاتصال بقاعدة البيانات", () => prisma.$queryRaw`SELECT 1`);
  await time("عدد الاستحقاقات", () => prisma.entitlement.count(), (n) => `${n.toLocaleString("en-US")} استحقاق`);
  await time(`دورة الصرف (${fmtMonth(m)} · مالي)`, () => cycleList({ m, kind: "financial" }), (r) => `${r.all.length} صف`);
  await time(`دورة الصرف (${fmtMonth(m)} · كروت)`, () => cycleList({ m, kind: "card" }), (r) => `${r.all.length} صف`);
  await time("استكمال البيانات", () => dataList(m), (r) => `${r.length} حالة`);
  await time("لوحة المتابعة / التقارير", () => metrics(m, {}, st.followDays), (r) => `${r.ents.length} استحقاق`);
  await time("قائمة الغلق", () => closingCandidates(), (r) => `${r.length} خدمة`);
  await time("التجديد والانتهاء", () => renewalLists(m), (r) => `${r.ids.soon.length} قرار`);
  await time("حجم قاعدة البيانات", () => prisma.$queryRaw<{ s: string }[]>`SELECT pg_size_pretty(pg_database_size(current_database())) AS s`, (r) => r[0]?.s ?? "");
  const mem = process.memoryUsage();
  const total = rows.reduce((s, r) => s + r[1], 0);
  return (
    <>
      <PageHead title="فحص سرعة السيرفر" sub="الوقت اللي كل جزء بياخده على السيرفر دلوقتي. صوّر الصفحة دي وابعتها لو السيستم بطيء." />
      <div className="card">
        <Table heads={["الجزء", "الوقت (مللي ثانية)", "تفاصيل"]}>
          {rows.map(([l, ms, info]) => (
            <tr key={l}><td>{l}</td><td><span className="num strong" style={{ color: ms > 1500 ? "var(--bad)" : ms > 600 ? "var(--gold-600)" : undefined }}>{ms.toLocaleString("en-US")}</span></td><td className="muted">{info}</td></tr>
          ))}
          <tr><td className="strong">الإجمالي</td><td><span className="num strong">{total.toLocaleString("en-US")}</span></td><td className="muted">ذاكرة العملية: {Math.round(mem.rss / 1048576)} MB · عملية رقم {process.pid} · Node {process.version}</td></tr>
        </Table>
      </div>
    </>
  );
}
