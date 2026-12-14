import { requirePageUser } from "@/lib/auth";
import { can } from "@/lib/perms";
import { prisma } from "@/lib/prisma";
import { isoDate } from "@/lib/format";
import { CHECK_LABELS, LEVEL_LABELS, SEVERITIES, SEVERITY_LABELS } from "@/lib/qa/const";
import { ensureMatrix } from "@/lib/qa/matrix";
import { getQaConfig } from "@/lib/qa/config";
import { saveItem } from "@/actions/quality";
import { Badge, PageHead } from "@/components/ui";
import { ActionForm, Submit } from "@/components/forms";
import type { QaItem } from "@prisma/client";
import { QaNav } from "../nav";

function ItemForm({ it, from }: { it?: QaItem; from: string }) {
  return (
    <ActionForm action={saveItem} className="stack">
      {it && <input type="hidden" name="id" value={it.id} />}
      <div className="row">
        <label className="field"><span>الكود</span><input name="code" defaultValue={it?.code} required /></label>
        <label className="field"><span>الخدمة <small>(كفالة · كارت · حفاضات · عيني · غذائي وموسمي · الكل — أكتر من واحدة بـ«،»)</small></span><input name="service" defaultValue={it?.service} /></label>
        <label className="field"><span>المرجع في الإجراء</span><input name="ref" defaultValue={it?.ref} placeholder="بند 4.2" /></label>
        <label className="field"><span>الإصدار</span><input name="version" defaultValue={it?.version ?? "1"} /></label>
      </div>
      <label className="field"><span>السؤال</span><input name="question" defaultValue={it?.question} required /></label>
      <div className="row">
        <label className="field"><span>الوظيفة المسؤولة</span><input name="role" defaultValue={it?.role} /></label>
        <label className="field"><span>دليل التحقق</span><input name="evidence" defaultValue={it?.evidence} /></label>
      </div>
      <div className="row">
        <label className="field"><span>المستوى</span><select name="level" defaultValue={it?.level ?? "quality"}>{Object.entries(LEVEL_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="field"><span>نوع الفحص</span><select name="check" defaultValue={it?.check ?? "auto"}>{Object.entries(CHECK_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
        <label className="field"><span>الخطورة الافتراضية</span><select name="severity" defaultValue={it?.severity ?? "major"}>{SEVERITIES.map((s) => <option key={s} value={s}>{SEVERITY_LABELS[s]}</option>)}</select></label>
        <label className="field"><span>ساري من</span><input type="date" name="validFrom" defaultValue={it ? isoDate(it.validFrom) : from} required /></label>
        <label className="field"><span>إلى</span><input type="date" name="validTo" defaultValue={isoDate(it?.validTo)} /></label>
      </div>
      <div className="row">
        <Submit className="btn secondary">{it ? "حفظ التعديل" : "إضافة البند"}</Submit>
        {it && <Submit name="asNew" value="1" className="btn secondary">حفظ كإصدار جديد من تاريخ «ساري من»</Submit>}
      </div>
    </ActionForm>
  );
}

/** مصفوفة المراجعة — المدير بيعتمدها ويعدّلها، والإصدار الجديد ما بيتطبقش بأثر رجعي */
export default async function MatrixPage() {
  const u = await requirePageUser();
  await ensureMatrix();
  const [items, cfg] = await Promise.all([prisma.qaItem.findMany({ orderBy: [{ sort: "asc" }, { code: "asc" }, { validFrom: "asc" }] }), getQaConfig()]);
  const admin = can(u, "admin");
  const today = new Date();
  return (
    <>
      <PageHead title="مصفوفة المراجعة" sub="لكل بند: الكود والخدمة والمرجع وإصداره والسؤال والوظيفة المسؤولة ودليل التحقق والمستوى ونوع الفحص والخطورة وفترة السريان. البند بيتطبق على العمليات اللي اتنفذت جوه فترة سريانه بس. من مستوى «تنفيذ» بتدخل بنود الحكم على الحالة بس (ك-09، ص-08، ع-07، ر-03)." />
      <QaNav current="matrix" />
      <div className="card">
        <div className="table-wrap wide">
          <table>
            <thead><tr><th>الكود</th><th>الخدمة</th><th>السؤال</th><th>المستوى / الفحص</th><th>الخطورة</th><th>المرجع</th><th>السريان</th></tr></thead>
            <tbody>
              {items.map((it) => {
                const live = it.validFrom <= today && (!it.validTo || it.validTo >= today);
                return (
                  <tr key={it.id} className={live ? undefined : "muted"}>
                    <td className="num strong nowrap">{it.code}</td>
                    <td>{it.service || <Badge tone="warn">مش مربوط</Badge>}</td>
                    <td style={{ minWidth: 280 }}>
                      {it.question}<span className="cell-sub">{it.role}{it.evidence && ` · الدليل: ${it.evidence}`}</span>
                      {admin && <details><summary className="muted">تعديل</summary><ItemForm it={it} from={cfg.effectiveDate} /></details>}
                    </td>
                    <td className="nowrap">{LEVEL_LABELS[it.level]}<span className="cell-sub">{CHECK_LABELS[it.check]}</span></td>
                    <td>{SEVERITY_LABELS[it.severity]}</td>
                    <td className="nowrap">{it.ref || "—"}<span className="cell-sub">إصدار {it.version}</span></td>
                    <td className="num nowrap">{isoDate(it.validFrom)}{it.validTo && <> ← {isoDate(it.validTo)}</>}{!live && <span className="cell-sub">مش ساري</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      {admin && (
        <details className="card">
          <summary><b>بند جديد</b></summary>
          <ItemForm from={cfg.effectiveDate} />
        </details>
      )}
    </>
  );
}
