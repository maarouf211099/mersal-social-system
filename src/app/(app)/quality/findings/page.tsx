import Link from "next/link";
import type { Prisma, QaFindingStatus, QaSeverity } from "@prisma/client";
import { requirePageUser } from "@/lib/auth";
import { can } from "@/lib/perms";
import { prisma } from "@/lib/prisma";
import { userNames } from "@/lib/users";
import { fmtDate, fmtTs } from "@/lib/format";
import { todayISO } from "@/lib/months";
import { one, qs, type SP } from "@/lib/page";
import { FINDING_STATUSES, FINDING_STATUS_LABELS, OPEN_FINDING, SEVERITIES, SEVERITY_LABELS, SEV_TONE, SOURCE_LABELS } from "@/lib/qa/const";
import { addFinding } from "@/actions/quality";
import { Badge, CaseLink, PageHead, Table } from "@/components/ui";
import { ActionForm, Submit } from "@/components/forms";
import { QaNav } from "../nav";

export default async function FindingsPage({ searchParams }: { searchParams: SP }) {
  const u = await requirePageUser();
  const sp = await searchParams;
  const st = one(sp.status), sev = one(sp.sev), staff = one(sp.staff), item = one(sp.item).trim(), q = one(sp.q).trim();
  const today = new Date(`${todayISO()}T00:00:00Z`);
  const where: Prisma.QaFindingWhereInput = {
    ...(st === "open" || !st ? { status: { in: OPEN_FINDING } } : st === "all" ? {} : st === "late" ? { status: { in: OPEN_FINDING }, targetDate: { lt: today } } : st === "objection" ? { objection: { not: "" }, objectionDecision: "" } : { status: st as QaFindingStatus }),
    ...(sev ? { severity: sev as QaSeverity } : {}), ...(staff ? { staffId: staff } : {}), ...(item ? { itemCode: item } : {}), ...(q ? { caseCode: { contains: q } } : {}),
  };
  const [rows, names] = await Promise.all([prisma.qaFinding.findMany({ where, orderBy: [{ no: "desc" }], take: 500 }), userNames()]);
  return (
    <>
      <PageHead title="الملاحظات والإجراءات التصحيحية" sub="الملاحظات بتتسجل بعد اعتماد المراجع بس. «غير مطابق» بخطورة البند، و«غير قابل للتحقق» قصور توثيق بسيطة. مينفعش تتقفل من غير نتيجة إعادة المراجعة، وتعديل المغلقة محتاج سبب." />
      <QaNav current="findings" />
      <div className="card">
        <form className="toolbar" action="/quality/findings">
          <label className="field"><span>الحالة</span>
            <select name="status" defaultValue={st || "open"}>
              <option value="open">المفتوحة</option><option value="late">متأخرة عن الموعد</option><option value="objection">عليها اعتراض</option><option value="all">الكل</option>
              {FINDING_STATUSES.map((s) => <option key={s} value={s}>{FINDING_STATUS_LABELS[s]}</option>)}
            </select>
          </label>
          <label className="field"><span>الخطورة</span><select name="sev" defaultValue={sev}><option value="">الكل</option>{SEVERITIES.map((s) => <option key={s} value={s}>{SEVERITY_LABELS[s]}</option>)}</select></label>
          <label className="field"><span>الموظف</span><select name="staff" defaultValue={staff}><option value="">الكل</option>{names.active.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          <label className="field"><span>البند</span><input name="item" defaultValue={item} placeholder="ك-06" /></label>
          <label className="field"><span>كود الحالة</span><input name="q" defaultValue={q} /></label>
          <div className="auto"><button className="btn secondary">عرض</button></div>
          <span className="spacer" /><span className="muted"><b>{rows.length}</b> ملاحظة</span>
        </form>
        <Table wide heads={["#", "الحالة", "البند", "الوصف", "الخطورة", "الوضع", "الموظف", "المسؤول / الموعد", "المصدر"]} empty="مفيش ملاحظات هنا.">
          {rows.map((f) => {
            const late = f.targetDate && OPEN_FINDING.includes(f.status) && f.targetDate < today;
            return (
              <tr key={f.id}>
                <td><Link className="strong" href={`/quality/findings/${f.id}`}>#{f.no}</Link></td>
                <td><CaseLink code={f.caseCode} /></td>
                <td className="num nowrap">{f.itemCode}<span className="cell-sub">{f.itemRef}</span></td>
                <td style={{ maxWidth: 360 }}>{f.description}</td>
                <td><Badge tone={SEV_TONE[f.severity]}>{SEVERITY_LABELS[f.severity]}</Badge></td>
                <td>{f.voided ? <Badge>اعتراض مقبول</Badge> : <Badge tone={f.status === "closed" ? "ok" : f.status === "recurring" ? "bad" : "warn"}>{FINDING_STATUS_LABELS[f.status]}</Badge>}{f.objection && !f.objectionDecision && <span className="cell-sub"><Badge tone="bad">اعتراض</Badge></span>}</td>
                <td>{names.name(f.staffId)}</td>
                <td className="nowrap">{names.name(f.ownerId)}<span className={`cell-sub${late ? " text-bad" : ""}`}>{f.targetDate ? fmtDate(f.targetDate) : "—"}{late ? " · متأخرة" : ""}</span></td>
                <td>{SOURCE_LABELS[f.source] ?? f.source}<span className="cell-sub">{fmtTs(f.createdAt)}</span></td>
              </tr>
            );
          })}
        </Table>
        <p className="muted"><a href={`/api/quality/export${qs({ kind: "findings", status: st || "open", sev, staff, item })}`} download>تصدير Excel</a></p>
      </div>
      {can(u, "qa") && (
        <details className="card">
          <summary><b>ملاحظة يدوية</b></summary>
          <ActionForm action={addFinding} className="toolbar" resetOnOk>
            <label className="field"><span>كود الحالة</span><input name="caseCode" required /></label>
            <label className="field"><span>البند</span><input name="itemCode" required placeholder="ك-05" /></label>
            <label className="field grow"><span>الوصف</span><input name="description" required /></label>
            <label className="field"><span>الخطورة</span><select name="severity" defaultValue="major">{SEVERITIES.map((s) => <option key={s} value={s}>{SEVERITY_LABELS[s]}</option>)}</select></label>
            <label className="field"><span>الموظف</span><select name="staffId"><option value="">—</option>{names.active.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
            <div className="auto"><Submit>تسجيل</Submit></div>
          </ActionForm>
        </details>
      )}
    </>
  );
}
