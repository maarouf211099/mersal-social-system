import Link from "next/link";
import { requirePageUser } from "@/lib/auth";
import { can } from "@/lib/perms";
import { prisma } from "@/lib/prisma";
import { userNames } from "@/lib/users";
import { addMonths, currentMonth, fmtMonth } from "@/lib/months";
import { fmtTs } from "@/lib/format";
import { monthOpts } from "@/lib/page";
import { getQaConfig } from "@/lib/qa/config";
import { createSample } from "@/actions/quality";
import { Badge, PageHead, Table } from "@/components/ui";
import { ActionForm, Submit } from "@/components/forms";
import { QaNav } from "./nav";

/** مراجعة الجودة: العينات الشهرية */
export default async function QualityPage() {
  const u = await requirePageUser();
  const [cfg, samples, names] = await Promise.all([
    getQaConfig(),
    prisma.qaSample.findMany({ orderBy: { no: "desc" }, take: 60, include: { _count: { select: { cases: true } } } }),
    userNames(),
  ]);
  const ids = samples.map((s) => s.id);
  const [approved, findings] = await Promise.all([
    prisma.qaSampleCase.groupBy({ by: ["sampleId"], where: { sampleId: { in: ids }, approvedAt: { not: null } }, _count: true }),
    prisma.qaFinding.groupBy({ by: ["sampleId"], where: { sampleId: { in: ids } }, _count: true }),
  ]);
  const cnt = (rows: { sampleId: string | null; _count: number }[], id: string) => rows.find((r) => r.sampleId === id)?._count ?? 0;
  const last = addMonths(currentMonth(), -1);
  return (
    <>
      <PageHead title="مراجعة الجودة" sub={<>عينة من العمليات المنفذة بتتقيّم آلي على بنود مصفوفة المراجعة، والمراجع بيعتمد. مفيش ملاحظة بتتسجل على موظف غير بعد الاعتماد. إصدار الإجراء <b>{cfg.procVersion}</b> ساري من <span className="num">{cfg.effectiveDate}</span>.</>} />
      <QaNav current="samples" />
      {can(u, "qa") && (
        <div className="card">
          <h2>عينة جديدة</h2>
          <p className="muted">المصادر بالترتيب: حالات عليها شكاوى ← عالية المخاطر (~{cfg.highRiskPct}%) ← عليها ملاحظات سابقة (~{cfg.priorPct}%) ← حد أدنى لكل موظف ← الباقي عشوائي بالتساوي على الخدمات. العينة بتتحفظ مرة واحدة ومفيش تعديل عليها.</p>
          <ActionForm action={createSample} className="toolbar">
            <label className="field"><span>شهر التنفيذ</span>
              <select name="month" defaultValue={last}>{monthOpts(last).map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}</select>
            </label>
            <label className="field"><span>حجم العينة</span><input name="size" type="number" min={1} max={500} defaultValue={cfg.sampleSize} /></label>
            <label className="field"><span>حد أدنى لكل موظف</span><input name="minPerStaff" type="number" min={0} max={50} defaultValue={cfg.minPerStaff} /></label>
            <label className="field"><span>عالية المخاطر %</span><input name="highRiskPct" type="number" min={0} max={100} defaultValue={cfg.highRiskPct} /></label>
            <label className="field"><span>ملاحظات سابقة %</span><input name="priorPct" type="number" min={0} max={100} defaultValue={cfg.priorPct} /></label>
            <div className="auto"><Submit pendingText="جارٍ الاختيار والتقييم…">اختيار العينة وتقييمها</Submit></div>
          </ActionForm>
        </div>
      )}
      <div className="card">
        <Table heads={["العينة", "شهر التنفيذ", "المجتمع", "العينة", "التغطية", "اتعتمد", "الملاحظات", "اتعملت"]} empty="مفيش عينات لسه.">
          {samples.map((s) => {
            const a = cnt(approved, s.id);
            return (
              <tr key={s.id}>
                <td><Link className="strong" href={`/quality/samples/${s.id}`}>#{s.no}</Link></td>
                <td>{fmtMonth(s.month)}</td>
                <td className="num">{s.population}</td>
                <td className="num">{s._count.cases}</td>
                <td className="num">{s.population ? `${Math.round((s._count.cases / s.population) * 100)}%` : "—"}</td>
                <td>{a === s._count.cases ? <Badge tone="ok">كلها</Badge> : <span className="num">{a} / {s._count.cases}</span>}</td>
                <td className="num">{cnt(findings, s.id)}</td>
                <td className="nowrap"><span className="num">{fmtTs(s.createdAt)}</span><span className="cell-sub">{names.name(s.createdById)}</span></td>
              </tr>
            );
          })}
        </Table>
      </div>
    </>
  );
}
