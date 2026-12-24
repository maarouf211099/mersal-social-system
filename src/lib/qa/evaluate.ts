import "server-only";
import type { QaItem, QaSampleCase, QaVerdict } from "@prisma/client";
import { prisma } from "../prisma";
import { addMonths, todayISO, toIdx } from "../months";
import { NOTPAID_REASONS, REFUND_REASONS } from "../constants";
import { getSettings } from "../settings";
import { getQaConfig, getQaMonth, integrations, opsMonthOf, type QaConfig } from "./config";
import { applicable, ensureMatrix } from "./matrix";

/** حكم مقترح: null = مفيش حكم آلي (بند بشري أو مصدره مش مربوط) — المراجع بيقرر */
export type Proposal = { proposed: QaVerdict | null; reason: string; evidence: Record<string, unknown> };
const P = (proposed: QaVerdict | null, reason: string, evidence: Record<string, unknown> = {}): Proposal => ({ proposed, reason, evidence });
const day = (d: Date | null | undefined) => (d ? todayISO(d) : null);
const RANK: Record<QaVerdict, number> = { fail: 4, nv: 3, partial: 2, ok: 1, na: 0 };
const worst = (vs: QaVerdict[]) => vs.reduce<QaVerdict>((a, b) => (RANK[b] > RANK[a] ? b : a), "na");

async function load(sc: QaSampleCase) {
  const line = sc.lineId ? await prisma.decisionLine.findUnique({
    where: { id: sc.lineId },
    select: {
      id: true, amount: true, startMonth: true, endMonth: true, extendedBy: true, mismatchNote: true,
      decision: { select: { issueDate: true, renewalStatus: true, renewalAt: true } },
      entitlements: {
        where: { month: { lte: sc.month } }, orderBy: { month: "asc" },
        select: {
          id: true, month: true, amount: true, sentAt: true, confirmedAt: true, needsConfirm: true, followResult: true, followAt: true,
          stuckAt: true, stuckReason: true, notPaidReason: true, stoppedAt: true, stoppedReason: true, deferredAt: true, deferReason: true,
          settledHow: true, settledAt: true, legacySent: true,
          attempts: { where: { voided: false }, orderBy: { createdAt: "asc" }, select: { createdAt: true, answered: true, kind: true } },
          transfer: { select: { amount: true, date: true } },
          batch: { select: { createdAt: true, code: true } },
          refunds: { select: { reason: true, date: true, settledAt: true, how: true, amount: true } },
        },
      },
    },
  }) : null;
  const item = sc.inKindId ? await prisma.inKindItem.findUnique({
    where: { id: sc.inKindId },
    select: { qty: true, source: true, startedAt: true, toPurchaseAt: true, receivedAt: true, purchaseRef: true, orderAt: true, signedReceipt: true, receiptRef: true, autoPurchase: true },
  }) : null;
  const ops = await prisma.operation.findMany({ where: { caseCode: sc.caseCode }, select: { type: true, date: true, status: true } });
  return { line, item, ops };
}
type Ctx = Awaited<ReturnType<typeof load>> & { sc: QaSampleCase; cfg: QaConfig; inkindDays: number };
type Ent = NonNullable<Ctx["line"]>["entitlements"][number];

const sent = (c: Ctx) => (c.line?.entitlements ?? []).filter((e) => e.sentAt);
const unanswered = (e: Ent) => e.attempts.length > 0 && !e.attempts.some((a) => a.answered);

/** ك-06 / ز-03: أول مكالمة قبل الإرسال في كل شهر */
function callBeforeSend(c: Ctx): Proposal {
  const months = sent(c);
  if (!months.length) return P("nv", "مفيش شهر اتبعت متسجل للخدمة دي.");
  const per = months.map((e) => {
    const first = e.attempts[0];
    if (!first) return { month: e.month, v: "nv" as QaVerdict, sentAt: day(e.sentAt), firstCall: null, attempts: 0 };
    const upto = e.attempts.findIndex((a) => a.answered);
    const before = e.attempts.filter((a) => a.createdAt <= e.sentAt!);
    const tries = (upto >= 0 ? e.attempts.slice(0, upto + 1) : e.attempts).filter((a) => a.createdAt <= e.sentAt!).length;
    const v: QaVerdict = first.createdAt > e.sentAt! ? "fail" : tries > 3 ? "partial" : "ok";
    return { month: e.month, v, sentAt: day(e.sentAt), firstCall: day(first.createdAt), attempts: before.length };
  });
  const v = worst(per.map((x) => x.v));
  const bad = per.filter((x) => x.v === v);
  const reason = {
    fail: `أول مكالمة بعد الإرسال في ${bad.map((x) => `${x.month} (مكالمة ${x.firstCall} · إرسال ${x.sentAt})`).join("، ")}`,
    nv: `تاريخ المكالمة مش متسجل في ${bad.map((x) => x.month).join("، ")} — قصور توثيق`,
    partial: `أكتر من 3 محاولات قبل الإرسال في ${bad.map((x) => x.month).join("، ")}`,
    ok: "أول مكالمة قبل الإرسال في كل الشهور", na: "",
  }[v];
  return P(v, reason, { months: per });
}

/** ك-09: شهر «لا رد» ما اتصرفش من غير تأكيد موثق */
function noAnswerPaid(c: Ctx): Proposal {
  const months = sent(c).filter((e) => unanswered(e) || e.followResult === "no_answer");
  if (!months.length) return P("na", "مفيش شهور نتيجتها «لا رد».");
  const per = months.map((e) => ({ month: e.month, paid: !!(e.transfer || e.sentAt), confirmedAt: day(e.confirmedAt), attempts: e.attempts.length, follow: e.followResult }));
  const bad = per.filter((x) => x.paid && !x.confirmedAt);
  return bad.length
    ? P("fail", `اتصرف في شهر «لا رد» من غير تأكيد موثق: ${bad.map((x) => x.month).join("، ")}`, { months: per })
    : P("ok", "شهور «لا رد» اتصرفت بعد تأكيد موثق", { months: per });
}

function firstMonths(c: Ctx) {
  const l = c.line!;
  const e1 = l.entitlements.find((e) => e.month === l.startMonth);
  const e2 = l.entitlements.find((e) => e.month === addMonths(l.startMonth, 1));
  return { e1, e2 };
}
/** ك-02: أول شهر — ردت أو 3 محاولات */
function firstMonth(c: Ctx): Proposal {
  if (!c.line) return P("na", "مش خدمة قرار.");
  const { e1 } = firstMonths(c);
  if (!e1) return P("nv", `مفيش استحقاق متسجل لأول شهر (${c.line.startMonth}).`);
  const n = e1.attempts.length, ans = e1.attempts.some((a) => a.answered);
  const ev = { month: e1.month, attempts: n, answered: ans };
  if (!n) return P("nv", "مفيش محاولات اتصال متسجلة في أول شهر.", ev);
  return ans || n >= 3 ? P("ok", ans ? "الحالة ردت في أول شهر" : `${n} محاولات في أول شهر`, ev) : P("fail", `لا رد بـ${n} محاولة بس في أول شهر`, ev);
}
/** ك-03: أول شهر لا رد ← تواصل في الشهر التاني (6 محاولات إجمالي) */
function secondMonth(c: Ctx): Proposal {
  if (!c.line) return P("na", "مش خدمة قرار.");
  const { e1, e2 } = firstMonths(c);
  if (!e1) return P("nv", "مفيش استحقاق لأول شهر.");
  if (!e1.attempts.length) return P("nv", "مفيش محاولات متسجلة في أول شهر.");
  if (e1.attempts.some((a) => a.answered)) return P("na", "الحالة ردت في أول شهر.");
  if (toIdx(c.sc.month) < toIdx(addMonths(c.line.startMonth, 1))) return P("na", "الشهر التاني لسه ماجاش.");
  if (!e2) return P("nv", "مفيش استحقاق متسجل للشهر التاني.");
  const total = e1.attempts.length + e2.attempts.length, ans = e2.attempts.some((a) => a.answered);
  const ev = { first: e1.attempts.length, second: e2.attempts.length, answered2: ans };
  return ans || total >= 6 ? P("ok", ans ? "اتواصلت في الشهر التاني" : `${total} محاولات في أول شهرين`, ev) : P("fail", `${total} محاولات بس في أول شهرين من غير رد`, ev);
}
/** ك-04: 6 محاولات من غير رد ← إحالة للأبحاث */
function research(c: Ctx): Proposal {
  const atts = (c.line?.entitlements ?? []).flatMap((e) => e.attempts).sort((a, b) => +a.createdAt - +b.createdAt);
  const lastAns = atts.map((a) => a.answered).lastIndexOf(true);
  const run = atts.slice(lastAns + 1);
  if (run.length < 6) return P("na", `مفيش 6 محاولات متتالية من غير رد (${run.length}).`);
  const sixth = run[5].createdAt;
  const ref = c.line!.decision.renewalStatus !== "none" || c.ops.some((o) => /بحث|أبحاث|المناقشة/.test(o.type) && o.date >= new Date(sixth.toISOString().slice(0, 10)));
  return ref ? P("ok", "اتحالت للأبحاث بعد 6 محاولات", { attempts: run.length, sixth: day(sixth) })
    : P("fail", `${run.length} محاولات من غير رد ومفيش إحالة لإدارة الأبحاث`, { attempts: run.length, sixth: day(sixth) });
}
/** ص-11 / ز-05: شهر صرفه ما تمش ← السبب متسجل */
function failedReason(c: Ctx): Proposal {
  const bad = (c.line?.entitlements ?? []).filter((e) => e.stuckAt || e.followResult === "not_received" || e.stoppedAt || e.deferredAt);
  if (!bad.length) return P("na", "مفيش شهور صرفها ما تمش.");
  const per = bad.map((e) => ({ month: e.month, reason: !!(e.stuckReason || e.notPaidReason || e.stoppedReason || e.deferReason) }));
  const miss = per.filter((x) => !x.reason);
  return miss.length ? P("fail", `مفيش سبب متسجل لعدم الصرف في ${miss.map((x) => x.month).join("، ")}`, { months: per }) : P("ok", "كل شهر ما اتصرفش ليه سبب متسجل", { months: per });
}
/** ص-01 / ص-02 / ح-02: إيميل إذن الصرف يوم 20 أو قبله */
async function permit(c: Ctx): Promise<Proposal> {
  const om = opsMonthOf(c.cfg, c.sc.month);
  const cal = await getQaMonth(om);
  const d = cal.permit[c.sc.serviceGroup];
  if (!d) return P(null, integrations().m365 ? "مالقيناش إيميل إذن الصرف للشهر ده." : `تاريخ إيميل إذن الصرف لـ${c.sc.serviceGroup} (${om}) مش متسجل — Microsoft 365 مش مربوط؛ سجّله في «تقويم الشهر» أو قيّم من الإيميل.`, { opsMonth: om });
  const deadline = `${om}-${String(c.cfg.permitDay).padStart(2, "0")}`;
  return d <= deadline ? P("ok", `الإذن اتبعت ${d} (الميعاد ${deadline})`, { permit: d, deadline }) : P("fail", `الإذن اتبعت ${d} بعد الميعاد ${deadline}`, { permit: d, deadline });
}
/** ص-12: إرسال الدفعة يوم 22 */
async function batchDay(c: Ctx): Promise<Proposal> {
  const e = c.line?.entitlements.find((x) => x.month === c.sc.month);
  if (!e?.sentAt) return P("nv", "مفيش إرسال متسجل للشهر.");
  if (!e.batch) return P("nv", e.legacySent ? "مستورد كـ«تم الإرسال» من غير دفعة." : "الإرسال من غير دفعة صرف متسجلة.");
  const om = opsMonthOf(c.cfg, c.sc.month);
  const deadline = `${om}-${String(c.cfg.batchDay).padStart(2, "0")}`;
  const at = day(e.batch.createdAt)!;
  const ev = { batch: e.batch.code, sentOn: at, deadline };
  if (at <= deadline) return P("ok", `الدفعة اتبعتت ${at}`, ev);
  const cal = await getQaMonth(om);
  const pd = cal.permit[c.sc.serviceGroup];
  if (cal.accountsDelay && pd && pd <= `${om}-${String(c.cfg.permitDay).padStart(2, "0")}`)
    return P("na", `الدفعة اتأخرت (${at}) من الحسابات والإذن اتبعت ${pd} — مابتتحسبش على الإدارة`, { ...ev, permit: pd });
  return P("fail", `الدفعة اتبعتت ${at} بعد ${deadline}`, ev);
}
/** التعويضات: استرداد اتسوّى + شهور اتسوّت بترحيل/تمديد */
const comps = (c: Ctx) => (c.line?.entitlements ?? []).flatMap((e) => [
  ...e.refunds.map((r) => ({ month: e.month, kind: "refund", reason: r.reason, listed: !!(r as { reasonKey?: string }).reasonKey, at: r.settledAt ?? r.date, how: r.how })),
  ...(e.settledHow && e.settledHow !== "drop" ? [{ month: e.month, kind: "settle", reason: e.notPaidReason || e.stuckReason, at: e.settledAt, how: e.settledHow }] : []),
]);
function compReason(c: Ctx): Proposal {
  const list = comps(c);
  if (!list.length) return P("na", "مفيش تعويض على الخدمة.");
  const allowed = [...REFUND_REASONS.filter((r) => r !== "سبب آخر"), ...NOTPAID_REASONS];
  const per = list.map((x) => ({ month: x.month, kind: x.kind, v: (!x.reason ? "fail" : allowed.includes(x.reason) || ("listed" in x && x.listed) ? "ok" : x.reason === "سبب آخر" ? "partial" : "fail") as QaVerdict }));
  const v = worst(per.map((x) => x.v));
  return P(v, v === "ok" ? "كل أسباب التعويض من القائمة المسموحة" : v === "partial" ? "تعويض بـ«سبب آخر» — راجع السبب" : `سبب تعويض مش من القائمة أو فاضي في ${per.filter((x) => x.v === "fail").map((x) => x.month).join("، ")}`, { items: per });
}
function compMonths(c: Ctx): Proposal {
  const ext = (c.line?.entitlements ?? []).filter((e) => e.settledHow === "extend").length;
  if (!ext && !(c.line?.extendedBy)) return P("na", "مفيش تعويض بالتمديد.");
  const ev = { extendedMonths: ext, lineExtendedBy: c.line!.extendedBy };
  return ext === c.line!.extendedBy ? P("ok", `التمديد ${ext} شهر = الشهور اللي ما اتصرفتش`, ev) : P("fail", `الخدمة اتمددت ${c.line!.extendedBy} شهر والشهور المعوّضة ${ext}`, ev);
}
function compAfterEnd(c: Ctx): Proposal {
  const list = comps(c).filter((x) => x.at);
  if (!list.length) return P("na", "مفيش تعويض على الخدمة.");
  const limit = addMonths(c.line!.endMonth, 2);
  const late = list.filter((x) => todayISO(x.at!).slice(0, 7) > limit);
  return late.length ? P("fail", `تعويض بعد ما القرار خلص بأكتر من شهرين (نهاية ${c.line!.endMonth})`, { end: c.line!.endMonth, at: late.map((x) => day(x.at)) })
    : P("ok", "كل التعويضات في حدود شهرين من نهاية القرار", { end: c.line!.endMonth });
}
/** ع-02: التحويل للشراء خلال 40 يوم */
function toPurchase(c: Ctx): Proposal {
  const it = c.item;
  if (!it) return P("na", "مش بند عيني.");
  const days = (a: Date, b: Date) => Math.floor((+b - +a) / 864e5);
  if (it.source === "donation") return P("na", "اتنفذ من التبرعات.", { receivedAt: day(it.receivedAt) });
  if (!it.toPurchaseAt) return P("nv", "تاريخ التحويل للشراء مش متسجل.");
  const n = days(it.startedAt, it.toPurchaseAt);
  const ev = { listedAt: day(it.startedAt), toPurchaseAt: day(it.toPurchaseAt), days: n, auto: it.autoPurchase };
  return n <= c.inkindDays ? P("ok", `اتحولت للشراء بعد ${n} يوم`, ev) : P("fail", `اتحولت للشراء بعد ${n} يوم (الحد ${c.inkindDays})`, ev);
}
function receipt(c: Ctx): Proposal {
  const it = c.item;
  if (!it) return P("na", "مش بند عيني.");
  if (it.signedReceipt && it.receiptRef) return P("ok", "إيصال موقّع ومرجعه متسجل", { ref: true });
  if (it.signedReceipt) return P("partial", "إيصال موقّع من غير مرجع", { ref: false });
  return P("nv", "مفيش إيصال استلام موقّع متسجل — قصور توثيق");
}
function odoo(c: Ctx): Proposal {
  const ev = c.item ? { purchaseRef: !!c.item.purchaseRef, orderAt: day(c.item.orderAt), receivedAt: day(c.item.receivedAt), qty: c.item.qty } : {};
  return P(null, integrations().odoo ? "قاعدة Odoo لسه ما اتفعّلتش — قيّم من طلب Odoo." : "Odoo مش مربوط بسيستم الخدمات — قيّم من طلب Odoo بكود الحالة.", ev);
}
function complaintReply(c: Ctx): Proposal {
  const cs = c.ops.filter((o) => /شكو/.test(o.type));
  if (!cs.length) return P("na", "مفيش شكاوى على الحالة.");
  return P(null, "سجل الشكاوى على Odoo مش مربوط — قيّم مدة الرد (يومين عمل).", { complaints: cs.map((x) => day(x.date)) });
}
function complaintEmail(c: Ctx): Proposal {
  return P(null, integrations().m365 ? "قيّم من صندوق بريد الفريق." : "Microsoft 365 مش مربوط — قيّم من صندوق بريد الفريق.", { complaints: c.ops.filter((o) => /شكو/.test(o.type)).length });
}
/** ص-08 (آلي + بشري): الصرف مطابق للقرار */
function matchesDecision(c: Ctx): Proposal {
  const e = c.line?.entitlements.find((x) => x.month === c.sc.month);
  if (!e) return P(null, "مش خدمة قرار — قيّم يدوي.");
  const base = Number(c.line!.amount), amt = Number(e.amount), tr = e.transfer ? Number(e.transfer.amount) : null;
  const ev = { decision: base, entitlement: amt, transfer: tr, mismatch: !!c.line!.mismatchNote };
  if (tr != null && tr !== amt) return P("fail", `التحويل ${tr} مختلف عن الاستحقاق ${amt}`, ev);
  if (amt !== base) return P("partial", `الاستحقاق ${amt} مختلف عن قيمة القرار ${base} (ترحيل/تعديل؟) — راجع`, ev);
  return P("ok", "القيمة مطابقة للقرار", ev);
}

const RULES: Record<string, (c: Ctx) => Proposal | Promise<Proposal>> = {
  "ك-06": callBeforeSend, "ز-03": callBeforeSend, "ك-09": noAnswerPaid, "ك-02": firstMonth, "ك-03": secondMonth, "ك-04": research,
  "ص-11": failedReason, "ز-05": failedReason, "ص-01": permit, "ص-02": permit, "ح-02": permit, "ص-12": batchDay,
  "ر-03": compReason, "ر-04": compMonths, "ر-05": compAfterEnd, "ع-02": toPurchase, "ع-07": receipt,
  "ع-03": odoo, "ع-04": odoo, "ع-05": odoo, "م-02": odoo, "م-03": odoo, "س-01": odoo, "ب-02": complaintReply, "ب-04": complaintEmail, "ص-08": matchesDecision,
};

function humanEvidence(c: Ctx) {
  const ents = c.line?.entitlements ?? [];
  return { months: ents.length, attempts: ents.reduce((s, e) => s + e.attempts.length, 0), operations: c.ops.length };
}

/** تقييم آلي لعملية في العينة: بيحدّث «المقترح» بس — حكم المراجع ما بيتلمسش */
export async function evaluateCase(sc: QaSampleCase) {
  await ensureMatrix();
  const [cfg, items, settings, data] = await Promise.all([getQaConfig(), prisma.qaItem.findMany(), getSettings(), load(sc)]);
  const ctx: Ctx = { ...data, sc, cfg, inkindDays: settings.inkindDays };
  const list = applicable(items, sc.serviceGroup, sc.executedAt);
  const out: { item: QaItem; p: Proposal }[] = [];
  for (const it of list) {
    const rule = RULES[it.code];
    let p: Proposal;
    if (it.check === "human") p = P(null, "بند بشري — قيّمه من الأدلة المتاحة.", humanEvidence(ctx));
    else if (!rule) p = P(null, "مفيش قاعدة آلية للبند ده — قيّمه يدوي.", humanEvidence(ctx));
    else p = await rule(ctx);
    out.push({ item: it, p });
  }
  await prisma.$transaction(async (tx) => {
    for (const { item, p } of out) {
      await tx.qaResult.upsert({
        where: { sampleCaseId_itemId: { sampleCaseId: sc.id, itemId: item.id } },
        create: { sampleCaseId: sc.id, itemId: item.id, itemCode: item.code, itemVersion: item.version, proposed: p.proposed, proposedReason: p.reason, evidence: p.evidence as never },
        update: { proposed: p.proposed, proposedReason: p.reason, evidence: p.evidence as never },
      });
    }
    await tx.qaSampleCase.update({ where: { id: sc.id }, data: { evaluatedAt: new Date() } });
  });
  return out.length;
}
