import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { userNames } from "@/lib/users";
import { fmtDate, fmtTs } from "@/lib/format";
import { FINDING_STATUS_LABELS, SEVERITY_LABELS, SEV_TONE } from "@/lib/qa/const";
import { objectFinding } from "@/actions/quality";
import { Badge, PageHead } from "@/components/ui";
import { ActionForm, Submit } from "@/components/forms";

/** ملاحظات الجودة بتاعتي — الموظف بيشوف ملاحظاته بس ويقدر يعترض، والمراجع بيقرر */
export default async function MyFindings() {
  const u = await requirePageUser();
  const [rows, names] = await Promise.all([prisma.qaFinding.findMany({ where: { staffId: u.id }, orderBy: { no: "desc" }, take: 300 }), userNames()]);
  return (
    <>
      <PageHead title="ملاحظات الجودة بتاعتي" sub="الملاحظات اللي اتسجلت على عمليات إنت نفذتها بعد اعتماد مراجع الجودة. لو شايف إن الملاحظة مش في محلها اكتب اعتراضك والمراجع هيقرر." />
      {!rows.length && <div className="empty">مفيش ملاحظات عليك 👏</div>}
      {rows.map((f) => (
        <div key={f.id} className="card">
          <div className="row" style={{ alignItems: "center" }}>
            <b>#{f.no} · {f.itemCode}</b>
            <span><Badge tone={SEV_TONE[f.severity]}>{SEVERITY_LABELS[f.severity]}</Badge> {f.voided ? <Badge>اعتراض مقبول</Badge> : <Badge tone={f.status === "closed" ? "ok" : "warn"}>{FINDING_STATUS_LABELS[f.status]}</Badge>}</span>
            <span className="muted">الحالة <span className="num">{f.caseCode}</span> · {fmtTs(f.createdAt)}</span>
          </div>
          <p>{f.description}</p>
          {(f.corrective || f.targetDate) && <p className="muted">الإجراء التصحيحي: {f.corrective || "—"} · المسؤول {names.name(f.ownerId)} · الموعد {fmtDate(f.targetDate)}</p>}
          {f.objection ? (
            <p>اعتراضك: {f.objection} — {f.objectionDecision ? <b>{f.objectionDecision === "accepted" ? "اتقبل" : "اترفض"}: {f.objectionNote}</b> : <span className="muted">مستني قرار المراجع</span>}</p>
          ) : f.status !== "closed" && (
            <details>
              <summary className="muted">اعتراض</summary>
              <ActionForm action={objectFinding} className="toolbar">
                <input type="hidden" name="id" value={f.id} />
                <label className="field grow"><span>سبب الاعتراض</span><input name="objection" required minLength={5} /></label>
                <div className="auto"><Submit className="btn secondary">إرسال الاعتراض</Submit></div>
              </ActionForm>
            </details>
          )}
        </div>
      ))}
    </>
  );
}
