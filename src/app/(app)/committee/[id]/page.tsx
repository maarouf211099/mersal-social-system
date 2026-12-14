import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/auth";
import { can } from "@/lib/perms";
import { prisma } from "@/lib/prisma";
import { userNames } from "@/lib/users";
import { fmtMonth } from "@/lib/months";
import { fmtDate, fmtTs, money } from "@/lib/format";
import { STATUS_LABELS, cleanSnap, daysSince, dueMonth, lineText, snapOf, type Snapshot } from "@/lib/committee";
import { planOf } from "@/lib/committee-plan";
import { confirmCommittee, handleSourceChange, requestCorrection, setResponsible } from "@/actions/committee";
import { Badge, CaseLink, PageHead, Table } from "@/components/ui";
import { ActionForm, Submit } from "@/components/forms";
import { RecvFields } from "@/components/CaseFields";

const EVENT_LABELS: Record<string, string> = {
  committee_pulled: "اتسحب من مرسال", committee_updated: "اتسحبت نسخة معدّلة", committee_cancelled: "اتلغى في مرسال",
  committee_source_changed: "اتعدّل في المصدر بعد التأكيد", committee_confirmed: "اتأكد", committee_correction: "طلب تصحيح للجنة",
  committee_change_handled: "تم التعامل مع تعديل المصدر", committee_responsible: "تغيير المسؤول",
};

/** خانات اللجنة للقراءة بس (مفيش ولا خانة منهم في الفورم) */
function SnapView({ s }: { s: Snapshot }) {
  return (
    <dl className="ckv">
      <div><dt>الحالة</dt><dd>{s.caseCode} — {s.caseName || "—"}</dd></div>
      <div><dt>تاريخ القرار</dt><dd className="num">{s.decisionDate ?? "—"}</dd></div>
      <div><dt>نوع اللجنة</dt><dd>{s.committeeType || "—"}</dd></div>
      <div><dt>الوضع العام</dt><dd>{s.generalStatus || "—"}</dd></div>
      <div><dt>الخدمات</dt><dd>{s.lines.length ? s.lines.map((l, i) => <div key={i}>{lineText(l)}</div>) : "—"}</dd></div>
      <div><dt>نص القرار</dt><dd className="pre">{s.decisionText || "—"}</dd></div>
      {s.deleted && <div><dt>في مرسال</dt><dd><Badge tone="bad">اتمسح</Badge></dd></div>}
    </dl>
  );
}

export default async function CommitteeDecisionPage({ params }: { params: Promise<{ id: string }> }) {
  const u = await requirePageUser();
  const { id } = await params;
  const cd = await prisma.committeeDecision.findUnique({ where: { id } });
  if (!cd) notFound();
  const [plan, names, events, decision] = await Promise.all([
    cd.status === "pending" || cd.status === "correction" ? planOf(cd) : Promise.resolve(null),
    userNames(),
    prisma.auditLog.findMany({ where: { action: { startsWith: "committee_" }, meta: { path: ["ref"], equals: cd.committeeRef } }, orderBy: { createdAt: "desc" }, take: 50 }),
    cd.decisionId ? prisma.decision.findUnique({ where: { id: cd.decisionId }, select: { id: true, no: true, status: true } }) : Promise.resolve(null),
  ]);
  const editable = can(u, "decision");
  const now = snapOf(cd);
  const due = dueMonth(cd.decisionDate);
  const days = daysSince(cd.decisionDate);
  const respSelect = (def: string) => (
    <label className="field"><span>المسؤول *</span>
      <select name="responsible" defaultValue={def} required>
        {names.active.map((x) => <option key={x.id} value={x.id}>{x.name}{x.team ? ` — ${x.team}` : ""}</option>)}
      </select>
    </label>
  );
  return (
    <>
      <PageHead title={`قرار لجنة #${cd.committeeRef}`} sub={<>من مرسال الأونلاين · آخر نسخة اتسحبت <span className="num">{fmtTs(cd.pulledAt)}</span> (إصدار المصدر <span className="num">{cd.sourceVersion}</span>)</>}>
        <Link className="btn secondary small" href="/committee">رجوع للقايمة</Link>
      </PageHead>
      <div className="card stack">
        <div className="inline">
          <Badge tone={cd.status === "confirmed" ? "ok" : cd.status === "pending" ? "warn" : cd.status === "cancelled" ? "" : "bad"}>{STATUS_LABELS[cd.status]}</Badge>
          <CaseLink code={cd.caseCode} name={cd.caseName} />
          {days != null && <span className="muted">من صدوره: <b>{days}</b> يوم</span>}
          {due && <span className="muted">شهر التنفيذ المستحق: <b>{fmtMonth(due)}</b></span>}
          {decision && <span>القرار في السيستم: <Link href={`/decisions/${decision.id}`}>{decision.no}</Link></span>}
        </div>
        {cd.status !== "source_changed" && <SnapView s={now} />}
      </div>

      {plan && (
        <div className="card stack">
          <h3 className="section-title"><span>الخدمات زي ما اللجنة قررت (للقراءة بس)</span></h3>
          {plan.problems.length > 0 && <div className="alert bad" role="alert">{plan.problems.map((p, i) => <div key={i}>{p}</div>)}</div>}
          <Table heads={["الخدمة", "الإجراء", "القيمة", "الكمية", "المدة", "التنفيذ", "ملاحظة"]}>
            {plan.lines.map((l) => (
              <tr key={l.i}>
                <td>{l.service}{!l.svc && <span className="cell-sub"><Badge tone="bad">مش موجودة في السيستم</Badge></span>}{l.overlap && <span className="cell-sub"><Badge tone="warn">{l.overlap}</Badge></span>}</td>
                <td>{l.action === "exclude" ? <Badge tone="bad">استبعاد</Badge> : "صرف"}</td>
                <td className="num">{l.amount != null ? money(l.amount) : "—"}</td>
                <td className="num">{l.qty ?? "—"}</td>
                <td>{l.months === 0 ? "مرة واحدة" : `${l.months} شهر`}</td>
                <td className="nowrap">{l.action === "exclude" ? <>بتقف من {plan.due ? fmtMonth(plan.due) : "—"}</> : l.start ? <>{fmtMonth(l.start)}{l.end !== l.start && <> ← {fmtMonth(l.end!)}</>}</> : "—"}</td>
                <td>{l.note || "—"}</td>
              </tr>
            ))}
          </Table>
        </div>
      )}

      {cd.status === "pending" && plan && editable && (
        <ActionForm action={confirmCommittee}>
          <div className="card stack">
            <h3 className="section-title"><span>البيانات التشغيلية (إنتي بتكمّليها)</span></h3>
            <input type="hidden" name="id" value={cd.id} />
            <input type="hidden" name="ver" value={cd.sourceVersion} />
            {plan.lines.filter((l) => l.action === "grant").map((l) => (
              <fieldset key={l.i} className="line-box stack-sm">
                <legend>بيانات الاستلام — {l.service}</legend>
                <RecvFields v={l.recv ?? undefined} prefix={`r${l.i}_`} />
              </fieldset>
            ))}
            <div className="fgrid">{respSelect(u.id)}</div>
            {plan.lines.some((l) => l.overlap) && can(u, "decision.override") && (
              <label className="check"><input type="checkbox" name="override" value="1" /> اعتماد التداخل مع القرار الساري (مشرف)</label>
            )}
            <div className="inline"><Submit disabled={plan.problems.length > 0} pendingText="جارٍ التأكيد…">تأكيد</Submit></div>
          </div>
        </ActionForm>
      )}
      {cd.status === "pending" && editable && (
        <ActionForm action={requestCorrection}>
          <div className="card stack">
            <h3 className="section-title"><span>فيه غلط في القرار؟</span></h3>
            <input type="hidden" name="id" value={cd.id} />
            <label className="field"><span>سبب طلب التصحيح *</span><textarea name="reason" required placeholder="مثلاً: القيمة مش مطابقة للبحث / الخدمة غلط / المدة ناقصة" /></label>
            <div className="inline"><Submit className="btn danger">طلب تصحيح للجنة</Submit></div>
          </div>
        </ActionForm>
      )}
      {cd.status === "correction" && (
        <div className="alert warn">طلب تصحيح للجنة ({names.name(cd.correctionById)} · <span className="num">{fmtTs(cd.correctionAt)}</span>): <b>{cd.correctionReason}</b> — القرار معلّق لحد ما يتعدّل في مرسال الأونلاين ويتسحب تاني.</div>
      )}

      {cd.status === "source_changed" && (
        <div className="card stack">
          <div className="alert bad">القرار اتعدّل{cd.deleted ? " واتمسح" : ""} في مرسال بعد ما اتأكد (<span className="num">{fmtTs(cd.sourceChangedAt)}</span>). السيستم ماغيّرش التنفيذ — راجعي النسختين وعدّلي القرار {decision && <Link href={`/decisions/${decision.id}`}>{decision.no}</Link>} بنفسك لو محتاج.</div>
          <div className="cmp">
            <div><h3 className="section-title"><span>النسخة اللي اتأكدت</span></h3><SnapView s={cleanSnap(cd.confirmedSnapshot)} /></div>
            <div><h3 className="section-title"><span>النسخة الجديدة في مرسال</span></h3><SnapView s={now} /></div>
          </div>
          {editable && (
            <ActionForm action={handleSourceChange}>
              <input type="hidden" name="id" value={cd.id} />
              <input type="hidden" name="ver" value={cd.sourceVersion} />
              <label className="field"><span>إيه اللي اتعمل في التنفيذ؟ *</span><textarea name="note" required placeholder="مثلاً: عدّلت القيمة في القرار ق-12 من شهر … / أوقفت الخدمة / مش محتاج تغيير لأن …" /></label>
              <div className="inline"><Submit>تم التعامل — اعتماد النسخة الجديدة</Submit></div>
            </ActionForm>
          )}
        </div>
      )}

      {(cd.status === "confirmed" || cd.status === "source_changed") && (
        <div className="card stack">
          <div className="muted">اتأكد بواسطة <b>{names.name(cd.confirmedById)}</b> · <span className="num">{fmtTs(cd.confirmedAt)}</span> · المسؤول: <b>{names.name(cd.responsibleId)}</b>
            {cd.changeHandledAt && <> · آخر تعديل في المصدر اتعامل معاه {names.name(cd.changeHandledById)} (<span className="num">{fmtTs(cd.changeHandledAt)}</span>): {cd.changeNote}</>}</div>
          {editable && (
            <ActionForm action={setResponsible} className="toolbar">
              <input type="hidden" name="id" value={cd.id} />
              {respSelect(cd.responsibleId ?? u.id)}
              <div className="auto"><Submit className="btn secondary">تغيير المسؤول</Submit></div>
            </ActionForm>
          )}
        </div>
      )}

      <div className="card">
        <h3 className="section-title"><span>سجل القرار</span></h3>
        <Table heads={["الوقت", "الحدث", "مين", "تفاصيل"]} empty="مفيش أحداث.">
          {events.map((e) => {
            const m = (e.meta ?? {}) as Record<string, unknown>;
            return (
              <tr key={String(e.id)}>
                <td className="nowrap num">{fmtTs(e.createdAt)}</td>
                <td>{EVENT_LABELS[e.action] ?? e.action}</td>
                <td>{e.userId ? names.name(e.userId) : "السيستم"}</td>
                <td className="muted">{[m.reason, m.note, m.decision && `القرار ${m.decision}`, m.version && `إصدار ${m.version}`].filter(Boolean).join(" · ")}</td>
              </tr>
            );
          })}
        </Table>
      </div>
    </>
  );
}
