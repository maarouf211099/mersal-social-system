import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/perms";
import { userNames } from "@/lib/users";
import { caseNamesFor } from "@/lib/cases";
import { getSettings } from "@/lib/settings";
import { one, qs, type SP } from "@/lib/page";
import { assignTasks, createTask } from "@/actions/tasks";
import { Badge, PageHead, Seg } from "@/components/ui";
import { ActionForm, Submit } from "@/components/forms";
import { TaskForm } from "@/components/TaskForm";
import { Icon } from "@/components/icons";
import { TaskTable } from "@/components/TaskTable";
import { syncConfirmTasks } from "@/lib/confirm-tasks";
import { TASK_OPEN, orderedTaskIds, taskViewWhere } from "@/lib/tasks-view";


export default async function TasksPage({ searchParams }: { searchParams: SP }) {
  const u = await requirePageUser();
  const sp = await searchParams;
  const view = one(sp.view) || "open", q = one(sp.q).trim(), who = one(sp.who);
  // مهام استكمال البيانات بتطابق القائمة الفعلية (اللي بياناته كملت بأي طريقة بتتقفل)
  await syncConfirmTasks().catch((e) => console.error("[confirm-tasks]", e));
  const now = new Date();
  const st = await getSettings();
  const where = taskViewWhere(view, q, who, u.id);
  const showForm = one(sp.new) === "1" || can(u, "assign");
  const [rows, total, names, load, ops] = await Promise.all([
    orderedTaskIds(where, view, 500).then(async (ids) => { const m = new Map((await prisma.task.findMany({ where: { id: { in: ids } } })).map((t) => [t.id, t])); return ids.map((id) => m.get(id)!).filter(Boolean); }),
    prisma.task.count({ where }),
    userNames(),
    prisma.task.groupBy({ by: ["assigneeId"], where: { status: TASK_OPEN }, _count: true }),
    prisma.opType.findMany({ where: { isActive: true, auto: false }, orderBy: { sort: "asc" }, select: { name: true, team: true } }),
  ]);
  const lateBy = await prisma.task.groupBy({ by: ["assigneeId"], where: { status: TASK_OPEN, dueAt: { lt: now } }, _count: true });
  const caseNames = await caseNamesFor(rows.map((t) => t.caseCode));
  const views = [["open", "كل المفتوحة"], ["mine", "مهامي"], ["unassigned", "غير مسندة"], ["late", "المتأخرة"], ["stuck", "المتعثرة"], ["done", "المكتملة"]];
  return (
    <>
      <PageHead title="توزيع المهام" sub={`أضف مهمة من أنواع العمليات وأسندها لموظف أو أكتر بمدة. مهام التأكيد والمتابعة والمعالجة بتتعمل تلقائياً من دورة الصرف (تأكيد ${st.confirmDays} · متابعة ${st.followDays} · معالجة ${st.actionDays} أيام).`}>
        {can(u, "task") && <a className="btn primary" href="#new"><Icon.plus /> مهمة جديدة</a>}
      </PageHead>
      {can(u, "task") && (
        <details className="box new-task" id="new" open={showForm}>
          <summary>{can(u, "assign") ? "إضافة مهمة وإسنادها" : "إضافة مهمة لنفسي"}</summary>
          <div style={{ marginTop: 12 }}>
            <TaskForm ops={ops} people={names.active.map((x) => ({ id: x.id, name: x.name, team: x.team }))} canAssign={can(u, "assign")} me={{ id: u.id, name: u.name }} />
          </div>
        </details>
      )}
      <div className="inline" style={{ marginBottom: 12 }}>
        <span className="muted">الحِمل الحالي:</span>
        {load.length ? load.map((l) => { const late = lateBy.find((x) => x.assigneeId === l.assigneeId)?._count ?? 0; return <a key={l.assigneeId ?? "none"} href={`/tasks${qs({ view: "open", who: l.assigneeId ?? undefined })}`}><Badge tone={l.assigneeId ? "" : "warn"} plain>{l.assigneeId ? names.name(l.assigneeId) : "غير مسندة"} · {l._count}{late ? ` · ${late} متأخرة` : ""}</Badge></a>; }) : <span className="muted">لا مهام مفتوحة</span>}
      </div>
      <div className="toolbar">
        <Seg current={view} items={views.map(([k, l]) => ({ key: k, label: l, href: `/tasks${qs({ view: k, q })}` }))} />
        <form className="inline"><input type="hidden" name="view" value={view} /><input type="search" name="q" defaultValue={q} placeholder="كود أو عنوان" style={{ width: 200 }} /></form>
      </div>
      <ActionForm action={assignTasks} resetOnOk>
        <div className="card">
          {can(u, "assign") && (
            <div className="toolbar">
              <input type="hidden" name="view" value={view} /><input type="hidden" name="q" value={q} /><input type="hidden" name="who" value={who} />
              <label className="field"><span>إسناد إلى</span><select name="to" defaultValue=""><option value="">اختار موظفاً</option>{names.active.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
              <label className="field"><span>عدد المهام (بدل التحديد واحدة واحدة)</span><input type="number" name="count" min={1} max={total || 1} placeholder={`مثال: 100 · من ${total}`} style={{ width: 190 }} /></label>
              <div className="auto"><Submit className="btn primary">إسناد</Submit></div>
              <span className="muted" style={{ flexBasis: "100%", fontSize: 12.5 }}>لو كتبت عدد: بيتسند أول العدد ده بالترتيب من مهام العرض الحالي ({total}) — يعني الصفوف من #1 لحد الرقم ده في الجدول{view !== "done" ? " (الترتيب: يوم الموعد الأقدم ← الكود تصاعدي)" : ""}، حتى لو أكتر من اللي ظاهر. ولو سبته فاضي: بيتسند المحدد بس.</span>
            </div>
          )}
          <TaskTable rows={rows} names={names} caseNames={caseNames} numbered selectable={can(u, "assign")} empty="لا توجد مهام في هذا العرض." />
        </div>
      </ActionForm>
    </>
  );
}
