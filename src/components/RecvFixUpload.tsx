import { importRecvFix } from "@/actions/admin";
import { ActionForm, Submit } from "./forms";

/** تعديل بيانات الاستلام / موقف الإقامة لمجموعة حالات مرة واحدة من شيت Excel (نفس شكل التصدير) */
export function RecvFixUpload({ exportHref }: { exportHref?: string }) {
  return (
    <>
      <ol className="muted" style={{ marginTop: 0, paddingInlineStart: 18, lineHeight: 1.9 }}>
        <li>فلتري الحالات اللي عايزة تعدليها (مثلًا «موقف الإقامة» = بدون إقامة) و{exportHref ? <a href={exportHref}>نزّلي Excel بالفلتر ده</a> : "نزّلي Excel"}.</li>
        <li>عدّلي في الشيت العمود اللي عايزاه بس (موقف الإقامة / تاريخ انتهاء الإقامة / طريقة الاستلام / اسم المستلم / الرقم القومي / رقم الاستلام). الخانة الفاضية = تفضل زي ما هي.</li>
        <li>ارفعي الشيت هنا ← «مراجعة بس» تعرض هيتغيّر إيه ← «تطبيق التصحيح».</li>
      </ol>
      <p className="muted" style={{ marginTop: 0 }}>
        كل صف = <b>الكود</b> + <b>الخدمة</b> ← البيانات تتسجل على الخدمة دي بس. موقف الإقامة لازم من القايمة، والكتابات المشهورة بتتظبط لوحدها
        («خارج الإقامة» ← «الخدمة خارج الإقامة»، «بدون» ← «بدون إقامة»). كل تعديل بيتسجل في سجل تغييرات الحالة، والشيت كله عملية واحدة ينفع «تراجع كامل» عنها من «العمليات».
      </p>
      <ActionForm action={importRecvFix}>
        <label className="field"><span>الملف (Excel .xlsx)</span><input type="file" name="file" accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required /></label>
        <div className="row" style={{ gap: 8 }}>
          <Submit name="mode" value="preview" className="btn secondary" pendingText="جارٍ المراجعة…">مراجعة بس</Submit>
          <Submit name="mode" value="apply" pendingText="جارٍ التطبيق…">تطبيق التصحيح</Submit>
        </div>
      </ActionForm>
    </>
  );
}
