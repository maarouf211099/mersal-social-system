"use server";

import { INKIND_REQUEST_OP } from "@/lib/inkind-const";
import { createInKindRequest } from "@/lib/inkind-write";
import { prisma } from "@/lib/prisma";
import { addDays, dateOf, fail, num, run, str, strs, type State } from "@/lib/action";
import { AUTO_OPS, TASK_STATUS_LABELS } from "@/lib/constants";
import { logAudit, logOp } from "@/lib/ops";
import { getSettings } from "@/lib/settings";
import { can } from "@/lib/perms";
import { storeUpload } from "@/lib/files";
import { orderedTaskIds, taskViewWhere } from "@/lib/tasks-view";
import { undoOp } from "@/lib/undo-op";

export async function createTask(_p: State, f: FormData): Promise<State> {
  return run("task", async (u) => {
    const st = await getSettings();
    const opType = str(f, "opType"), extra = str(f, "title"), code = str(f, "caseCode");
    const assignees = [...new Set(f.getAll("assigneeId").map(String).filter(Boolean))];
    if (!opType && !extra) fail("اختار نوع المهمة.");
    if (opType && !(await prisma.opType.findUnique({ where: { name: opType } }))) fail("نوع المهمة غير موجود.");
    if (code && !(await prisma.case.findUnique({ where: { code } }))) fail("كود الحالة غير مسجل.");
    if (assignees.some((a) => a !== u.id) && !can(u, "assign")) fail("إسناد المهام لغيرك متاح للمشرف فقط.");
    if (can(u, "assign") && !assignees.length) fail("اختار الموظف اللي هتسند له المهمة.");
    if (assignees.length > 1 && (await prisma.user.count({ where: { id: { in: assignees }, isActive: true } })) !== assignees.length) fail("فيه موظف غير موجود أو موقوف.");
    // المدة: عدد أيام (يوم / أسبوع / شهر…) أو تاريخ محدد
    const period = str(f, "period");
    const days = Number(period);
    const dueAt = period === "date" || !period
      ? dateOf(str(f, "due")) ?? (period === "date" ? fail("اختار الموعد النهائي.") : addDays(new Date(), st.taskDays))
      : days > 0 && days <= 366 ? addDays(new Date(), days) : fail("اختار المدة.");
    const title = opType && extra ? `${opType} — ${extra}` : opType || extra;
    const list = assignees.length ? assignees : [null];
    await prisma.$transaction(async (tx) => {
      for (const a of list) {
        const t = await tx.task.create({ data: { kind: "manual", title, opType, caseCode: code || null, assigneeId: a, dueAt: dueAt!, notes: str(f, "notes"), createdById: u.id } });
        await logAudit(tx, u.id, "task_created", code || title, { id: t.id, assignee: a, opType, due: dueAt });
      }
    });
    return list.length > 1 ? `تم إسناد «${title}» لـ ${list.length} موظفين.` : "تم إنشاء المهمة.";
  });
}

export async function updateTaskStatus(_p: State, f: FormData): Promise<State> {
  return run("task", async (u) => {
    const id = str(f, "id"), status = str(f, "status") as "in_progress" | "done" | "stuck", result = str(f, "result");
    const t = await prisma.task.findUniqueOrThrow({ where: { id } });
    if (t.kind !== "manual") fail("هذه المهمة تُنفذ من شاشتها في دورة العمل.");
    if (t.assigneeId && t.assigneeId !== u.id && !can(u, "assign")) fail("المهمة مسندة لموظف آخر.");
    if (status === "done" && !result) fail("لا يمكن إغلاق المهمة بدون تسجيل نتيجة التنفيذ.");
    if (status === "stuck" && !result) fail("اكتب سبب التعثر.");
    await prisma.$transaction(async (tx) => {
      await tx.task.update({ where: { id }, data: {
        status, result: result || t.result,
        ...(status === "in_progress" ? { startedAt: t.startedAt ?? new Date() } : {}),
        ...(status === "done" ? { completedAt: new Date(), completedById: u.id } : {}),
      } });
      if (status === "done") await logOp(tx, u.id, t.opType || AUTO_OPS.manualTask, { caseCode: t.caseCode, dept: t.caseCode ? "" : t.title, result, ref: id });
      await logAudit(tx, u.id, "task_status", t.caseCode || t.title, { status, result });
    });
    return `تم: ${TASK_STATUS_LABELS[status]}.`;
  });
}

export async function assignTasks(_p: State, f: FormData): Promise<State> {
  return run("assign", async (u) => {
    const to = str(f, "to"), countIn = str(f, "count");
    if (!to) fail("اختار الموظف.");
    const user = await prisma.user.findUnique({ where: { id: to } });
    if (!user || !user.isActive) fail("الموظف غير موجود أو موقوف.");
    let ids = strs(f, "ids");
    const count = countIn ? Math.floor(Number(countIn)) : 0;
    if (countIn && !(count >= 1 && count <= 10000)) fail("اكتب عدد صحيح من 1 لـ10000.");
    if (count) {
      // أول «العدد» من مهام العرض الحالي بنفس ترتيب الجدول (يوم الموعد ← الكود تصاعدي) — المفتوحة بس
      const where = taskViewWhere(str(f, "view") || "open", str(f, "q"), str(f, "who"), u.id);
      ids = await orderedTaskIds({ AND: [where, { status: { in: ["new", "in_progress", "stuck"] } }] }, str(f, "view") || "open", count);
      if (!ids.length) fail("مفيش مهام مفتوحة في العرض ده.");
    }
    if (!ids.length) fail("حدد مهمة واحدة على الأقل أو اكتب العدد.");
    const r = await prisma.task.updateMany({ where: { id: { in: ids }, status: { in: ["new", "in_progress", "stuck"] } }, data: { assigneeId: to } });
    await prisma.auditLog.create({ data: { userId: u.id, action: "tasks_assigned", target: user!.name, meta: { count: r.count, ...(count ? { byCount: count } : {}) } } });
    return `أُسندت ${r.count} مهمة إلى ${user!.name}${count && r.count < count ? ` (المتاح كان ${r.count} بس)` : ""}.`;
  });
}

/** إرجاع للتصحيح (مشرف): يعيد فتح المهمة ويُحسب على من نفّذها */
export async function returnTask(_p: State, f: FormData): Promise<State> {
  return run("return", async (u) => {
    const id = str(f, "id"), note = str(f, "note");
    if (!note) fail("اكتب سبب الإرجاع للتصحيح.");
    const t = await prisma.task.findUniqueOrThrow({ where: { id } });
    if (t.status !== "done") fail("يمكن إرجاع المهام المكتملة فقط.");
    await prisma.$transaction(async (tx) => {
      await tx.task.update({ where: { id }, data: { status: "in_progress", completedAt: null, completedById: null, returnedCount: { increment: 1 }, returnNote: note, returnedToId: t.completedById } });
      if (t.entitlementId && t.kind === "confirm") {
        await tx.entitlement.updateMany({ where: { caseCode: t.caseCode!, needsConfirm: true, sentAt: null }, data: { confirmedAt: null, confirmedById: null } });
        await tx.case.update({ where: { code: t.caseCode! }, data: { dataConfirmed: false } });
      }
      if (t.entitlementId && t.kind === "follow") {
        await tx.contactAttempt.updateMany({ where: { entitlementId: t.entitlementId, kind: "follow" }, data: { voided: true } });
        await tx.entitlement.update({ where: { id: t.entitlementId }, data: { followResult: "none", followAt: null, followById: null, notPaidReason: "", notPaidAction: "" } });
        await tx.task.updateMany({ where: { kind: "action", entitlementId: t.entitlementId, status: { in: ["new", "in_progress"] } }, data: { status: "cancelled", result: "أُلغيت: إرجاع المتابعة للتصحيح" } });
      }
      await logAudit(tx, u.id, "task_returned", t.caseCode || t.title, { note, to: t.completedById });
    });
    return "أُرجعت المهمة للتصحيح.";
  });
}

// ───────────── العمليات ─────────────
export async function createOperation(_p: State, f: FormData): Promise<State> {
  return run("op", async (u) => {
    // النوع بالاسم (خانة البحث) — والقديم بالـid لسه شغال
    const typeName = str(f, "typeName"), typeId = str(f, "typeId");
    const t = typeName ? await prisma.opType.findUnique({ where: { name: typeName } }) : typeId ? await prisma.opType.findUnique({ where: { id: typeId } }) : null;
    if (!t || !t.isActive || t.auto) fail("اختار نوع العملية من القايمة.");
    const code = str(f, "caseCode"), dept = str(f, "dept"), status = (str(f, "status") || "done") as "new" | "in_progress" | "done", result = str(f, "result");
    // كل العمليات عامة: الكود اختياري، ولو مش مسجل (استفسار / طلب جديد) بيتسجل كده مع الاسم
    const known = code ? await prisma.case.findUnique({ where: { code }, select: { code: true } }) : null;
    const caseName = str(f, "caseName");
    if (code && !known && !caseName) fail("الكود مش مسجل في النظام — اكتب اسم الحالة (استفسار / طلب جديد).");
    const inkind = t!.name === INKIND_REQUEST_OP;
    if (inkind && !code) fail("الطلب العيني محتاج كود الحالة.");
    if (status === "done" && !result && !inkind) fail("اكتب نتيجة العملية قبل تسجيلها كمكتملة.");
    const c = num(f, "cost");
    if (!Number.isNaN(c) && c < 0) fail("التكلفة مينفعش تكون بالسالب.");
    const date = dateOf(str(f, "date")) ?? new Date();
    const count = Math.max(1, Math.floor(num(f, "count") || 1));
    let msg = "تم تسجيل العملية باسمك ووقت التسجيل.";
    await prisma.$transaction(async (tx) => {
      const op = await tx.operation.create({ data: { type: t!.name, team: t!.team, weight: t!.weight, caseCode: known ? code : null, extCode: code && !known ? code : "", caseName: known ? "" : caseName,
        cost: Number.isNaN(c) ? null : c, dept, date, status, result: result || (inkind ? `طلب عيني: ${str(f, "item")}` : ""), notes: str(f, "notes"), attachment: str(f, "attachment"), count, auto: false, userId: u.id } });
      await storeUpload(tx, f.get("file"), { caseCode: known ? code : null, operationId: op.id }, u.id);
      if (inkind) msg = `${msg} ${await createInKindRequest(u.id, f, op.id, tx)}`;
      await logAudit(tx, u.id, "operation", code || dept || t!.name, { type: t!.name, count, unknownCode: code && !known ? true : undefined });
    });
    return msg;
  });
}

export async function setOperationStatus(_p: State, f: FormData): Promise<State> {
  return run("op", async (u) => {
    const id = str(f, "id"), status = str(f, "status") as "new" | "in_progress" | "done", result = str(f, "result");
    const o = await prisma.operation.findUniqueOrThrow({ where: { id } });
    if (o.userId !== u.id && !can(u, "return")) fail("تعديل عملية موظف آخر متاح للمشرف فقط.");
    if (status === "done" && !(result || o.result)) fail("اكتب النتيجة قبل الإغلاق.");
    await prisma.$transaction(async (tx) => {
      await tx.operation.update({ where: { id }, data: { status, result: result || o.result } });
      await logAudit(tx, u.id, "operation_status", o.caseCode || o.dept, { type: o.type, old: o.status, new: status });
    });
    return "تم التحديث.";
  });
}

export async function returnOperation(_p: State, f: FormData): Promise<State> {
  return run("return", async (u) => {
    const id = str(f, "id"), note = str(f, "note");
    if (!note) fail("اكتب سبب الإرجاع.");
    const o = await prisma.operation.update({ where: { id }, data: { returnedCount: { increment: 1 }, returnNote: note, status: "in_progress" } });
    await prisma.auditLog.create({ data: { userId: u.id, action: "operation_returned", target: o.caseCode || o.dept, meta: { type: o.type, note, to: o.userId } } });
    return "أُرجعت العملية للتصحيح.";
  });
}

/** ↩️ تراجع كامل: الحالة / الاستحقاق يرجعوا زي ما كانوا والعملية تتشال كأنها ماتعملتش (للأنواع اللي ينفع فيها) */
export async function undoOperation(_p: State, f: FormData): Promise<State> {
  return run("return", async (u) => {
    const id = str(f, "id"), note = str(f, "note");
    const o = await prisma.operation.findUnique({ where: { id } });
    if (!o) fail("العملية مش موجودة (يمكن اتراجع عنها قبل كده).");
    let msg = "";
    let gone = 0;
    await prisma.$transaction(async (tx) => {
      msg = await undoOp(tx, o!);
      // العمليات اللي اتسجلت في نفس الحفظ (زي تأكيد قرار لجنة فيه أكتر من خدمة) بتتشال معاها
      gone = o!.txid != null ? (await tx.operation.deleteMany({ where: { txid: o!.txid, id: { not: o!.id } } })).count : 0;
      await tx.operation.deleteMany({ where: { id: o!.id } });
      await logAudit(tx, u.id, "op_undone", o!.caseCode || o!.dept || o!.type, { note, op: { type: o!.type, caseCode: o!.caseCode, dept: o!.dept, result: o!.result, notes: o!.notes, ref: o!.ref, count: o!.count, userId: o!.userId, date: o!.date, createdAt: o!.createdAt }, done: msg });
    }, { timeout: 30_000 });
    return `تم التراجع عن «${o!.type}»: ${msg}${gone ? ` (واتشال معاها ${gone} عملية اتسجلت في نفس الوقت)` : ""}`;
  });
}
