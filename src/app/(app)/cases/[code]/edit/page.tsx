import { notFound } from "next/navigation";
import Link from "next/link";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { updateCase } from "@/actions/cases";
import { ActionForm, Submit } from "@/components/forms";
import { CaseFields, RecvFields } from "@/components/CaseFields";
import { recvMethodsMap } from "@/lib/recv-methods";
import { Badge, PageHead } from "@/components/ui";
import { addMonths, currentMonth, fmtMonth } from "@/lib/months";
import { recvMissing } from "@/lib/recv";
import { can } from "@/lib/perms";

export default async function EditCasePage({ params }: { params: Promise<{ code: string }> }) {
  const u = await requirePageUser({ perm: "case" });
  const code = decodeURIComponent((await params).code);
  const c = await prisma.case.findUnique({ where: { code } });
  if (!c) notFound();
  // الخدمات الشغالة (أو اللي خلصت قريب) — كل واحدة ليها بيانات استلامها
  const inc = { service: { select: { name: true, kind: true } }, decision: { select: { no: true } } } as const;
  const live = await prisma.decisionLine.findMany({
    where: { caseCode: code, status: "active", stoppedAt: null, decision: { status: "active" }, endMonth: { gte: addMonths(currentMonth(), -2) } },
    include: inc, orderBy: [{ startMonth: "desc" }],
  });
  // مفيش خدمات شغالة: آخر الخدمات المسجلة (عشان لو اتجددت تاخد البيانات الصح)
  const lines = live.length ? live : await prisma.decisionLine.findMany({ where: { caseCode: code }, include: inc, orderBy: [{ endMonth: "desc" }], take: 3 });
  const methodsMap = await recvMethodsMap();
  return (
    <>
      <PageHead title={`تعديل بيانات ${c.name}`} sub="كل تعديل يُحفظ في سجل التعديلات بالقيمة القديمة والجديدة واسمك ووقت التعديل. لا يؤثر على العمليات السابقة.">
        <Link className="btn secondary" href={`/cases/${encodeURIComponent(code)}`}>رجوع لملف الحالة</Link>
      </PageHead>
      <ActionForm action={updateCase}>
        <input type="hidden" name="code" value={code} />
        <div className="card"><CaseFields c={c} /></div>
        <div className="card">
          <div className="card-title"><h2>بيانات الاستلام لكل خدمة</h2><span className="muted">كل خدمة ليها مستلم وطريقة استلام وإقامة ومدة خاصة بيها</span></div>
          {lines.length === 0 && <p className="muted">مفيش خدمات مسجلة للحالة دي.</p>}
          {!live.length && lines.length > 0 && <p className="muted">مفيش خدمات شغالة — دي آخر الخدمات المسجلة.</p>}
          {lines.map((l) => {
            const miss = recvMissing({ phone: c.phone, ...l }, l.service.kind);
            return (
              <fieldset key={l.id} className="recv-line">
                <legend>{l.service.name}{l.beneficiary && ` · ${l.beneficiary}`} <span className="muted">· قرار {l.decision.no} · {fmtMonth(l.startMonth)} ← {fmtMonth(l.endMonth)}</span> {miss.length ? <Badge tone="warn">ناقص: {miss.join("، ")}</Badge> : <Badge tone="ok">مكتملة</Badge>}</legend>
                <input type="hidden" name="recvLines" value={l.id} />
                <RecvFields v={l} prefix={`r_${l.id}_`} kind={l.service.kind} methods={methodsMap.get(l.serviceId)} />
                {can(u, "decision") ? (
                  <div className="line-dates">
                    <label className="field"><span>من شهر</span><input type="month" name={`d_${l.id}_start`} defaultValue={l.startMonth} /></label>
                    <label className="field"><span>إلى شهر</span><input type="month" name={`d_${l.id}_end`} defaultValue={l.endMonth} /></label>
                    <label className="field"><span>مدة القرار (شهر)</span><input type="number" min={0} name={`d_${l.id}_months`} defaultValue={l.months} /></label>
                    <label className="field grow"><span>سبب تعديل المدة (مطلوب لو اتغيرت)</span><input name={`d_${l.id}_reason`} placeholder="مثال: خطأ في إدخال تاريخ البداية" /></label>
                  </div>
                ) : <p className="muted">المدة: {fmtMonth(l.startMonth)} ← {fmtMonth(l.endMonth)} · {l.months} شهر (تعديلها لصلاحية «تسجيل القرارات»)</p>}
              </fieldset>
            );
          })}
        </div>
        <div><Submit>حفظ التعديلات</Submit></div>
      </ActionForm>
    </>
  );
}
