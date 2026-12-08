import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { fail } from "./action";
import { AUTO_OPS } from "./constants";
import { logAudit, logOp } from "./ops";
import { fmtMonth, isMonth, spanMonths } from "./months";

/** تعديل مدة خدمة في قرار (البداية / النهاية / المدة) من صفحة تعديل البيانات */
export type LineDates = { id: string; start: string; end: string; months: number; reason: string };

export function readLineDates(f: FormData, id: string): LineDates | null {
  const g = (k: string) => String(f.get(`d_${id}_${k}`) ?? "").trim();
  if (!f.has(`d_${id}_start`)) return null;
  const m = g("months");
  return { id, start: g("start"), end: g("end"), months: m === "" ? NaN : Number(m), reason: g("reason") };
}

/** بيتحقق من التعديل (قبل العملية) — ويرجّع null لو مفيش تغيير */
export async function checkLineDates(d: LineDates) {
  const l = await prisma.decisionLine.findUniqueOrThrow({ where: { id: d.id }, include: { decision: true, service: true } });
  if (d.start === l.startMonth && d.end === l.endMonth && d.months === l.months) return null;
  const what = `«${l.service.name}» (قرار ${l.decision.no})`;
  if (!isMonth(d.start) || !isMonth(d.end)) fail(`${what}: اختار شهر البداية والنهاية.`);
  if (d.end < d.start) fail(`${what}: شهر النهاية قبل البداية.`);
  if (!Number.isInteger(d.months) || d.months < 0) fail(`${what}: مدة القرار رقم صحيح (0 أو أكتر).`);
  if (!d.reason) fail(`${what}: اكتب سبب تعديل المدة.`);
  // الشهور اللي اتصرفت لازم تفضل جوه المدة
  const sent = { OR: [{ sentAt: { not: null } }, { legacySent: true }], lineId: d.id };
  const [first, last] = await Promise.all([
    prisma.entitlement.findFirst({ where: sent, orderBy: { month: "asc" }, select: { month: true } }),
    prisma.entitlement.findFirst({ where: sent, orderBy: { month: "desc" }, select: { month: true } }),
  ]);
  if (first && d.start > first.month) fail(`${what}: مينفعش البداية تبقى بعد ${fmtMonth(first.month)} لأنه اتصرف بالفعل.`);
  if (last && d.end < last.month) fail(`${what}: مينفعش النهاية تبقى قبل ${fmtMonth(last.month)} لأنه اتصرف بالفعل.`);
  // التعارض مع قرار مستمر تاني لنفس الخدمة ونفس المستفيد
  const clash = await prisma.decisionLine.findFirst({
    where: { id: { not: d.id }, caseCode: l.caseCode, serviceId: l.serviceId, beneficiary: l.beneficiary, status: "active", decision: { status: "active" }, startMonth: { lte: d.end }, endMonth: { gte: d.start } },
    include: { decision: true },
  });
  if (clash && l.status === "active") fail(`${what}: المدة الجديدة بتتعارض مع قرار ${clash.decision.no} لنفس الخدمة (${fmtMonth(clash.startMonth)} ← ${fmtMonth(clash.endMonth)}).`);
  return l;
}

/** بيطبّق التعديل جوه العملية: الشهور اللي برا المدة الجديدة ولسه ما اتبعتتش بتتوقف */
export async function applyLineDates(tx: Prisma.TransactionClient, l: NonNullable<Awaited<ReturnType<typeof checkLineDates>>>, d: LineDates, userId: string) {
  await tx.decisionLine.update({ where: { id: l.id }, data: { startMonth: d.start, endMonth: d.end, months: d.months, ...(d.months > 0 && d.months !== spanMonths(d.start, d.end) ? { mismatchNote: d.reason } : {}) } });
  const out = await tx.entitlement.findMany({ where: { lineId: l.id, sentAt: null, legacySent: false, stoppedAt: null, OR: [{ month: { lt: d.start } }, { month: { gt: d.end } }] }, select: { id: true } });
  for (const e of out) {
    await tx.entitlement.update({ where: { id: e.id }, data: { stoppedAt: new Date(), stoppedReason: `تعديل مدة القرار: ${d.reason}` } });
    await tx.task.updateMany({ where: { entitlementId: e.id, status: { in: ["new", "in_progress", "stuck"] } }, data: { status: "cancelled", result: "أُلغيت: تعديل مدة القرار" } });
  }
  // الشهور اللي كانت اتوقفت بسبب تعديل مدة قبل كده ورجعت جوه المدة بترجع تاني
  await tx.entitlement.updateMany({
    where: { lineId: l.id, sentAt: null, legacySent: false, month: { gte: d.start, lte: d.end }, OR: [{ stoppedReason: { startsWith: "تعديل مدة القرار" } }, { stoppedReason: { startsWith: "تصحيح مدة القرار" } }] },
    data: { stoppedAt: null, stoppedReason: "" },
  });
  const old = { start: l.startMonth, end: l.endMonth, months: l.months };
  await logOp(tx, userId, AUTO_OPS.correction, { caseCode: l.caseCode, result: `قرار ${l.decision.no} · ${l.service.name}: ${fmtMonth(old.start)} ← ${fmtMonth(old.end)} (${old.months} شهر) ⇐ ${fmtMonth(d.start)} ← ${fmtMonth(d.end)} (${d.months} شهر)`, notes: d.reason, ref: l.id });
  await logAudit(tx, userId, "line_corrected", l.caseCode, { decision: l.decision.no, service: l.service.name, old, new: { start: d.start, end: d.end, months: d.months }, reason: d.reason, stopped: out.length });
  return 1;
}
