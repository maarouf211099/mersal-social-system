import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { loadEnts } from "./entitlements";
import { addMonths, currentMonth, fmtMonth } from "./months";
import { money } from "./format";
import { logAudit } from "./ops";
import { findByLabel, normAr, PART_LABELS, type RefundAction, type RefundCfg, type RefundReason } from "./refund-cfg";
import type { RCell } from "./xlsx-read";

type Tx = Prisma.TransactionClient;

/** صف من تقرير الاسترداد بعد الفحص */
export type RRow = {
  n: number; code: string; service: string; amount: number | null; reason: string; action: string;
  reasonKey: string; actionKey: string; errors: string[];
  entitlementId?: string; serviceName?: string; transferred?: number; refunded?: number; caseName?: string; ref?: string;
};

const HEADS: [keyof Pick<RRow, "code" | "amount" | "service" | "reason" | "action">, RegExp][] = [
  ["code", /^(ال)?كود|كود الحال|^code$/i],
  ["amount", /مبلغ|قيم|amount/i],
  ["service", /خدم|service/i],
  ["reason", /سبب|reason/i],
  ["action", /اجراء|إجراء|action/i],
];
const toNum = (v: RCell) => {
  if (v == null || v === "") return null;
  const s = String(v).replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[,،\s]|ج(نيه)?|EGP/gi, "");
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};
const codeOf = (v: RCell) => String(v ?? "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/\.0+$/, "").trim();

/** يقرا الشيت: صف العناوين (أول صف فيه «الكود» و«المبلغ») والصفوف اللي تحته */
export function parseRefundSheet(sheet: RCell[][]): RRow[] {
  const hi = sheet.slice(0, 15).findIndex((r) => r.some((c) => HEADS[0][1].test(String(c ?? "").trim())) && r.some((c) => HEADS[1][1].test(String(c ?? ""))));
  if (hi < 0) throw new Error("مالقيناش صف العناوين — لازم يكون فيه «الكود» و«المبلغ المسترد» (حمّلي النموذج).");
  const head = sheet[hi].map((c) => normAr(c));
  const col = Object.fromEntries(HEADS.map(([k, re]) => [k, head.findIndex((h) => re.test(h))])) as Record<string, number>;
  // «سبب الاسترداد» و«الخدمة المستردة» ممكن الاتنين يطابقوا أكتر من كلمة — الأدق الأول
  if (col.service === col.reason) col.service = head.findIndex((h, i) => /خدم/.test(h) && i !== col.reason);
  const out: RRow[] = [];
  sheet.slice(hi + 1).forEach((r, i) => {
    const get = (k: string) => (col[k] >= 0 ? r[col[k]] : null);
    const code = codeOf(get("code"));
    if (!code && !get("amount") && !get("service")) return;
    out.push({ n: hi + i + 2, code, service: String(get("service") ?? "").trim(), amount: toNum(get("amount")), reason: String(get("reason") ?? "").trim(), action: String(get("action") ?? "").trim(), reasonKey: "", actionKey: "", errors: [] });
  });
  return out;
}

/** الفحص: الكود موجود · الخدمة اتصرفت للكود في الشهر · المبلغ مش أكبر من المصروف · السبب والإجراء من القوايم · مش متكرر */
export async function checkRefundRows(month: string, rows: RRow[], cfg: RefundCfg): Promise<RRow[]> {
  const codes = [...new Set(rows.map((r) => r.code).filter(Boolean))];
  const [cases, ents] = await Promise.all([
    prisma.case.findMany({ where: { code: { in: codes } }, select: { code: true, name: true } }),
    codes.length ? loadEnts({ month, caseCode: { in: codes } }, 3) : Promise.resolve([]),
  ]);
  const caseName = new Map(cases.map((c) => [c.code, c.name]));
  const seen = new Set<string>();
  const used = new Map<string, number>(); // المسترد في نفس الملف على نفس الاستحقاق
  return rows.map((r0) => {
    const r: RRow = { ...r0, errors: [] };
    if (!r.code) r.errors.push("الكود فاضي");
    else if (!caseName.has(r.code)) r.errors.push("الكود مش موجود");
    r.caseName = caseName.get(r.code);
    const reason = findByLabel(cfg.reasons, r.reason), action = r.action ? findByLabel(cfg.actions, r.action) : undefined;
    if (!reason) r.errors.push(r.reason ? `السبب «${r.reason}» مش من القايمة المعتمدة` : "سبب الاسترداد فاضي");
    if (r.action && !action) r.errors.push(`الإجراء «${r.action}» مش من القايمة المعتمدة`);
    r.reasonKey = reason?.key ?? ""; r.actionKey = action?.key ?? "";
    if (r.amount == null || Number.isNaN(r.amount) || r.amount <= 0) r.errors.push("المبلغ المسترد مش رقم صحيح");
    if (caseName.has(r.code)) {
      const mine = ents.filter((e) => e.caseCode === r.code && e.transferred > 0);
      const sv = normAr(r.service);
      const hit = sv
        ? mine.find((e) => normAr(e.serviceName) === sv) ?? mine.find((e) => normAr(e.serviceName).includes(sv) || sv.includes(normAr(e.serviceName)))
        : mine.length === 1 ? mine[0] : undefined;
      if (!hit) r.errors.push(sv ? `الخدمة «${r.service}» مش متصرفة للكود في ${fmtMonth(month)}` : mine.length ? "اكتبي الخدمة المستردة (الكود ليه أكتر من خدمة اتصرفت)" : `مفيش خدمة متصرفة للكود في ${fmtMonth(month)}`);
      else {
        r.entitlementId = hit.id; r.serviceName = hit.serviceName; r.transferred = hit.transferred; r.refunded = hit.refundTotal; r.ref = hit.transfer?.ref ?? "";
        const left = hit.transferred - hit.refundTotal - (used.get(hit.id) ?? 0);
        if (r.amount != null && r.amount > 0 && r.amount > left + 0.001)
          r.errors.push(hit.refundTotal ? `المبلغ أكبر من المتبقي من المصروف (${money(left)} ج — اتسجل استرداد ${money(hit.refundTotal)} قبل كده)` : `المبلغ المسترد أكبر من المصروف (${money(hit.transferred)} ج)`);
        const key = `${hit.id}`;
        if (seen.has(key)) r.errors.push("الصف متكرر (نفس الكود والخدمة في الملف)");
        seen.add(key);
        if (!r.errors.length) used.set(hit.id, (used.get(hit.id) ?? 0) + (r.amount ?? 0));
      }
    }
    return r;
  });
}

/** الموظف المسؤول عن استرداد سببه راجع لموظف:
 *  البيانات ← آخر حد عدّل البيانات اللي طلعت غلط قبل الصرف، وإلا اللي أكد البيانات للشهر، وإلا اللي سجّل القرار/الحالة
 *  المتابعة ← مسؤول متابعة الاستحقاق وقت الصرف (مهمة المتابعة)، وإلا اللي سجّل نتيجة المتابعة، وإلا المسؤول الافتراضي في الإعدادات */
const FIELDS_OF: Record<string, string[]> = {
  wrong_phone: ["phone", "phone2", "recvPhone"], wrong_nid: ["nationalId", "recvIdNo"], wrong_name: ["recvName", "name"],
};
const DATA_FIELDS = ["phone", "phone2", "nationalId", "name", "recvMethod", "recvName", "recvPhone", "recvIdNo", "recvBranch"];
export async function responsibleOf(db: Tx | typeof prisma, entitlementId: string, reason: RefundReason, followDefault: string): Promise<{ staffId: string | null; why: string }> {
  const e = await db.entitlement.findUniqueOrThrow({ where: { id: entitlementId }, include: { transfer: true, line: { include: { decision: { select: { createdById: true } } } }, case: { select: { createdById: true } } } });
  const paidAt = e.transfer?.date ?? e.sentAt ?? new Date();
  if (reason.part === "follow") {
    const t = await db.task.findFirst({ where: { kind: "follow", entitlementId }, orderBy: { createdAt: "desc" } });
    if (t?.assigneeId) return { staffId: t.assigneeId, why: "مسؤول متابعة الاستحقاق" };
    if (t?.completedById) return { staffId: t.completedById, why: "اللي قفل مهمة المتابعة" };
    if (e.followById) return { staffId: e.followById, why: "اللي سجّل نتيجة المتابعة" };
    return { staffId: followDefault || null, why: "مسؤول المتابعة الافتراضي" };
  }
  const fields = FIELDS_OF[reason.key] ?? DATA_FIELDS;
  const changes = await db.caseChange.findMany({ where: { caseCode: e.caseCode, createdAt: { lte: paidAt }, userId: { not: null } }, orderBy: { createdAt: "desc" }, take: 50 });
  const hit = changes.find((c) => Array.isArray(c.diffs) && (c.diffs as { field?: string }[]).some((d) => fields.includes(String(d?.field ?? ""))));
  if (hit?.userId) return { staffId: hit.userId, why: "آخر حد عدّل البيانات قبل الصرف" };
  if (e.overrideById && e.overrideAt && e.overrideAt <= paidAt) return { staffId: e.overrideById, why: "اللي عدّل بيانات الشهر" };
  if (e.confirmedById) return { staffId: e.confirmedById, why: "اللي أكد البيانات للشهر" };
  if (e.line.decision.createdById) return { staffId: e.line.decision.createdById, why: "اللي سجّل القرار" };
  return { staffId: e.case.createdById ?? null, why: "اللي سجّل الحالة" };
}

/** الإجراء على الاسترداد: تعويض (بند «بدل استرداد شهر …» في الشهر الجاري، مرة واحدة) · بدون تعويض · إيقاف الخدمة */
export async function applyRefundAction(tx: Tx, refundId: string, action: RefundAction, userId: string, opts: { needsConfirm?: boolean } = {}) {
  const r = await tx.refund.findUniqueOrThrow({ where: { id: refundId }, include: { entitlement: { include: { line: { include: { service: true } } } } } });
  const line = r.entitlement.line;
  let note = "";
  if (action.kind === "compensate" && !r.compEntitlementId) {
    // لو الكود مرشح للغلق بسبب تكرار الاسترداد ومستني إجراء، أو اتقرر «التغاضي» بعد الاسترداد ده ← مفيش تعويض
    const blocked = await tx.refundRepeat.findFirst({ where: { caseCode: r.caseCode, serviceId: line.serviceId, OR: [{ status: "pending" }, { status: "waived", decidedAt: { gte: r.createdAt } }] } });
    if (blocked) throw new Error(`الكود ${r.caseCode} مرشح للغلق بسبب تكرار الاسترداد — اختاري الإجراء من «قائمة الغلق» الأول.`);
    const cm = currentMonth();
    const label = `بدل استرداد شهر ${fmtMonth(r.month)}`;
    const nl = await tx.decisionLine.create({ data: {
      decisionId: line.decisionId, caseCode: r.caseCode, serviceId: line.serviceId, amount: r.amount, months: 1, startMonth: cm, endMonth: cm,
      beneficiary: line.beneficiary, category: line.category, note: label, mismatchNote: label,
      recvMethod: line.recvMethod, recvName: line.recvName, recvPhone: line.recvPhone, recvIdNo: line.recvIdNo, recvBranch: line.recvBranch,
      idExpiry: line.idExpiry, residencyStatus: line.residencyStatus, residencyExpiry: line.residencyExpiry,
    } });
    const ne = await tx.entitlement.create({ data: { lineId: nl.id, decisionId: line.decisionId, caseCode: r.caseCode, month: cm, baseAmount: r.amount, amount: r.amount, needsConfirm: !!opts.needsConfirm, createdById: userId } });
    await tx.refund.update({ where: { id: r.id }, data: { compEntitlementId: ne.id } });
    note = `${label} · ${money(Number(r.amount))} ج في ${fmtMonth(cm)}`;
  }
  if (action.kind === "stop" && line.status === "active" && !line.stoppedAt) {
    const why = `إيقاف بسبب استرداد ${fmtMonth(r.month)} (${r.reason}) — لحد مراجعة الحالة`;
    await tx.decisionLine.update({ where: { id: line.id }, data: { status: "stopped", stoppedAt: new Date(), stoppedById: userId, stopReason: why } });
    const ents = await tx.entitlement.findMany({ where: { lineId: line.id, sentAt: null, legacySent: false, stoppedAt: null }, select: { id: true } });
    if (ents.length) {
      await tx.entitlement.updateMany({ where: { id: { in: ents.map((x) => x.id) } }, data: { stoppedAt: new Date(), stoppedReason: why } });
      await tx.task.updateMany({ where: { entitlementId: { in: ents.map((x) => x.id) }, status: { in: ["new", "in_progress", "stuck"] } }, data: { status: "cancelled", result: `أُلغيت: ${why}` } });
    }
    note = `الخدمة اتوقفت${ents.length ? ` و${ents.length} شهر ما اتبعتش اتوقف` : ""}`;
  }
  await tx.refund.update({ where: { id: r.id }, data: { actionKey: action.key, actedAt: new Date(), actedById: userId, settlement: "settled", settledAt: new Date(), settledById: userId } });
  await logAudit(tx, userId, "refund_action", r.caseCode, { month: r.month, service: line.service.name, amount: Number(r.amount), action: action.label, note });
  return note;
}

/** خصم درجات الموظف: ملاحظة جودة (عشان الاعتراض من «ملاحظاتي») — الاعتراض المقبول بيلغيها والخصم بيرجع */
export async function chargeStaff(tx: Tx, refundId: string, reason: RefundReason, followDefault: string, userId: string) {
  if (!reason.staff || !reason.part || !reason.points) return null;
  const r = await tx.refund.findUniqueOrThrow({ where: { id: refundId }, include: { entitlement: { include: { line: { include: { service: true } } } } } });
  const who = await responsibleOf(tx, r.entitlementId, reason, followDefault);
  if (!who.staffId) return null;
  const fd = await tx.qaFinding.create({ data: {
    caseCode: r.caseCode, itemCode: "استرداد", itemRef: PART_LABELS[reason.part], severity: "minor", staffId: who.staffId, lineId: r.entitlement.lineId, source: "refund",
    description: `استرداد ${money(Number(r.amount))} ج (${r.entitlement.line.service.name} · ${fmtMonth(r.month)}) — السبب: ${reason.label} · خصم ${reason.points} درجة من تقييم ${PART_LABELS[reason.part]} (${who.why})`,
    createdById: userId,
  } });
  await tx.refund.update({ where: { id: refundId }, data: { staffId: who.staffId, staffPart: reason.part, points: reason.points, findingId: fd.id } });
  await logAudit(tx, userId, "refund_staff_charge", r.caseCode, { month: r.month, staff: who.staffId, part: reason.part, points: reason.points, reason: reason.label, why: who.why, finding: fd.no });
  return who;
}

/** تكرار الاسترداد: نفس الكود ونفس الخدمة في (repeatMonths) شهور أو أكتر — بعد آخر «تغاضي» — بيتعمل ترشيح مستني إجراء */
export async function checkRepeat(tx: Tx, caseCode: string, serviceId: string, cfg: RefundCfg) {
  const open = await tx.refundRepeat.findFirst({ where: { caseCode, serviceId, status: "pending" } });
  const lastWaive = await tx.refundRepeat.findFirst({ where: { caseCode, serviceId, status: { in: ["waived", "closed"] } }, orderBy: { decidedAt: "desc" } });
  const refunds = await tx.refund.findMany({
    where: { caseCode, entitlement: { line: { serviceId } }, ...(lastWaive?.decidedAt ? { createdAt: { gt: lastWaive.decidedAt } } : {}) },
    orderBy: { month: "asc" }, select: { month: true, amount: true, reason: true },
  });
  const byMonth = new Map<string, { month: string; amount: number; reason: string }>();
  for (const x of refunds) { const b = byMonth.get(x.month) ?? { month: x.month, amount: 0, reason: "" }; b.amount += Number(x.amount); b.reason = [b.reason, x.reason].filter(Boolean).join(" · "); byMonth.set(x.month, b); }
  const months = [...byMonth.values()];
  if (months.length < cfg.repeatMonths) return null;
  if (open) { await tx.refundRepeat.update({ where: { id: open.id }, data: { months } }); return open.id; }
  const rr = await tx.refundRepeat.create({ data: { caseCode, serviceId, months } });
  return rr.id;
}

/** الأكواد+الخدمات المرشحة للغلق ومستنية إجراء ← مابتدخلش دفعة */
export async function refundHeldIds(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT e.id FROM "Entitlement" e JOIN "DecisionLine" l ON l.id = e."lineId"
    JOIN "RefundRepeat" x ON x."caseCode" = e."caseCode" AND x."serviceId" = l."serviceId" AND x.status = 'pending'
    WHERE e.id = ANY(${ids})`;
  return new Set(rows.map((r) => r.id));
}

export const nextMonthOf = (m: string) => addMonths(m, 1);

/** خصومات الموظفين بسبب الاستردادات في شهر (الاسترداد بشهر الاستحقاق) — الاعتراض المقبول بيرجّع الخصم */
export type StaffRefund = { id: string; caseCode: string; reason: string; part: string; points: number; amount: number; service: string; voided: boolean; findingNo: number | null };
export async function staffRefunds(m: string): Promise<Map<string, StaffRefund[]>> {
  const rows = await prisma.refund.findMany({ where: { month: m, staffId: { not: null } }, orderBy: { createdAt: "asc" }, include: { entitlement: { select: { line: { select: { service: { select: { name: true } } } } } } } });
  const fs = await prisma.qaFinding.findMany({ where: { id: { in: rows.map((r) => r.findingId).filter((x): x is string => !!x) } }, select: { id: true, voided: true, no: true } });
  const out = new Map<string, StaffRefund[]>();
  for (const r of rows) {
    const f = fs.find((x) => x.id === r.findingId);
    const list = out.get(r.staffId!) ?? [];
    list.push({ id: r.id, caseCode: r.caseCode, reason: r.reason, part: r.staffPart, points: r.points, amount: Number(r.amount), service: r.entitlement.line.service.name, voided: !!f?.voided, findingNo: f?.no ?? null });
    out.set(r.staffId!, list);
  }
  return out;
}

/** الاستردادات حسب الخدمة وحسب السبب (للتقرير الشهري) */
export async function refundBreakdown(m: string) {
  const rows = await prisma.refund.findMany({ where: { month: m }, select: { amount: true, reason: true, type: true, entitlement: { select: { line: { select: { service: { select: { name: true } } } } } } } });
  const agg = (key: (r: (typeof rows)[number]) => string) => {
    const mp = new Map<string, { n: number; amount: number; full: number }>();
    for (const r of rows) { const k = key(r) || "—"; const b = mp.get(k) ?? { n: 0, amount: 0, full: 0 }; b.n++; b.amount += Number(r.amount); if (r.type === "full") b.full++; mp.set(k, b); }
    return [...mp.entries()].sort((a, b) => b[1].amount - a[1].amount);
  };
  return { bySvc: agg((r) => r.entitlement.line.service.name), byReason: agg((r) => r.reason), total: rows.length };
}
