import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/auth";
import { can } from "@/lib/perms";
import { prisma } from "@/lib/prisma";
import { userNames } from "@/lib/users";
import { fmtMonth } from "@/lib/months";
import { fmtDate, fmtTs } from "@/lib/format";
import { REASON_LABELS, VERDICT_LABELS, VERDICT_TONE, addTo, compliance, emptyTally, pctOf } from "@/lib/qa/const";
import { approveAll } from "@/actions/quality";
import { Badge, CaseLink, Kpi, PageHead, Table } from "@/components/ui";
import { ActionForm, Submit } from "@/components/forms";
import { QaNav } from "../../nav";

type Cov = { total: number; reviewed: number; byStaff: Record<string, { total: number; reviewed: number }>; byService: Record<string, { total: number; reviewed: number }> };

export default async function SamplePage({ params }: { params: Promise<{ id: string }> }) {
  const u = await requirePageUser();
  const { id } = await params;
  const s = await prisma.qaSample.findUnique({ where: { id }, include: { cases: { include: { results: { select: { proposed: true, verdict: true } } }, orderBy: [{ reason: "asc" }, { caseCode: "asc" }] } } });
  if (!s) notFound();
  const names = await userNames();
  const cov = s.coverage as unknown as Cov;
  const p = s.params as { size: number; minPerStaff: number; highRiskPct: number; priorPct: number; procVersion?: string; excluded?: { future: number; medical: number; beforeProc: number } };
  const left = s.cases.filter((c) => !c.approvedAt);
  const appr = emptyTally();
  for (const c of s.cases) if (c.approvedAt) for (const r of c.results) addTo(appr, r.verdict);
  const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : "—");
  return (
    <>
      <PageHead title={`عينة #${s.no} — ${fmtMonth(s.month)}`} sub={<>اتعملت {fmtTs(s.createdAt)} بواسطة {names.name(s.createdById)} · الحجم {p.size} · حد أدنى للموظف {p.minPerStaff} · عالية المخاطر {p.highRiskPct}% · ملاحظات سابقة {p.priorPct}%{p.procVersion && <> · إصدار الإجراء {p.procVersion}</>} · <b>العينة مقفولة (مابتتعدلش)</b></>}>
        {can(u, "qa") && left.length > 0 && (
          <ActionForm action={approveAll} className="inline">
            <input type="hidden" name="id" value={s.id} />
            <Submit className="btn primary" pendingText="جارٍ الاعتماد…">اعتماد كل المقترح ({left.length})</Submit>
          </ActionForm>
        )}
      </PageHead>
      <QaNav current="samples" />
      <div className="kpis">
        <Kpi v={s.population} l="العمليات المنفذة في الشهر" s={p.excluded ? `برا المجتمع: طبي ${p.excluded.medical} · مستقبلية ${p.excluded.future} · قبل سريان الإجراء ${p.excluded.beforeProc}` : undefined} />
        <Kpi v={s.cases.length} l="في العينة" s={`تغطية ${pct(s.cases.length, s.population)}`} />
        <Kpi v={`${s.cases.length - left.length} / ${s.cases.length}`} l="اتعتمد" tone={left.length ? "warn" : "ok"} />
        <Kpi v={pctOf(compliance(appr))} l="نسبة الالتزام (المعتمد)" s={`غير قابل للتحقق: ${appr.nv}`} />
      </div>
      <div className="card">
        <Table wide heads={["الحالة", "الخدمة", "المنفذ", "تاريخ التنفيذ", "سبب الاختيار", "المقترح", "الوضع", ""]}>
          {s.cases.map((c) => {
            const t = emptyTally();
            let empty = 0;
            for (const r of c.results) { const v = r.verdict ?? r.proposed; if (v) addTo(t, v); else empty++; }
            return (
              <tr key={c.id}>
                <td><CaseLink code={c.caseCode} /></td>
                <td>{c.serviceName}<span className="cell-sub">{c.serviceGroup}</span></td>
                <td>{names.name(c.staffId)}</td>
                <td className="num">{fmtDate(c.executedAt)}</td>
                <td><Badge tone={c.reason === "random" ? "" : "warn"}>{REASON_LABELS[c.reason] ?? c.reason}</Badge><span className="cell-sub">{c.reasonNote}</span></td>
                <td><div className="qa-chips">
                  {(["ok", "partial", "fail", "nv", "na"] as const).filter((k) => t[k]).map((k) => <Badge key={k} tone={VERDICT_TONE[k]}>{VERDICT_LABELS[k]} {t[k]}</Badge>)}
                  {empty > 0 && <Badge>للمراجع {empty}</Badge>}
                </div></td>
                <td>{c.approvedAt ? <Badge tone="ok">معتمد</Badge> : <Badge tone="warn">لسه</Badge>}{c.staffIds.includes(u.id) && !c.approvedAt && <span className="cell-sub">إنت شاركت في التنفيذ</span>}</td>
                <td><Link className="btn small secondary" href={`/quality/samples/${s.id}/${c.id}`}>{c.approvedAt ? "عرض" : "مراجعة"}</Link></td>
              </tr>
            );
          })}
        </Table>
      </div>
      <div className="grid2">
        <div className="card">
          <h2>التغطية لكل موظف</h2>
          <Table heads={["الموظف", "العمليات", "اتراجعت", "التغطية"]}>
            {Object.entries(cov.byStaff ?? {}).sort((a, b) => b[1].total - a[1].total).map(([k, v]) => (
              <tr key={k}><td>{k ? names.name(k) : "—"}</td><td className="num">{v.total}</td><td className="num">{v.reviewed}</td><td className="num">{pct(v.reviewed, v.total)}</td></tr>
            ))}
          </Table>
        </div>
        <div className="card">
          <h2>التغطية لكل خدمة</h2>
          <Table heads={["الخدمة", "العمليات", "اتراجعت", "التغطية"]}>
            {Object.entries(cov.byService ?? {}).sort((a, b) => b[1].total - a[1].total).map(([k, v]) => (
              <tr key={k}><td>{k}</td><td className="num">{v.total}</td><td className="num">{v.reviewed}</td><td className="num">{pct(v.reviewed, v.total)}</td></tr>
            ))}
          </Table>
        </div>
      </div>
    </>
  );
}
