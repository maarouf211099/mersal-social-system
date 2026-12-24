import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/perms";
import { userNames } from "@/lib/users";
import { REFUND_TYPE_LABELS, SETTLEMENT_LABELS } from "@/lib/constants";
import { fmtMonth } from "@/lib/months";
import { fmtTs, money } from "@/lib/format";
import { monthOf, monthOpts, one, qs, type SP } from "@/lib/page";
import { getRefundCfg } from "@/lib/refund-cfg-db";
import { PART_LABELS } from "@/lib/refund-cfg";
import type { RRow } from "@/lib/refunds";
import { applyRefundReport, discardRefundReport, setRefundAction, uploadRefundReport } from "@/actions/refunds";
import { Badge, CaseLink, Kpi, PageHead, Table } from "@/components/ui";
import { AutoSubmitSelect, MonthSelect } from "@/components/client";
import { ActionForm, Submit } from "@/components/forms";
import { Icon } from "@/components/icons";

export default async function RefundsPage({ searchParams }: { searchParams: SP }) {
  const u = await requirePageUser();
  const sp = await searchParams;
  const m = monthOf(sp), q = one(sp.q).trim(), settle = one(sp.settle), all = one(sp.all) === "1";
  const fr = one(sp.reason), fs = one(sp.staff), fa = one(sp.action), fsv = one(sp.svc), reportId = one(sp.report);
  const cfg = await getRefundCfg();
  const where: Prisma.RefundWhereInput = {
    ...(all ? {} : { month: m }), ...(settle ? { settlement: settle as "pending" | "settled" } : {}),
    ...(q ? { OR: [{ caseCode: { contains: q } }, { ref: { contains: q } }] } : {}),
    ...(fr ? (fr.startsWith("t:") ? { reason: fr.slice(2) } : { reasonKey: fr }) : {}),
    ...(fs ? { staffId: fs } : {}),
    ...(fa ? (fa === "__none" ? { actionKey: "" } : { actionKey: fa }) : {}),
    ...(fsv ? { entitlement: { line: { serviceId: fsv } } } : {}),
  };
  const [rows, monthRows, transferred, pendingAll, names, services, reports, report, repeats] = await Promise.all([
    prisma.refund.findMany({ where, orderBy: { createdAt: "desc" }, take: 500, include: { entitlement: { include: { case: { select: { name: true } }, line: { include: { service: true } } } } } }),
    prisma.refund.findMany({ where: { month: m } }),
    prisma.transfer.aggregate({ where: { entitlement: { month: m } }, _sum: { amount: true } }),
    prisma.refund.count({ where: { settlement: "pending" } }),
    userNames(),
    prisma.service.findMany({ orderBy: { sort: "asc" }, select: { id: true, name: true } }),
    prisma.refundReport.findMany({ where: { month: m, status: { not: "discarded" } }, orderBy: { createdAt: "desc" }, take: 20 }),
    reportId ? prisma.refundReport.findUnique({ where: { id: reportId } }) : Promise.resolve(null),
    prisma.refundRepeat.findMany({ where: { status: "pending" }, select: { caseCode: true, serviceId: true } }),
  ]);
  const findings = await prisma.qaFinding.findMany({ where: { id: { in: rows.map((r) => r.findingId).filter((x): x is string => !!x) } }, select: { id: true, voided: true, no: true } });
  const fnd = new Map(findings.map((x) => [x.id, x]));
  const held = new Set(repeats.map((r) => `${r.caseCode}|${r.serviceId}`));
  const refunded = monthRows.reduce((s, r) => s + Number(r.amount), 0);
  const tr = Number(transferred._sum.amount ?? 0);
  const reasonLabel = (r: { reasonKey: string; reason: string }) => cfg.reasons.find((x) => x.key === r.reasonKey)?.label ?? r.reason;
  const actionLabel = (k: string) => (k ? cfg.actions.find((a) => a.key === k)?.label ?? k : "");
  const oldReasons = [...new Set(monthRows.filter((r) => !r.reasonKey).map((r) => r.reason).filter(Boolean))];
  const staffIds = [...new Set(monthRows.map((r) => r.staffId).filter((x): x is string => !!x))];
  const base = { m, q: q || undefined, settle: settle || undefined, all: all ? "1" : undefined };
  const canRefund = can(u, "refund");
  const draft = report && report.status === "draft" ? report : null;
  const drows = draft ? (draft.rows as unknown as RRow[]) : [];
  return (
    <>
      <PageHead title="الاستردادات" sub="ارفعي تقرير الاسترداد للشهر: كل صف بيترابط بالتحويل الأصلي ومرجعه، والنوع (كلي / جزئي) بيتحدد لوحده، والسبب والإجراء بيتنفذوا."><MonthSelect value={m} options={monthOpts(m)} /></PageHead>
      <div className="kpis">
        <Kpi v={money(tr)} l={`المحوّل · ${fmtMonth(m)}`} />
        <Kpi v={money(refunded)} l="المسترد من استحقاقات الشهر" tone={refunded ? "warn" : ""} />
        <Kpi v={money(tr - refunded)} l="صافي المصروف" tone="ok" />
        <Kpi v={monthRows.filter((r) => r.type === "full").length} l="استرداد كلي" />
        <Kpi v={monthRows.filter((r) => r.type === "partial").length} l="استرداد جزئي" />
        <Kpi v={pendingAll} l="معلقة التسوية (كل الشهور)" tone={pendingAll ? "warn" : ""} href="/refunds?all=1&settle=pending" />
      </div>

      {canRefund && !draft && (
        <div className="card stack">
          <div className="card-title"><h2>ارفع تقرير الاسترداد · {fmtMonth(m)}</h2><a className="btn secondary small" href="/api/export/refund-template?format=xlsx"><Icon.download /> تحميل النموذج</a></div>
          <p className="muted">الأعمدة: الكود · المبلغ المسترد · الخدمة المستردة · سبب الاسترداد · الإجراء المتخذ (اختياري — لو فاضي الاسترداد بيفضل «معلق التسوية» لحد ما تختاري). الأسباب والإجراءات من القايمة المعتمدة (في النموذج، وبتتعدل من الإعدادات).</p>
          <ActionForm action={uploadRefundReport} className="toolbar">
            <input type="hidden" name="month" value={m} />
            <label className="field grow"><span>الملف (Excel .xlsx أو CSV)</span><input type="file" name="file" accept=".xlsx,.csv" required /></label>
            <div className="auto"><Submit>رفع ومعاينة</Submit></div>
          </ActionForm>
        </div>
      )}

      {draft && (
        <div className="card stack">
          <div className="card-title"><h2>معاينة «{draft.fileName}» · {fmtMonth(draft.month)}</h2><span className="muted">رفعه {names.name(draft.uploadedById)} · {fmtTs(draft.createdAt)}</span></div>
          <div className="inline">
            <Badge tone="ok">{draft.accepted} صف سليم</Badge>{draft.rejected > 0 && <Badge tone="bad">{draft.rejected} صف فيه مشكلة</Badge>}
            <span className="spacer" />
            {draft.rejected > 0 && <a className="btn secondary small" href={`/api/export/refund-rejected?format=xlsx&id=${draft.id}`}><Icon.download /> تحميل الصفوف المرفوضة</a>}
            {draft.attachmentId && <a className="btn secondary small" href={`/api/files/${draft.attachmentId}`}>الملف الأصلي</a>}
          </div>
          <Table wide heads={["صف", "الكود", "الخدمة", "المصروف", "المسترد", "النوع", "السبب", "الإجراء", "المشكلة"]}>
            {drows.map((r) => {
              const full = r.transferred != null && r.amount != null && (r.refunded ?? 0) + r.amount >= r.transferred - 0.001;
              return (
                <tr key={r.n} className={r.errors.length ? "row-bad" : ""}>
                  <td className="num">{r.n}</td>
                  <td className="nowrap">{r.code}{r.caseName && <span className="cell-sub">{r.caseName}</span>}</td>
                  <td>{r.serviceName ?? r.service}</td>
                  <td>{r.transferred != null ? money(r.transferred) : "—"}</td>
                  <td>{r.amount != null && !Number.isNaN(r.amount) ? money(r.amount) : "—"}</td>
                  <td>{!r.errors.length && <Badge tone={full ? "warn" : "info"}>{full ? "كلي" : "جزئي"}</Badge>}</td>
                  <td>{r.reason || "—"}</td>
                  <td>{r.action || <span className="muted">معلق</span>}</td>
                  <td>{r.errors.length ? <span className="text-bad">{r.errors.join(" · ")}</span> : <span className="muted">سليم</span>}</td>
                </tr>
              );
            })}
          </Table>
          <div className="toolbar">
            {draft.accepted > 0 && (
              <ActionForm action={applyRefundReport} className="inline">
                <input type="hidden" name="id" value={draft.id} />
                <Submit>تأكيد الصفوف السليمة ({draft.accepted})</Submit>
              </ActionForm>
            )}
            <ActionForm action={discardRefundReport} className="inline">
              <input type="hidden" name="id" value={draft.id} />
              <Submit className="btn secondary">إلغاء المعاينة</Submit>
            </ActionForm>
            <Link className="btn secondary" href={`/refunds${qs({ m })}`}>رجوع</Link>
          </div>
        </div>
      )}

      {reports.length > 0 && !draft && (
        <details className="box"><summary>تقارير {fmtMonth(m)} المرفوعة ({reports.length})</summary>
          <Table heads={["الملف", "رفعه", "الوقت", "الوضع", "سليم", "مرفوض", ""]}>
            {reports.map((r) => (
              <tr key={r.id}>
                <td>{r.attachmentId ? <a href={`/api/files/${r.attachmentId}`}>{r.fileName}</a> : r.fileName}</td>
                <td>{names.name(r.uploadedById)}</td><td className="nowrap">{fmtTs(r.createdAt)}</td>
                <td>{r.status === "applied" ? <Badge tone="ok">اتأكد {r.appliedAt ? fmtTs(r.appliedAt) : ""}</Badge> : <Link href={`/refunds${qs({ m, report: r.id })}`}>معاينة</Link>}</td>
                <td>{r.accepted}</td><td>{r.rejected}</td>
                <td>{r.rejected > 0 && <a href={`/api/export/refund-rejected?format=xlsx&id=${r.id}`}>المرفوض</a>}</td>
              </tr>
            ))}
          </Table>
        </details>
      )}

      <form className="toolbar">
        <input type="hidden" name="m" value={m} />
        <label className="field grow"><span>بحث</span><input type="search" name="q" defaultValue={q} placeholder="كود أو مرجع تحويل" /></label>
        <label className="field"><span>التسوية</span><AutoSubmitSelect name="settle" defaultValue={settle}><option value="">الكل</option><option value="pending">معلقة</option><option value="settled">تمت التسوية</option></AutoSubmitSelect></label>
        <label className="field"><span>السبب</span><AutoSubmitSelect name="reason" defaultValue={fr}><option value="">الكل</option>{cfg.reasons.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}{oldReasons.map((r) => <option key={r} value={`t:${r}`}>{r}</option>)}</AutoSubmitSelect></label>
        <label className="field"><span>الموظف</span><AutoSubmitSelect name="staff" defaultValue={fs}><option value="">الكل</option>{(fs && !staffIds.includes(fs) ? [...staffIds, fs] : staffIds).map((id) => <option key={id} value={id}>{names.name(id)}</option>)}</AutoSubmitSelect></label>
        <label className="field"><span>الإجراء</span><AutoSubmitSelect name="action" defaultValue={fa}><option value="">الكل</option><option value="__none">لسه ما اتاخدش إجراء</option>{cfg.actions.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}</AutoSubmitSelect></label>
        <label className="field"><span>الخدمة</span><AutoSubmitSelect name="svc" defaultValue={fsv}><option value="">الكل</option>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</AutoSubmitSelect></label>
        <label className="field"><span>الفترة</span><AutoSubmitSelect name="all" defaultValue={all ? "1" : ""}><option value="">الشهر المختار</option><option value="1">كل الشهور</option></AutoSubmitSelect></label>
        {(q || settle || fr || fs || fa || fsv || all) && <Link className="btn secondary small" href={`/refunds${qs({ m })}`}>مسح الفلاتر</Link>}
      </form>
      <div className="card">
        <Table wide heads={["الكود", "اسم الحالة", "الخدمة", "المصروف", "المسترد", "النوع", "السبب", "الموظف المسؤول", "الإجراء", "التسوية", "مرجع التحويل", ""]} empty="لا توجد استردادات.">
          {rows.map((r) => {
            const f = r.findingId ? fnd.get(r.findingId) : undefined;
            const isHeld = held.has(`${r.caseCode}|${r.entitlement.line.serviceId}`);
            return (
              <tr key={r.id}>
                <td className="nowrap"><CaseLink code={r.caseCode} name="" /><span className="cell-sub"><Link href={`/cycle/${r.entitlementId}`}>{fmtMonth(r.month)}</Link></span></td>
                <td>{r.entitlement.case.name}</td>
                <td>{r.entitlement.line.service.name}</td>
                <td>{money(r.transferAmount)}</td><td>{money(r.amount)}</td>
                <td><Badge tone={r.type === "full" ? "warn" : "info"}>{REFUND_TYPE_LABELS[r.type]}</Badge></td>
                <td>{reasonLabel(r)}<span className="cell-sub">{fmtTs(r.createdAt)} · {names.name(r.userId)}</span></td>
                <td>{r.staffId ? <>{names.name(r.staffId)}<span className="cell-sub">{f?.voided ? <Badge>اعتراض مقبول — الخصم رجع</Badge> : `−${r.points} ${PART_LABELS[r.staffPart] ?? ""}`}</span></> : <span className="muted">—</span>}</td>
                <td>
                  {r.actionKey ? <>{actionLabel(r.actionKey)}{r.compEntitlementId && <span className="cell-sub"><Link href={`/cycle/${r.compEntitlementId}`}>بدل استرداد شهر {fmtMonth(r.month)}</Link></span>}</>
                    : canRefund && !isHeld ? (
                      <ActionForm action={setRefundAction} className="inline" feedbackTop={false}>
                        <input type="hidden" name="id" value={r.id} />
                        <select name="action" defaultValue="" required style={{ width: 140 }} aria-label="الإجراء"><option value="" disabled>اختاري…</option>{cfg.actions.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}</select>
                        <Submit className="btn secondary small" pendingText="…">تنفيذ</Submit>
                      </ActionForm>
                    ) : <span className="muted">—</span>}
                </td>
                <td><Badge tone={r.settlement === "settled" ? "ok" : "warn"}>{SETTLEMENT_LABELS[r.settlement]}</Badge></td>
                <td><span className="num">{r.ref || "—"}</span></td>
                <td>{isHeld && <Link href="/closing?view=refunds"><Badge tone="bad">مرشح للغلق</Badge></Link>}</td>
              </tr>
            );
          })}
        </Table>
      </div>
    </>
  );
}
