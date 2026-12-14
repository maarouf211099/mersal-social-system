import Link from "next/link";
import { requirePageUser } from "@/lib/auth";
import { userNames } from "@/lib/users";
import { addMonths, currentMonth, fmtMonth, isMonth } from "@/lib/months";
import { monthOpts, one, type SP } from "@/lib/page";
import { pctOf } from "@/lib/qa/const";
import { compare, needsSupport, type MonthStats } from "@/lib/qa/report";
import { Kpi, PageHead, Table } from "@/components/ui";
import { MonthSelect } from "@/components/client";
import { QaNav } from "../nav";

const delta = (a: number | null, b: number | null) => (a == null || b == null ? undefined : `${a >= b ? "▲" : "▼"} ${Math.abs(Math.round((a - b) * 1000) / 10)} نقطة عن الشهر اللي فات`);

function Breakdown({ title, rows, label }: { title: string; rows: MonthStats["byItem"]; label: (k: string) => string }) {
  return (
    <div className="card">
      <h2>{title}</h2>
      <Table heads={["", "مطابق", "جزئي", "غير مطابق", "غير قابل للتحقق", "غير منطبق", "الالتزام"]} empty="مفيش تقييمات معتمدة.">
        {rows.map((r) => (
          <tr key={r.key}><td>{label(r.key)}</td><td className="num">{r.ok}</td><td className="num">{r.partial}</td><td className="num">{r.fail}</td><td className="num">{r.nv}</td><td className="num">{r.na}</td><td className="num strong">{pctOf(r.rate)}</td></tr>
        ))}
      </Table>
    </div>
  );
}

/** التحليل: الالتزام والملاحظات للشهر مقارنة باللي قبله — من التقييمات المعتمدة بس */
export default async function QaReports({ searchParams }: { searchParams: SP }) {
  await requirePageUser();
  const sp = await searchParams;
  const m = isMonth(one(sp.m)) ? one(sp.m) : addMonths(currentMonth(), -1);
  const [{ cur, prev }, names] = await Promise.all([compare(m), userNames()]);
  const support = needsSupport(cur.byStaff);
  return (
    <>
      <PageHead title="تحليل مراجعة الجودة" sub={`شهر التنفيذ ${fmtMonth(m)} مقارنة بـ${fmtMonth(prev.month)}. نسبة الالتزام = (مطابق + نص الجزئي) ÷ (مطابق + جزئي + غير مطابق) — «غير قابل للتحقق» لوحده.`}>
        <MonthSelect value={m} options={monthOpts(m)} />
        <Link className="btn secondary" href={`/api/quality/export?kind=report&m=${m}`}>Excel</Link>
      </PageHead>
      <QaNav current="reports" />
      <div className="kpis">
        <Kpi v={pctOf(cur.rate)} l="نسبة الالتزام" s={delta(cur.rate, prev.rate) ?? `الشهر اللي فات ${pctOf(prev.rate)}`} />
        <Kpi v={cur.tally.nv} l="غير قابل للتحقق (قصور توثيق)" s={`الشهر اللي فات ${prev.tally.nv}`} />
        <Kpi v={cur.cases} l="حالات اتراجعت واتعتمدت" s={`الشهر اللي فات ${prev.cases}`} />
        <Kpi v={cur.findings.created} l="ملاحظات جديدة" s={`الشهر اللي فات ${prev.findings.created}`} />
        <Kpi v={cur.findings.closed} l="اتقفلت" s={`الشهر اللي فات ${prev.findings.closed}`} />
        <Kpi v={cur.findings.recurring} l="متكررة" tone={cur.findings.recurring ? "bad" : ""} s={`الشهر اللي فات ${prev.findings.recurring}`} />
        <Kpi v={cur.findings.overdue} l="متأخرة عن موعد الإغلاق" tone={cur.findings.overdue ? "bad" : ""} />
      </div>
      {support.length > 0 && (
        <div className="alert warn">محتاجين تدريب أو دعم (التزام أقل من 80% أو 3 «غير مطابق» أو أكتر): {support.map((r) => `${names.name(r.key)} (${pctOf(r.rate)} · ${r.fail} غير مطابق)`).join("، ")}</div>
      )}
      <div className="grid2">
        <Breakdown title="لكل موظف" rows={cur.byStaff} label={(k) => names.name(k || null)} />
        <Breakdown title="لكل خدمة" rows={cur.byService} label={(k) => k} />
      </div>
      <Breakdown title="لكل بند (الأكتر «غير مطابق» فوق)" rows={[...cur.byItem].sort((a, b) => b.fail - a.fail || (a.rate ?? 2) - (b.rate ?? 2))} label={(k) => k} />
      <div className="card">
        <h2>أكتر الأسباب الجذرية تكرارًا</h2>
        <Table heads={["السبب الجذري", "عدد الملاحظات"]} empty="مفيش أسباب جذرية متسجلة.">
          {cur.causes.map((c) => <tr key={c.cause}><td>{c.cause}</td><td className="num">{c.n}</td></tr>)}
        </Table>
      </div>
    </>
  );
}
