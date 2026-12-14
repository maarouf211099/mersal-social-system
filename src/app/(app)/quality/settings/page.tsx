import { requirePageUser } from "@/lib/auth";
import { can } from "@/lib/perms";
import { addMonths, currentMonth, fmtMonth, isMonth } from "@/lib/months";
import { monthOpts, one, type SP } from "@/lib/page";
import { getQaConfig, getQaMonth, integrations, WEEK_DAYS } from "@/lib/qa/config";
import { saveQaConfig, saveQaMonth } from "@/actions/quality";
import { Badge, PageHead } from "@/components/ui";
import { ActionForm, Submit } from "@/components/forms";
import { MonthSelect } from "@/components/client";
import { QaNav } from "../nav";

export default async function QaSettings({ searchParams }: { searchParams: SP }) {
  const u = await requirePageUser();
  const sp = await searchParams;
  const m = isMonth(one(sp.m)) ? one(sp.m) : addMonths(currentMonth(), -1);
  const [cfg, cal] = await Promise.all([getQaConfig(), getQaMonth(m)]);
  const admin = can(u, "admin");
  const ig = integrations();
  return (
    <>
      <PageHead title="إعدادات مراجعة الجودة" sub="المدير بس بيعدّل الإعدادات والمصفوفة." />
      <QaNav current="settings" />
      <div className="card">
        <h2>مصادر البيانات</h2>
        <p>سيستم الخدمات: <Badge tone="ok">مباشر</Badge> · مرسال الأونلاين (قرارات اللجنة): <Badge tone="ok">بالسحب</Badge> ·
          Odoo: {ig.odoo ? <Badge tone="ok">مربوط</Badge> : <Badge tone="warn">مش مربوط</Badge>} · Microsoft 365: {ig.m365 ? <Badge tone="ok">مربوط</Badge> : <Badge tone="warn">مش مربوط</Badge>}</p>
        <p className="muted">البنود اللي محتاجة مصدر مش مربوط (ع-03/04/05، م-02/03، س-01، ب-02، ب-04، وإيميل إذن الصرف لو مش متسجل في التقويم) بتظهر للمراجع من غير حكم مقترح ومعاها الأدلة المتاحة — مش «غير قابل للتحقق» على الموظف.</p>
      </div>
      <div className="card">
        <h2>الإعدادات</h2>
        <ActionForm action={saveQaConfig} className="stack">
          <fieldset disabled={!admin} className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
            <div className="row">
              <label className="field"><span>تاريخ سريان الإجراء</span><input type="date" name="effectiveDate" defaultValue={cfg.effectiveDate} /></label>
              <label className="field"><span>إصدار الإجراء</span><input name="procVersion" defaultValue={cfg.procVersion} /></label>
              <label className="field"><span>بداية دورة القرارات (يوم)</span><input type="number" name="cycleStartDay" defaultValue={cfg.cycleStartDay} /></label>
              <label className="field"><span>يوم إذن الصرف</span><input type="number" name="permitDay" defaultValue={cfg.permitDay} /></label>
              <label className="field"><span>يوم إرسال الدفعة</span><input type="number" name="batchDay" defaultValue={cfg.batchDay} /></label>
            </div>
            <div className="row">
              <label className="field"><span>الإذن والدفعة بتوع شهر الاستحقاق بيتعملوا في</span>
                <select name="batchMonthOffset" defaultValue={String(cfg.batchMonthOffset)}><option value="-1">الشهر اللي قبله</option><option value="0">نفس الشهر</option></select>
              </label>
              <label className="field"><span>مدة الرد على الشكوى (أيام عمل)</span><input type="number" name="responseDays" defaultValue={cfg.responseDays} /></label>
              <div className="field"><span>أيام الإجازة الأسبوعية</span>
                <div className="row" style={{ gap: 8 }}>{WEEK_DAYS.map((d, i) => <label key={i} className="check"><input type="checkbox" name="weekend" value={i} defaultChecked={cfg.weekend.includes(i)} /> {d}</label>)}</div>
              </div>
            </div>
            <div className="row">
              <label className="field"><span>حجم العينة</span><input type="number" name="sampleSize" defaultValue={cfg.sampleSize} /></label>
              <label className="field"><span>حد أدنى لكل موظف</span><input type="number" name="minPerStaff" defaultValue={cfg.minPerStaff} /></label>
              <label className="field"><span>عالية المخاطر %</span><input type="number" name="highRiskPct" defaultValue={cfg.highRiskPct} /></label>
              <label className="field"><span>ملاحظات سابقة %</span><input type="number" name="priorPct" defaultValue={cfg.priorPct} /></label>
            </div>
            {admin && <div><Submit>حفظ الإعدادات</Submit></div>}
          </fieldset>
        </ActionForm>
      </div>
      <div className="card">
        <h2>تقويم الشهر — {fmtMonth(m)}</h2>
        <p className="muted">لحد ما Microsoft 365 يتربط: تاريخ وصول إيميل إذن الصرف لكل خدمة (للبنود ص-01 / ص-02 / ح-02 / ص-12)، و«التأخير من الحسابات» (الدفعة اتأخرت والإذن اتبعت في ميعاده ← مابيتحسبش على الإدارة). ده شهر الإذن نفسه.</p>
        <div className="toolbar"><MonthSelect value={m} options={monthOpts(m)} /></div>
        <ActionForm action={saveQaMonth} className="stack">
          <fieldset disabled={!admin} className="stack" style={{ border: 0, padding: 0, margin: 0 }}>
            <input type="hidden" name="month" value={m} />
            <div className="row">
              {["كفالة", "حفاضات", "كارت"].map((g) => <label key={g} className="field"><span>إذن صرف {g}</span><input type="date" name={`permit_${g}`} defaultValue={cal.permit[g] ?? ""} /></label>)}
              <label className="check"><input type="checkbox" name="accountsDelay" value="1" defaultChecked={cal.accountsDelay} /> الدفعة اتأخرت من الحسابات</label>
            </div>
            <label className="field"><span>ملاحظة</span><input name="note" defaultValue={cal.note} /></label>
            {admin && <div><Submit className="btn secondary">حفظ التقويم</Submit></div>}
          </fieldset>
        </ActionForm>
      </div>
    </>
  );
}
