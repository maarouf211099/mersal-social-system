import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/auth";
import { can } from "@/lib/perms";
import { prisma } from "@/lib/prisma";
import { userNames } from "@/lib/users";
import { fmtDate, fmtTs, isoDate } from "@/lib/format";
import { FINDING_STATUSES, FINDING_STATUS_LABELS, SEVERITIES, SEVERITY_LABELS, SOURCE_LABELS } from "@/lib/qa/const";
import { decideObjection, updateFinding } from "@/actions/quality";
import { Badge, CaseLink, PageHead, Table } from "@/components/ui";
import { ActionForm, Submit } from "@/components/forms";
import { QaNav } from "../../nav";

type Change = { label: string; old: string; new: string };

export default async function FindingPage({ params }: { params: Promise<{ id: string }> }) {
  const u = await requirePageUser();
  const { id } = await params;
  const f = await prisma.qaFinding.findUnique({ where: { id } });
  if (!f) notFound();
  const [names, log, repeatOf, sample] = await Promise.all([
    userNames(),
    prisma.auditLog.findMany({ where: { action: { startsWith: "qa_" }, meta: { path: ["no"], equals: f.no } }, orderBy: { id: "asc" } }),
    f.repeatOfId ? prisma.qaFinding.findUnique({ where: { id: f.repeatOfId }, select: { id: true, no: true } }) : null,
    f.sampleId ? prisma.qaSample.findUnique({ where: { id: f.sampleId }, select: { id: true, no: true } }) : null,
  ]);
  const reviewer = can(u, "qa");
  const owner = f.ownerId === u.id;
  const closed = f.status === "closed";
  return (
    <>
      <PageHead title={`ملاحظة #${f.no}`} sub={<>{f.itemCode}{f.itemRef && ` · ${f.itemRef}`} · {SOURCE_LABELS[f.source]}{sample && <> · عينة <Link href={`/quality/samples/${sample.id}`}>#{sample.no}</Link></>}{repeatOf && <> · متكررة من <Link href={`/quality/findings/${repeatOf.id}`}>#{repeatOf.no}</Link></>}</>}>
        <CaseLink code={f.caseCode} />
      </PageHead>
      <QaNav current="findings" />
      <div className="card">
        <dl className="ckv">
          <dt>الوصف</dt><dd>{f.description}</dd>
          <dt>الخطورة</dt><dd>{SEVERITY_LABELS[f.severity]}</dd>
          <dt>الوضع</dt><dd>{f.voided ? <Badge>اعتراض مقبول — برا الحساب</Badge> : <Badge tone={closed ? "ok" : "warn"}>{FINDING_STATUS_LABELS[f.status]}</Badge>}{f.closedAt && <> · اتقفلت {fmtTs(f.closedAt)}</>}</dd>
          <dt>الموظف</dt><dd>{names.name(f.staffId)}</dd>
          <dt>اتسجلت</dt><dd>{fmtTs(f.createdAt)} · {names.name(f.createdById)}</dd>
          {f.objection && <><dt>اعتراض الموظف</dt><dd>{f.objection} <span className="muted">({fmtTs(f.objectionAt)})</span>{f.objectionDecision && <> — <b>{f.objectionDecision === "accepted" ? "اتقبل" : "اترفض"}</b>: {f.objectionNote} ({names.name(f.objectionById)})</>}</dd></>}
        </dl>
      </div>
      {reviewer && f.objection && !f.objectionDecision && (
        <div className="card">
          <h2>القرار في الاعتراض</h2>
          <ActionForm action={decideObjection} className="toolbar">
            <input type="hidden" name="id" value={f.id} />
            <label className="field"><span>القرار</span><select name="decision" required defaultValue=""><option value="" disabled>اختار</option><option value="accepted">قبول (الملاحظة تتلغي)</option><option value="rejected">رفض</option></select></label>
            <label className="field grow"><span>السبب</span><input name="objectionNote" required /></label>
            <div className="auto"><Submit>حفظ القرار</Submit></div>
          </ActionForm>
        </div>
      )}
      {(reviewer || owner) && !f.voided && (
        <div className="card">
          <h2>الإجراء التصحيحي</h2>
          <ActionForm action={updateFinding} className="stack">
            <input type="hidden" name="id" value={f.id} />
            <div className="row">
              <label className="field"><span>الحالة</span>
                <select name="status" defaultValue={f.status}>{FINDING_STATUSES.filter((s) => reviewer || !["closed", "new", "recurring"].includes(s) || s === f.status).map((s) => <option key={s} value={s}>{FINDING_STATUS_LABELS[s]}</option>)}</select>
              </label>
              {reviewer && <label className="field"><span>المسؤول</span><select name="ownerId" defaultValue={f.ownerId ?? ""}><option value="">—</option>{names.active.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>}
              {reviewer && <label className="field"><span>الموعد المستهدف</span><input type="date" name="targetDate" defaultValue={isoDate(f.targetDate)} /></label>}
              {reviewer && <label className="field"><span>الخطورة</span><select name="severity" defaultValue={f.severity}>{SEVERITIES.map((s) => <option key={s} value={s}>{SEVERITY_LABELS[s]}</option>)}</select></label>}
            </div>
            <label className="field"><span>السبب الجذري</span><textarea name="rootCause" defaultValue={f.rootCause} rows={2} /></label>
            <label className="field"><span>الإجراء التصحيحي</span><textarea name="corrective" defaultValue={f.corrective} rows={2} /></label>
            <label className="field"><span>الإجراء الوقائي</span><textarea name="preventive" defaultValue={f.preventive} rows={2} /></label>
            {reviewer && (
              <div className="row">
                <label className="field"><span>نتيجة إعادة المراجعة</span><input name="rereviewResult" defaultValue={f.rereviewResult} /></label>
                <label className="field"><span>مدى الفاعلية</span><select name="effectiveness" defaultValue={f.effectiveness}><option value="">—</option><option>فعّال</option><option>فعّال جزئيًا</option><option>غير فعّال</option></select></label>
              </div>
            )}
            {closed && <label className="field"><span>سبب تعديل ملاحظة مغلقة (إجباري)</span><input name="editReason" /></label>}
            <div><Submit>حفظ</Submit></div>
          </ActionForm>
        </div>
      )}
      {!reviewer && !owner && (
        <div className="card">
          <dl className="ckv">
            <dt>السبب الجذري</dt><dd>{f.rootCause || "—"}</dd><dt>الإجراء التصحيحي</dt><dd>{f.corrective || "—"}</dd><dt>الإجراء الوقائي</dt><dd>{f.preventive || "—"}</dd>
            <dt>المسؤول</dt><dd>{names.name(f.ownerId)}</dd><dt>الموعد</dt><dd>{fmtDate(f.targetDate)}</dd><dt>إعادة المراجعة</dt><dd>{f.rereviewResult || "—"}</dd>
          </dl>
        </div>
      )}
      <div className="card">
        <h2>السجل</h2>
        <Table heads={["الوقت", "مين", "إيه اللي حصل"]} empty="مفيش سجل.">
          {log.map((l) => {
            const m = (l.meta ?? {}) as { changes?: Change[]; reason?: string; decision?: string; objection?: string; note?: string };
            return (
              <tr key={String(l.id)}>
                <td className="num nowrap">{fmtTs(l.createdAt)}</td>
                <td>{names.name(l.userId)}</td>
                <td>{l.action === "qa_finding_edit" ? <>{(m.changes ?? []).map((c, i) => <div key={i}><b>{c.label}</b>: {c.old || "—"} ← {c.new || "—"}</div>)}{m.reason && <div className="muted">السبب: {m.reason}</div>}</>
                  : l.action === "qa_objection" ? <>اعتراض: {m.objection}</> : l.action === "qa_objection_decision" ? <>قرار الاعتراض: {m.decision === "accepted" ? "قبول" : "رفض"} — {m.note}</> : "اتسجلت الملاحظة"}</td>
              </tr>
            );
          })}
        </Table>
      </div>
    </>
  );
}
