// ↩️ «تراجع كامل» عن عملية تلقائية: الحالة / الاستحقاق بيرجعوا زي ما كانوا قبلها والعملية نفسها بتتشال (كأنها ماتعملتش).
// مش كل الأنواع ينفع فيها ده — اللي بيغيّر بيانات حالة أو قرار بيترجع بـ«إرجاع للتصحيح» زي الأول.
import "server-only";
import type { Operation, Prisma } from "@prisma/client";
import { AUTO_OPS } from "./constants";
import { fail } from "./action";

type Tx = Prisma.TransactionClient;
const WINDOW_BEFORE = 15_000, WINDOW_AFTER = 5_000;
const near = (op: Operation) => ({ gte: new Date(op.createdAt.getTime() - WINDOW_BEFORE), lte: new Date(op.createdAt.getTime() + WINDOW_AFTER) });

export const SKIP_PREFIX = "لم يُسلَّم هذا الشهر";
export const SKIP_TASK_PREFIX = "أُلغيت: لم يُسلَّم هذا الشهر";
const DEFER = "تأجيل صرف للشهر القادم", SKIP = "عدم تسليم هذا الشهر";
const SEND_TYPES: string[] = [AUTO_OPS.send, AUTO_OPS.sendCard, AUTO_OPS.sendInKind, AUTO_OPS.serviceDone];

/** ينفع «تراجع كامل» للعملية دي؟ (للعرض بس — التنفيذ بيتحقق تاني) */
export function undoable(op: Pick<Operation, "auto" | "type" | "result" | "status">): boolean {
  if (!op.auto || op.status !== "done") return false;
  if (op.type === AUTO_OPS.follow || op.type === AUTO_OPS.transfer || op.type === DEFER || op.type === SKIP || SEND_TYPES.includes(op.type)) return true;
  return op.type === AUTO_OPS.confirm && op.result.startsWith("لم يرد");
}

/** مرحلة المتابعة بتتحسب تاني من المكالمات اللي لسه محسوبة (بعد شيل واحدة) */
async function recomputeFollow(tx: Tx, entId: string, prevResult: string) {
  const atts = await tx.contactAttempt.findMany({ where: { entitlementId: entId, kind: "follow", voided: false }, orderBy: { createdAt: "asc" } });
  const lastAns = [...atts].reverse().find((a) => a.answered);
  const unans = atts.filter((a) => !a.answered);
  let res: "none" | "received" | "not_received" | "no_answer" = "none", at: Date | null = null, by: string | null = null, taskResult = "";
  if (lastAns?.result === "تم الصرف") { res = "received"; at = lastAns.createdAt; by = lastAns.userId; taskResult = "تم الرد وتم الصرف"; }
  else if (lastAns?.result === "لم يتم الصرف") { res = "not_received"; at = lastAns.createdAt; by = lastAns.userId; taskResult = `رد · لم يتم الصرف${lastAns.note ? `: ${lastAns.note}` : ""}`; }
  else if (unans.length >= 3) { res = "no_answer"; at = unans[2].createdAt; by = unans[2].userId; taskResult = "اكتملت 3 محاولات بدون رد"; }
  await tx.entitlement.update({ where: { id: entId }, data: { followResult: res, followAt: at, followById: by, ...(res === "not_received" ? {} : { notPaidReason: "", notPaidAction: "" }) } });
  await tx.task.updateMany({ where: { kind: "follow", entitlementId: entId }, data: res === "none"
    ? { status: unans.length ? "in_progress" : "new", completedAt: null, completedById: null, result: "" }
    : { status: "done", completedAt: at, completedById: by, result: taskResult } });
  // «لم يتم الصرف» اتشال ← مهمة المعالجة اللي اتعملت بسببه تتلغي
  if (prevResult === "not_received" && res !== "not_received")
    await tx.task.updateMany({ where: { kind: "action", entitlementId: entId, status: { in: ["new", "in_progress", "stuck"] } }, data: { status: "cancelled", result: "أُلغيت: تراجع عن «لم يتم الصرف»" } });
  // «تم الصرف» بعد «لم يتم الصرف» اتشال ← مهمة المعالجة ترجع مفتوحة
  if (res === "not_received" && prevResult === "received")
    await tx.task.updateMany({ where: { kind: "action", entitlementId: entId, status: "done", result: "معاودة الاتصال: تم الصرف" }, data: { status: "in_progress", completedAt: null, completedById: null, result: "" } });
  return res;
}

const FOLLOW_LABEL: Record<string, string> = { none: "لسه متابعة مفتوحة", received: "تم الصرف", not_received: "لم يتم الصرف", no_answer: "3 محاولات بدون رد" };

/** التنفيذ جوه transaction — بيرجّع وصف اللي اترجع (والعملية بتتشال برّه) */
export async function undoOp(tx: Tx, op: Operation): Promise<string> {
  if (!undoable(op)) fail("التراجع الكامل مش متاح لنوع العملية ده — استخدم «إرجاع للتصحيح».");

  // 📞 مكالمة متابعة: المكالمة نفسها بتتشال والمرحلة بتتحسب من اللي فاضل
  if (op.type === AUTO_OPS.follow) {
    const ent = op.ref ? await tx.entitlement.findUnique({ where: { id: op.ref } }) : null;
    if (!ent) fail("الاستحقاق بتاع العملية دي مش موجود.");
    const att = await tx.contactAttempt.findFirst({ where: { entitlementId: ent!.id, kind: "follow", voided: false, userId: op.userId, createdAt: near(op) }, orderBy: { createdAt: "desc" } });
    if (!att) fail("مالقيناش المكالمة بتاعة العملية دي (يمكن اترجعت قبل كده).");
    await tx.contactAttempt.update({ where: { id: att!.id }, data: { voided: true } });
    const res = await recomputeFollow(tx, ent!.id, ent!.followResult);
    return `المكالمة اتشالت والمتابعة رجعت: ${FOLLOW_LABEL[res]}.`;
  }

  // ☎️ مكالمة تأكيد «لم يرد»
  if (op.type === AUTO_OPS.confirm) {
    const att = op.ref ? await tx.contactAttempt.findFirst({ where: { entitlementId: op.ref, kind: "confirm", answered: false, voided: false, userId: op.userId, createdAt: near(op) }, orderBy: { createdAt: "desc" } }) : null;
    if (!att) fail("مالقيناش المحاولة بتاعة العملية دي (يمكن اترجعت قبل كده).");
    await tx.contactAttempt.update({ where: { id: att!.id }, data: { voided: true } });
    if (op.caseCode) {
      const left = await tx.contactAttempt.count({ where: { entitlement: { caseCode: op.caseCode }, kind: "confirm", voided: false, answered: false, createdAt: { gte: new Date(Date.now() - 40 * 86400000) } } });
      await tx.task.updateMany({ where: { kind: "confirm", caseCode: op.caseCode, status: { in: ["new", "in_progress", "stuck"] } }, data: left >= 3 ? { status: "stuck", result: "3 محاولات بدون رد" } : { status: left ? "in_progress" : "new", result: "" } });
    }
    return "محاولة التأكيد اتشالت.";
  }

  // 📤 إرسال دفعة: الاستحقاقات بترجع «جاهزة للإرسال» والدفعة بتتشال — بس لو مفيش حاجة اتعملت بعدها
  if (SEND_TYPES.includes(op.type)) {
    const b = op.ref ? await tx.paymentBatch.findUnique({ where: { code: op.ref }, include: { items: { select: { id: true, followResult: true, transfer: { select: { id: true } } } } } }) : null;
    if (!b) fail("الدفعة بتاعة العملية دي مش موجودة (يمكن اترجعت قبل كده).");
    const ids = b!.items.map((e) => e.id);
    const transferred = b!.items.filter((e) => e.transfer).length;
    const followed = b!.items.filter((e) => e.followResult !== "none").length + (await tx.contactAttempt.count({ where: { entitlementId: { in: ids }, kind: "follow", voided: false } }));
    const refunds = await tx.refund.count({ where: { entitlementId: { in: ids } } });
    if (transferred || followed || refunds)
      fail(`مينفعش التراجع عن الدفعة ${b!.code}: ${[transferred && `${transferred} اتسجل لها تحويل`, followed && "فيها متابعات اتسجلت", refunds && "فيها استرداد"].filter(Boolean).join("، ")}. اتراجع عنهم الأول.`);
    await tx.task.deleteMany({ where: { kind: "follow", entitlementId: { in: ids } } });
    await tx.entitlement.updateMany({ where: { id: { in: ids } }, data: { sentAt: null, sentById: null, batchId: null } });
    await tx.paymentBatch.delete({ where: { id: b!.id } });
    return `الدفعة ${b!.code} اتشالت و${ids.length} استحقاق رجع «جاهز للإرسال».`;
  }

  // 💸 تسجيل تحويل
  if (op.type === AUTO_OPS.transfer) {
    const trs = await tx.transfer.findMany({ where: { ref: op.ref, userId: op.userId, createdAt: near(op) }, select: { id: true, entitlementId: true } });
    if (!trs.length) fail("مالقيناش التحويلات بتاعة العملية دي (يمكن اترجعت قبل كده).");
    const ids = trs.map((t) => t.entitlementId);
    const refunds = await tx.refund.count({ where: { entitlementId: { in: ids } } });
    if (refunds) fail("مينفعش التراجع: فيه استرداد اتسجل على التحويل ده. اتراجع عنه الأول.");
    await tx.transfer.deleteMany({ where: { id: { in: trs.map((t) => t.id) } } });
    return `${trs.length} تحويل اتشال (مرجع ${op.ref}).`;
  }

  // ⏸ تأجيل / عدم تسليم: من السجل اللي اتكتب مع العملية
  const action = op.type === DEFER ? "ent_deferred" : "ent_skipped";
  const log = await tx.auditLog.findFirst({ where: { userId: op.userId, action, createdAt: near(op) }, orderBy: { createdAt: "desc" } });
  const meta = (log?.meta ?? {}) as { ids?: string[]; prevStop?: Record<string, string>; prevDefer?: Record<string, string | null> };
  const ids = Array.isArray(meta.ids) ? meta.ids : [];
  if (!ids.length) fail("مالقيناش الاستحقاقات بتاعة العملية دي في السجل.");
  const ents = await tx.entitlement.findMany({ where: { id: { in: ids }, sentAt: null, legacySent: false } });
  if (!ents.length) fail("كل الاستحقاقات دي اتبعتت بعد كده — مينفعش التراجع.");
  if (op.type === DEFER) {
    const back = ents.filter((e) => e.deferredAt).map((e) => e.id);
    await tx.entitlement.updateMany({ where: { id: { in: back } }, data: { deferredAt: null, deferredById: null, deferReason: "" } });
    // كان «عدم تسليم» قبل التأجيل ← يرجع زي ما كان
    const prev = meta.prevStop ?? {};
    for (const e of ents) if (prev[e.id]) await tx.entitlement.update({ where: { id: e.id }, data: { stoppedAt: new Date(), stoppedReason: prev[e.id] } });
    return `التأجيل اتشال عن ${back.length} استحقاق ورجع لشهره.`;
  }
  const back = ents.filter((e) => e.stoppedAt && e.stoppedReason.startsWith(SKIP_PREFIX)).map((e) => e.id);
  await tx.entitlement.updateMany({ where: { id: { in: back } }, data: { stoppedAt: null, stoppedReason: "" } });
  await tx.task.updateMany({ where: { entitlementId: { in: back }, status: "cancelled", result: { startsWith: SKIP_TASK_PREFIX } }, data: { status: "new", result: "", completedAt: null, completedById: null } });
  // كان مؤجل قبل «عدم التسليم» ← التأجيل بيفضل زي ما هو (مابيتلمسش في الاتنين)
  return `«عدم التسليم» اتشال عن ${back.length} استحقاق ورجع طبيعي.`;
}
