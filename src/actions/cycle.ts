"use server";

import { applyRefundAction, chargeStaff, checkRepeat, refundHeldIds } from "@/lib/refunds";
import { getRefundCfg } from "@/lib/refund-cfg-db";
import { findByLabel } from "@/lib/refund-cfg";
import { excludedEntitlementIds, excludedLineIds } from "@/lib/exclusions";
import { prisma } from "@/lib/prisma";
import { Prisma, type SettleHow } from "@prisma/client";
import { SKIP_PREFIX, SKIP_STOP_WAS, SKIP_TASK_PREFIX, reopenSkip } from "@/lib/undo-op";
import { addDays, dateOf, fail, num, run, str, strs, type State } from "@/lib/action";
import { AUTO_OPS, POLICY_LABELS, RECV_METHODS, WALLET_METHODS } from "@/lib/constants";
import { applyCaseChanges, applyLineRecv, readCaseFields, readRecvFields } from "@/lib/case-changes";
import { loadEnt, loadEnts } from "@/lib/entitlements";
import { logAudit, logOp } from "@/lib/ops";
import { addMonths, fmtMonth, isMonth } from "@/lib/months";
import { isInKindService } from "@/lib/inkind";
import { getSettings } from "@/lib/settings";
import { can } from "@/lib/perms";
import { canFollow, canSend, followRequired, type Kind } from "@/lib/stage";
import { money } from "@/lib/format";
import { dupText, findDuplicates } from "@/lib/duplicates";
import { mergeOv, ovOf, pickRecv, recvMissing, type OvFields } from "@/lib/recv";
import { ACTIVE_SERVICE, cycleList } from "@/lib/cycle-list";

type Tx = Prisma.TransactionClient;
const due = (days: number) => addDays(new Date(), days);
/** قيمة عمود override (JSON) — null بيتكتب DbNull */
const ovData = (ov: unknown) => (ov ? (ov as Prisma.InputJsonValue) : Prisma.DbNull);

/** المبلغ غير المستلم في استحقاق (للترحيل) */
async function unreceivedOf(tx: Tx, entId: string) {
  const e = await tx.entitlement.findUniqueOrThrow({ where: { id: entId }, include: { refunds: true, transfer: true } });
  const refunded = e.refunds.reduce((s, r) => s + Number(r.amount), 0);
  const received = e.followResult === "received" ? Math.max(0, Number(e.transfer?.amount ?? e.amount) - refunded) : 0;
  return Math.max(0, Number(e.amount) - received);
}

/** يطبق سياسة الشهر غير المستلم: ترحيل على استحقاق لاحق، أو تمديد الخدمة، أو لا شيء — مرة واحدة فقط */
async function applyPolicy(tx: Tx, prevId: string, how: SettleHow, userId: string, note: string, targetId?: string) {
  const prev = await tx.entitlement.findUniqueOrThrow({ where: { id: prevId } });
  if (prev.settledHow) return; // اتسوّى قبل كده — لا يُعوَّض مرتين
  await tx.entitlement.update({ where: { id: prevId }, data: { settledHow: how, settledAt: new Date(), settledById: userId, settledNote: note } });
  if (how === "extend") {
    const l = await tx.decisionLine.findUniqueOrThrow({ where: { id: prev.lineId } });
    await tx.decisionLine.update({ where: { id: l.id }, data: { endMonth: addMonths(l.endMonth, 1), extendedBy: { increment: 1 } } });
    await logAudit(tx, userId, "line_extended", prev.caseCode, { old: l.endMonth, new: addMonths(l.endMonth, 1), for: prev.month });
  }
  if (how === "carry") {
    const target = targetId
      ? await tx.entitlement.findUnique({ where: { id: targetId } })
      : await tx.entitlement.findUnique({ where: { lineId_month: { lineId: prev.lineId, month: addMonths(prev.month, 1) } } });
    if (target && !target.sentAt && !target.carriedFromId) {
      const amt = await unreceivedOf(tx, prevId);
      if (amt > 0) await tx.entitlement.update({ where: { id: target.id }, data: { amount: { increment: amt }, carriedAmount: amt, carriedFromId: prevId } });
    }
    // لو الشهر التالي لسه ما اتولدش، التوليد هيضيف المبلغ (carriedFromId)
  }
}

// ───────────── توليد استحقاقات الشهر ─────────────
export async function generateMonth(_p: State, f: FormData): Promise<State> {
  return run("generate", async (u) => {
    const m = str(f, "m");
    if (!isMonth(m)) fail("اختار الشهر.");
    const st = await getSettings();
    const lines = await prisma.decisionLine.findMany({
      where: { decision: { status: "active" }, status: "active", stoppedAt: null, startMonth: { lte: m }, endMonth: { gte: m } },
      include: { service: true, decision: true, _count: { select: { entitlements: true } } },
    });
    // الشهري والتغطية: استحقاق كل شهر · مرة واحدة: مرة بس، في أول شهر يتولد فيه جوه مدته (لو ما اتنفذتش في شهر البداية)
    // العيني اللي مرة واحدة مابيدخلش دورة الصرف — بيروح «العيني» (تخصيص التبرعات / الشراء)
    // الخدمة اللي اتستبعدت بقرار لجنة مابيتولدلهاش استحقاق من أول شهر مستحق بعد قرار الاستبعاد
    const excluded = await excludedLineIds(lines.map((l) => l.id), m);
    const eligible = lines.filter((l) => !excluded.has(l.id) && !isInKindService(l.service) && (l.service.cycle !== "once" || l._count.entitlements === 0));
    const existing = new Set((await prisma.entitlement.findMany({ where: { month: m, lineId: { in: eligible.map((l) => l.id) } }, select: { lineId: true } })).map((e) => e.lineId));
    const todo = eligible.filter((l) => !existing.has(l.id));
    if (!todo.length) fail(`لا توجد استحقاقات جديدة لـ${fmtMonth(m)}. لا يُنشأ استحقاق بعد تاريخ نهاية القرار.`);

    const codes = [...new Set(todo.map((l) => l.caseCode))];
    const confirmed = new Set([
      ...(await prisma.case.findMany({ where: { code: { in: codes }, dataConfirmed: true }, select: { code: true } })).map((c) => c.code),
      ...(await prisma.entitlement.findMany({ where: { caseCode: { in: codes }, OR: [{ followResult: "received" }, { legacySent: true }] }, select: { caseCode: true }, distinct: ["caseCode"] })).map((e) => e.caseCode),
    ]);
    // الشهر السابق المُسوّى بالترحيل ولم يُرحّل بعد
    const prevCarry = await prisma.entitlement.findMany({ where: { month: addMonths(m, -1), lineId: { in: todo.map((l) => l.id) }, settledHow: "carry" } });
    const carried = new Set((await prisma.entitlement.findMany({ where: { carriedFromId: { in: prevCarry.map((p) => p.id) } }, select: { carriedFromId: true } })).map((e) => e.carriedFromId));

    // فريق البيانات: الحالات اللي بيانات استلامها ناقصة (حتى لو مؤكدة قبل كده) أو محتاجة تأكيد
    // بيانات الاستلام بتاعة كل خدمة + هاتف الحالة
    const phoneOf = new Map((await prisma.case.findMany({ where: { code: { in: codes } }, select: { code: true, phone: true } })).map((c) => [c.code, c.phone]));
    const missingFor = new Map(todo.map((l) => [l.id, recvMissing({ phone: phoneOf.get(l.caseCode) ?? "", ...pickRecv(l), confirmCall: l.confirmCall }, l.service.kind)]));
    const openDataTask = new Set((await prisma.task.findMany({ where: { kind: "confirm", caseCode: { in: codes }, status: { in: ["new", "in_progress", "stuck"] } }, select: { caseCode: true } })).map((t) => t.caseCode));
    const created = await prisma.$transaction(async (tx) => {
      const confTaskFor = new Set<string>(openDataTask as Set<string>);
      let n = 0, needConf = 0;
      for (const l of todo) {
        const p = prevCarry.find((x) => x.lineId === l.id && !carried.has(x.id));
        const extra = p ? await unreceivedOf(tx, p.id) : 0;
        const needsConfirm = !confirmed.has(l.caseCode);
        const e = await tx.entitlement.create({
          data: { lineId: l.id, decisionId: l.decisionId, caseCode: l.caseCode, month: m, baseAmount: l.amount, amount: Number(l.amount) + extra,
            carriedAmount: extra, carriedFromId: p && extra ? p.id : null, needsConfirm, createdById: u.id },
        });
        n++;
        const miss = missingFor.get(l.id) ?? [];
        if (miss.length) {
          needConf++;
          if (!confTaskFor.has(l.caseCode)) {
            confTaskFor.add(l.caseCode);
            await tx.task.create({ data: { kind: "confirm", title: `استكمال بيانات الاستلام (${l.service.name}): ${miss.join("، ")}`, opType: AUTO_OPS.confirm, caseCode: l.caseCode, entitlementId: e.id, assigneeId: st.assign.confirm || null, dueAt: due(st.confirmDays), createdById: u.id } });
          }
        }
      }
      await logOp(tx, u.id, AUTO_OPS.generate, { dept: fmtMonth(m), result: `${n} استحقاق` });
      await logAudit(tx, u.id, "month_generated", m, { count: n, needConfirm: needConf });
      return { n, needConf };
    }, { timeout: 120_000 });
    return `تم توليد ${created.n} استحقاق لـ${fmtMonth(m)}${created.needConf ? ` · ${created.needConf} بيانات استلامه ناقصة (في «استكمال البيانات»)` : ""}.`;
  });
}

// ───────────── مكالمة تأكيد البيانات ─────────────
export async function confirmData(_p: State, f: FormData): Promise<State> {
  return run("confirm", async (u) => {
    const st = await getSettings();
    const id = str(f, "entId");
    const result = str(f, "result");
    const note = str(f, "note");
    const ent = await loadEnt(id, st.followDays);
    if (!ent) fail("الاستحقاق غير موجود.");
    const e = ent!;
    if (e.stage !== "missing") fail("بيانات الاستلام لهذه الحالة مكتملة بالفعل.");
    if (!result) fail("اختار نتيجة المكالمة.");
    if (result === "no_answer") {
      const tries = await prisma.contactAttempt.count({ where: { entitlement: { caseCode: e.caseCode }, kind: "confirm", voided: false, answered: false, createdAt: { gte: addDays(new Date(), -40) } } });
      await prisma.$transaction(async (tx) => {
        await tx.contactAttempt.create({ data: { entitlementId: id, kind: "confirm", answered: false, result: "لم يرد", note, userId: u.id } });
        const n = tries + 1;
        await tx.task.updateMany({ where: { kind: "confirm", caseCode: e.caseCode, status: { in: ["new", "in_progress"] } }, data: n >= 3 ? { status: "stuck", result: "3 محاولات بدون رد" } : { status: "in_progress", startedAt: new Date() } });
        await logOp(tx, u.id, AUTO_OPS.confirm, { caseCode: e.caseCode, result: `لم يرد (محاولة ${n})`, notes: note, ref: id });
        await logAudit(tx, u.id, "confirm_no_answer", e.caseCode, { attempt: n });
      });
      return tries + 1 >= 3 ? "3 محاولات بدون رد. لو الشهر عدّى من غير ما نوصل للحالة هتظهر في «قائمة الغلق»." : `سُجلت المحاولة ${tries + 1}.`;
    }
    const patch = readCaseFields(f); // الهواتف (على الحالة)
    const recvPatch = readRecvFields(f); // بيانات الاستلام (على الخدمة دي)
    // «للشهر ده بس» (الافتراضي): التعديل بيتحفظ على استحقاق الشهر — الحالة والقرار والشهور التانية زي ما هي
    const monthOnly = str(f, "scope") !== "all";
    const c0 = await prisma.case.findUniqueOrThrow({ where: { code: e.caseCode } });
    const base = { ...pickRecv(e.line), phone: c0.phone, phone2: c0.phone2 };
    const monthPatch: OvFields = { ...recvPatch, ...(f.has("phone") ? { phone: String(patch.phone ?? "") } : {}), ...(f.has("phone2") ? { phone2: String(patch.phone2 ?? "") } : {}) };
    const newOv = monthOnly ? mergeOv(base, e.override, monthPatch, { note: note || undefined }) : e.override;
    const eff = monthOnly ? { ...base, ...ovOf(newOv) } : { ...base, ...ovOf(e.override), ...recvPatch, phone: String(patch.phone ?? ovOf(e.override).phone ?? c0.phone) };
    const recvAfter = pickRecv(eff);
    const phone = eff.phone ?? "";
    const miss = recvMissing({ phone, ...recvAfter }, e.kind);
    if (e.kind === "financial" && !miss.length) {
      if (!RECV_METHODS.includes(recvAfter.recvMethod)) fail("طريقة الاستلام مطلوبة قبل الإرسال للصرف.");
      if (WALLET_METHODS.includes(recvAfter.recvMethod) && !recvAfter.recvPhone) fail("رقم المحفظة / الاستلام مطلوب.");
    }
    // «نفس البيانات لخدمات تانية» للحالة (اختياري)
    const alsoIds = f.getAll("alsoLines").map(String).filter((x) => x && x !== e.lineId);
    const also = alsoIds.length ? (await prisma.decisionLine.findMany({ where: { id: { in: alsoIds }, caseCode: e.caseCode }, select: { id: true } })).map((l) => l.id) : [];
    const lineIds = [e.lineId, ...also];
    const src = `مكالمة استكمال / تأكيد بيانات · ${e.serviceName}`;
    // للشهر بس: الخدمات التانية بتاخد نفس التعديل على استحقاقها في نفس الشهر
    const alsoEnts = monthOnly && also.length ? await prisma.entitlement.findMany({ where: { lineId: { in: also }, month: e.month }, include: { line: true } }) : [];
    await prisma.$transaction(async (tx) => {
      if (monthOnly) {
        await tx.entitlement.update({ where: { id }, data: { override: ovData(newOv), overrideAt: new Date(), overrideById: u.id } });
        for (const ae of alsoEnts) {
          const ov2 = mergeOv({ ...pickRecv(ae.line), phone: c0.phone, phone2: c0.phone2 }, ae.override, { ...recvAfter, ...(monthPatch.phone !== undefined ? { phone: monthPatch.phone } : {}) }, { note: note || undefined });
          await tx.entitlement.update({ where: { id: ae.id }, data: { override: ovData(ov2), overrideAt: new Date(), overrideById: u.id } });
        }
      } else {
        await applyCaseChanges(tx, e.caseCode, patch, u.id, src);
        await applyLineRecv(tx, e.lineId, recvPatch, u.id, src);
        for (const lid of also) await applyLineRecv(tx, lid, recvAfter, u.id, `${src} (نفس البيانات)`);
        // تعديل الشهر اللي بقى زي البيانات الدائمة الجديدة بيتشال
        if (e.override) {
          const nb = { ...base, ...recvPatch, ...(f.has("phone") ? { phone: String(patch.phone ?? "") } : {}), ...(f.has("phone2") ? { phone2: String(patch.phone2 ?? "") } : {}) };
          await tx.entitlement.update({ where: { id }, data: { override: ovData(mergeOv(nb, e.override, {})) } });
        }
      }
      await tx.contactAttempt.create({ data: { entitlementId: id, kind: "confirm", answered: true, result: (miss.length ? `تم الرد · لسه ناقص: ${miss.join("، ")}` : result === "updated" ? "تم الرد وتحديث البيانات" : "تم الرد وتأكيد البيانات") + (monthOnly ? ` (للشهر ${fmtMonth(e.month)} بس)` : ""), note, userId: u.id } });
      if (!miss.length) {
        // المكالمة حصلت فعلاً → التأكيد ومكالمة التأكيد بيتشالوا (البيانات نفسها بس هي اللي ممكن تكون للشهر بس)
        await tx.case.update({ where: { code: e.caseCode }, data: { dataConfirmed: true, confirmedAt: new Date(), confirmedById: u.id } });
        await tx.entitlement.updateMany({ where: monthOnly ? { id: { in: [id, ...alsoEnts.map((x) => x.id)] }, needsConfirm: true, confirmedAt: null } : { lineId: { in: lineIds }, needsConfirm: true, confirmedAt: null }, data: { confirmedAt: new Date(), confirmedById: u.id, confirmNote: note || "تم التأكيد" } });
        await tx.decisionLine.updateMany({ where: { id: { in: lineIds }, confirmCall: true }, data: { confirmCall: false } }); // اتأكدت بالمكالمة
      }
      await tx.task.updateMany({ where: { kind: "confirm", caseCode: e.caseCode, status: "new" }, data: { status: "in_progress", startedAt: new Date() } });
      await logOp(tx, u.id, AUTO_OPS.confirm, { caseCode: e.caseCode, result: `${e.serviceName}: ${miss.length ? `تم الرد · ناقص ${miss.join("، ")}` : "اكتملت البيانات"}${also.length ? ` (+${also.length} خدمة بنفس البيانات)` : ""}${monthOnly ? ` · للشهر ${fmtMonth(e.month)} بس` : ""}`, notes: note, ref: id });
      await logAudit(tx, u.id, miss.length ? "data_partial" : "data_confirmed", e.caseCode, { service: e.serviceName, month: e.month, scope: monthOnly ? "month" : "all", ...(monthOnly ? { override: newOv } : {}), ...(miss.length ? { missing: miss } : {}), ...(also.length ? { sameFor: also.length } : {}) });
    });
    if (miss.length) return `اتحفظ اللي اتكتب، لكن لسه ناقص (${e.serviceName}): ${miss.join("، ")}. الخدمة هتفضل في «استكمال البيانات» ومش هتتبعت لحد ما تكمل.`;
    // خدمات تانية للحالة لسه بياناتها ناقصة؟ المهمة بتتقفل لما كله يكمل
    const open = await loadEnts({ caseCode: e.caseCode, sentAt: null, legacySent: false, stoppedAt: null, ...ACTIVE_SERVICE }, st.followDays);
    const left = [...new Set(open.filter((x) => x.stage === "missing").map((x) => x.serviceName))];
    if (!left.length) await prisma.task.updateMany({ where: { kind: "confirm", caseCode: e.caseCode, status: { in: ["new", "in_progress", "stuck"] } }, data: { status: "done", completedAt: new Date(), completedById: u.id, result: "اكتملت بيانات الاستلام" } });
    return `اكتملت بيانات الاستلام لـ«${e.serviceName}»${also.length ? ` و${also.length} خدمة تانية` : ""}${monthOnly ? ` لشهر ${fmtMonth(e.month)} بس (الحالة والقرار زي ما هم)` : ""}. جاهزة للإرسال في الدفعة.${left.length ? ` لسه ناقص بيانات: ${left.join("، ")}.` : ""}${dupText(await findDuplicates(e.caseCode))}`;
  });
}

// ───────────── اعتماد إدراج استحقاق معلّق ─────────────
export async function approveHold(_p: State, f: FormData): Promise<State> {
  return run("approve", async (u) => {
    const st = await getSettings();
    const id = str(f, "entId");
    const how = str(f, "how") as SettleHow;
    const reason = str(f, "reason");
    if (!reason) fail("اكتب سبب الاعتماد.");
    if (!["carry", "extend", "drop"].includes(how)) fail("اختار طريقة معالجة الشهر غير المستلم.");
    const e = await loadEnt(id, st.followDays);
    if (!e || e.stage !== "hold") fail("هذا الاستحقاق غير معلّق.");
    const prev = await prisma.entitlement.findUnique({ where: { lineId_month: { lineId: e!.lineId, month: addMonths(e!.month, -1) } } });
    await prisma.$transaction(async (tx) => {
      await tx.entitlement.update({ where: { id }, data: { holdApprovedAt: new Date(), holdApprovedById: u.id, holdApprovedReason: reason, holdApprovedHow: how } });
      if (prev) await applyPolicy(tx, prev.id, how, u.id, `اعتماد إدراج ${fmtMonth(e!.month)}: ${reason}`, id);
      await logAudit(tx, u.id, "hold_approved", e!.caseCode, { month: e!.month, how, reason });
    });
    return `تم الاعتماد (${POLICY_LABELS[how]}). يمكن إرسال الحالة الآن.`;
  });
}

// ───────────── الإرسال ضمن دفعة ─────────────
export async function sendBatch(_p: State, f: FormData): Promise<State> {
  return run("send", async (u) => {
    const st = await getSettings();
    const ids = strs(f, "ids");
    if (!ids.length) fail("حدد حالة واحدة على الأقل.");
    const ents = await loadEnts({ id: { in: ids } }, st.followDays);
    // الخدمة اللي اتستبعدت بقرار لجنة مابتدخلش أي دفعة بعد قرار الاستبعاد
    const excl = await excludedEntitlementIds(ents.map((e) => e.id));
    // كود مرشح للغلق بسبب تكرار الاسترداد ← مابيدخلش دفعة لحد ما الموظف يختار إجراء في «قائمة الغلق»
    const heldR = await refundHeldIds(ents.map((e) => e.id));
    const ok = ents.filter((e) => canSend(e.stage) && !excl.has(e.id) && !heldR.has(e.id));
    const blocked = ents.length - ok.length;
    if (!ok.length && heldR.size) fail("التحديد كله أكواد مرشحة للغلق بسبب تكرار الاسترداد — اختاري الإجراء من «قائمة الغلق ← تكرار الاسترداد» الأول.");
    if (!ok.length) fail(excl.size ? "التحديد كله خدمات اتستبعدت بقرار لجنة — مينفعش تدخل دفعة." : "لا يوجد في التحديد ما يمكن إرساله. اللي بيانات استلامها ناقصة أو محتاجة تأكيد بتكمل الأول في «استكمال البيانات».");
    const cycleMonth = isMonth(str(f, "m")) ? str(f, "m") : "";
    const byKind = new Map<Kind, typeof ok>();
    ok.forEach((e) => byKind.set(e.kind, [...(byKind.get(e.kind) ?? []), e]));
    const codes: string[] = [];
    await prisma.$transaction(async (tx) => {
      for (const [kind, list] of byKind) {
        const month = cycleMonth || list[0].month;
        const total = list.reduce((s, e) => s + e.amountN, 0);
        const code = `B-${month}-${kind}-${Date.now().toString(36).slice(-5).toUpperCase()}`;
        codes.push(code);
        const b = await tx.paymentBatch.create({ data: { code, month, kind, count: list.length, total, userId: u.id } });
        // sentAt: null — لو حد بعت نفس الاستحقاق في نفس اللحظة من شاشة تانية، الدفعة كلها تترجع بدل ما يتبعت مرتين
        const sent = await tx.entitlement.updateMany({ where: { id: { in: list.map((e) => e.id) }, sentAt: null }, data: { sentAt: new Date(), sentById: u.id, batchId: b.id } });
        if (sent.count !== list.length) fail("فيه استحقاقات في التحديد اتبعتت من شاشة تانية دلوقتي. حدّث الصفحة وجرّب تاني.");
        // أي خدمة اتبعتت بتنزل المتابعة فوراً (فريق المتابعة يتأكد من الاستلام)
        for (const e of list.filter((x) => followRequired(x.kind, x.line.service.needsFollow))) {
          await tx.task.create({ data: { kind: "follow", title: kind === "financial" ? "مكالمة متابعة صرف" : "مكالمة متابعة استلام", opType: AUTO_OPS.follow, caseCode: e.caseCode, entitlementId: e.id, assigneeId: st.assign.follow || null, dueAt: due(st.followDays), createdById: u.id } });
        }
        const label = kind === "in_kind" ? AUTO_OPS.sendInKind : kind === "card" ? AUTO_OPS.sendCard : kind === "service" ? AUTO_OPS.serviceDone : AUTO_OPS.send;
        await logOp(tx, u.id, label, { dept: `دفعة ${code}`, result: `${list.length} حالة · ${money(total)} ج`, count: list.length, ref: code });
        await logAudit(tx, u.id, "batch_sent", code, { count: list.length, total, kind });
      }
    });
    const missing = ents.filter((e) => e.stage === "missing").length;
    return `أُرسلت ${ok.length} حالة (${codes.join("، ")}) ونزلت المتابعة${blocked ? ` · لم تُرسل ${blocked}${missing ? ` (منها ${missing} بيانات استلام ناقصة)` : ""}${heldR.size ? ` (منها ${heldR.size} مرشحة للغلق بسبب تكرار الاسترداد)` : ""} لأنها غير جاهزة` : ""}. شيت الدفعة Excel في «دفعات الشهر».`;
  });
}

// ───────────── التحويل المالي ─────────────
export async function recordTransfer(_p: State, f: FormData): Promise<State> {
  return run("transfer", async (u) => {
    const st = await getSettings();
    const ids = strs(f, "ids");
    const bulk = str(f, "bulk") === "1";
    const method = str(f, "method"), ref = str(f, "ref");
    const date = dateOf(str(f, "date"));
    if (!method || !date || !ref) fail("طريقة التحويل وتاريخه ورقم المرجع إلزامية.");
    const ents = await loadEnts({ id: { in: ids } }, st.followDays);
    const list = ents.filter((e) => e.kind === "financial" && e.sentAt && !e.transfer && !e.stoppedAt && e.stage !== "missing");
    if (!list.length) fail("لا توجد استحقاقات مالية مُرسلة تنتظر التحويل في التحديد.");
    const one = bulk ? null : num(f, "amount");
    if (!bulk && !(one! > 0)) fail("اكتب قيمة المبلغ المحوّل.");
    const clash = await prisma.transfer.findFirst({ where: { ref, entitlementId: { notIn: list.map((e) => e.id) } }, include: { entitlement: true } });
    if (clash && !(bulk && clash.batchRef)) fail(`رقم المرجع ${ref} مستخدم من قبل للحالة ${clash.entitlement.caseCode} (${fmtMonth(clash.entitlement.month)}). راجع الرقم.`);
    const total = list.reduce((s, e) => s + (bulk ? e.amountN : one!), 0);
    await prisma.$transaction(async (tx) => {
      for (const e of list) {
        await tx.transfer.create({ data: { entitlementId: e.id, amount: bulk ? e.amountN : one!, method, date: date!, ref, batchRef: bulk, userId: u.id } });
        const ft = await tx.task.findFirst({ where: { kind: "follow", entitlementId: e.id } });
        if (!ft) await tx.task.create({ data: { kind: "follow", title: "مكالمة متابعة صرف", opType: AUTO_OPS.follow, caseCode: e.caseCode, entitlementId: e.id, assigneeId: st.assign.follow || null, dueAt: addDays(date!, st.followDays), createdById: u.id } });
      }
      await logOp(tx, u.id, AUTO_OPS.transfer, { caseCode: list.length === 1 ? list[0].caseCode : null, dept: list.length > 1 ? `مرجع ${ref}` : "", date: date!, result: `${list.length} تحويل · ${money(total)} ج · ${method}`, count: list.length, ref });
      await logAudit(tx, u.id, "transfer", list.length === 1 ? list[0].caseCode : `مرجع ${ref}`, { count: list.length, total, method, ref });
    });
    return `سُجل التحويل لـ${list.length} حالة. التحويل وحده لا يعني الاستلام: الحالات الآن في المتابعة.`;
  });
}

// ───────────── المتابعة ─────────────
export async function followCall(_p: State, f: FormData): Promise<State> {
  return run("follow", async (u) => {
    const st = await getSettings();
    const id = str(f, "entId");
    const a = str(f, "a"); // no_answer | paid
    const note = str(f, "note");
    const e = await loadEnt(id, st.followDays);
    if (!e) fail("الاستحقاق غير موجود.");
    if (e!.missing.length && !e!.legacySent) fail(`مينفعش تسجيل متابعة أو استلام وبيانات الاستلام ناقصة: ${e!.missing.join("، ")}. كمّلها الأول من «استكمال البيانات».`);
    // رد متأخر بعد 3 محاولات، أو اتصرف بعد ما كان «تم الرد ولم يتم الصرف» (معاودة الاتصال)
    const late = (e!.stage === "noans" && e!.followResult === "no_answer") || e!.stage === "notpaid";
    if (!(canFollow(e!.stage) && !e!.followDone) && !(late && a === "paid")) fail("لا يمكن تسجيل متابعة على هذا الاستحقاق في مرحلته الحالية.");
    if (a === "no_answer" && e!.unanswered >= 3) fail("اكتملت 3 محاولات بالفعل. يمكن فقط تسجيل رد متأخر.");
    let msg = "";
    await prisma.$transaction(async (tx) => {
      await tx.contactAttempt.create({ data: { entitlementId: id, kind: "follow", answered: a === "paid", result: a === "paid" ? "تم الصرف" : "لم يرد", note, userId: u.id } });
      if (a === "paid") {
        await tx.entitlement.update({ where: { id }, data: { followResult: "received", followAt: new Date(), followById: u.id } });
        await tx.task.updateMany({ where: { kind: "follow", entitlementId: id }, data: { status: "done", completedAt: new Date(), completedById: u.id, result: late ? "رد متأخر · تم الصرف" : "تم الرد وتم الصرف" } });
        if (e!.stage === "notpaid") await tx.task.updateMany({ where: { kind: "action", entitlementId: id, status: { in: ["new", "in_progress", "stuck"] } }, data: { status: "done", completedAt: new Date(), completedById: u.id, result: "معاودة الاتصال: تم الصرف" } });
        msg = "سُجل: رد وتم الصرف. اكتملت دورة الشهر لهذه الحالة.";
      } else {
        const n = e!.unanswered + 1;
        if (n >= 3) {
          await tx.entitlement.update({ where: { id }, data: { followResult: "no_answer", followAt: new Date(), followById: u.id } });
          await tx.task.updateMany({ where: { kind: "follow", entitlementId: id }, data: { status: "done", completedAt: new Date(), completedById: u.id, result: "اكتملت 3 محاولات بدون رد" } });
          msg = "اكتملت 3 محاولات بدون رد. مسؤولية الموظف مستوفاة، والاستلام غير مكتمل.";
        } else {
          await tx.task.updateMany({ where: { kind: "follow", entitlementId: id, status: "new" }, data: { status: "in_progress", startedAt: new Date() } });
          msg = `سُجلت المحاولة ${n} من 3.`;
        }
      }
      await logOp(tx, u.id, AUTO_OPS.follow, { caseCode: e!.caseCode, result: a === "paid" ? "رد · تم الصرف" : `لم يرد (${e!.unanswered + 1}/3)`, notes: note, ref: id });
      await logAudit(tx, u.id, "follow_call", e!.caseCode, { month: e!.month, result: a });
    });
    return msg;
  });
}

export async function followNotPaid(_p: State, f: FormData): Promise<State> {
  return run("follow", async (u) => {
    const st = await getSettings();
    const id = str(f, "entId"), reason = str(f, "reason"), action = str(f, "action"), note = str(f, "note"), assignee = str(f, "assignee");
    if (!reason || !action) fail("السبب والإجراء المطلوب إلزاميان.");
    const e = await loadEnt(id, st.followDays);
    if (e && e.stage === "missing") fail(`مينفعش تسجيل متابعة وبيانات الاستلام ناقصة: ${e.missing.join("، ")}.`);
    if (!e || !canFollow(e.stage) || e.followDone) fail("لا يمكن تسجيل متابعة على هذا الاستحقاق في مرحلته الحالية.");
    await prisma.$transaction(async (tx) => {
      await tx.contactAttempt.create({ data: { entitlementId: id, kind: "follow", answered: true, result: "لم يتم الصرف", note: `${reason}${note ? ` · ${note}` : ""}`, userId: u.id } });
      await tx.entitlement.update({ where: { id }, data: { followResult: "not_received", followAt: new Date(), followById: u.id, notPaidReason: reason, notPaidAction: action } });
      await tx.task.updateMany({ where: { kind: "follow", entitlementId: id }, data: { status: "done", completedAt: new Date(), completedById: u.id, result: `رد · لم يتم الصرف: ${reason}` } });
      await tx.task.create({ data: { kind: "action", title: `معالجة عدم صرف: ${action}`, opType: AUTO_OPS.action, caseCode: e!.caseCode, entitlementId: id, assigneeId: assignee || st.assign.action || null, dueAt: due(st.actionDays), notes: note, createdById: u.id } });
      await logOp(tx, u.id, AUTO_OPS.follow, { caseCode: e!.caseCode, result: `رد · لم يتم الصرف · ${reason}`, notes: action, ref: id });
      await logAudit(tx, u.id, "follow_not_paid", e!.caseCode, { month: e!.month, reason, action });
    });
    return "سُجل عدم الصرف وأُنشئت مهمة المعالجة.";
  });
}

export async function setStuck(_p: State, f: FormData): Promise<State> {
  return run("follow", async (u) => {
    const id = str(f, "entId"), reason = str(f, "reason"), clear = str(f, "clear") === "1";
    if (!clear && !reason) fail("اكتب سبب التعثر.");
    const e = await prisma.entitlement.update({ where: { id }, data: clear ? { stuckReason: "", stuckAt: null, stuckById: null } : { stuckReason: reason, stuckAt: new Date(), stuckById: u.id } });
    await prisma.auditLog.create({ data: { userId: u.id, action: clear ? "unstuck" : "stuck", target: e.caseCode, meta: { month: e.month, reason } } });
    return clear ? "أُلغي التعثر." : "سُجل الاستحقاق متعثراً.";
  });
}

// ───────────── الاسترداد ─────────────
export async function recordRefund(_p: State, f: FormData): Promise<State> {
  return run("refund", async (u) => {
    const st = await getSettings();
    const id = str(f, "entId");
    const amount = num(f, "amount"), date = dateOf(str(f, "date")), reason = str(f, "reason"), note = str(f, "note");
    const settle = str(f, "settlement") === "settled" ? "settled" : "pending";
    const how = (str(f, "how") || st.policy) as SettleHow;
    const e = await loadEnt(id, st.followDays);
    if (!e || e.transferred <= 0) fail("لا يوجد تحويل على هذا الاستحقاق.");
    const max = e!.transferred - e!.refundTotal;
    if (!(amount > 0)) fail("اكتب قيمة المبلغ المسترد.");
    if (amount > max + 0.001) fail(`المبلغ المسترد أكبر من المتبقي من التحويل (${money(max)} ج).`);
    if (!date || !reason) fail("تاريخ الاسترداد وسببه إلزاميان.");
    const full = e!.refundTotal + amount >= e!.transferred - 0.001;
    const rcfg = await getRefundCfg();
    let actNote = "";
    await prisma.$transaction(async (tx) => {
      // نقفل الاستحقاق ونعيد حساب المسترد جوه المعاملة — استردادين في نفس اللحظة مايعدّوش قيمة التحويل
      await tx.$queryRaw`SELECT id FROM "Entitlement" WHERE id = ${id} FOR UPDATE`;
      const done = await tx.refund.aggregate({ where: { entitlementId: id }, _sum: { amount: true } });
      if (amount > e!.transferred - Number(done._sum.amount ?? 0) + 0.001) fail("اتسجل استرداد تاني على الاستحقاق ده دلوقتي. حدّث الصفحة وراجع المتبقي.");
      const rsn = findByLabel(rcfg.reasons, reason);
      const created = await tx.refund.create({ data: { reasonKey: rsn?.key ?? "", entitlementId: id, caseCode: e!.caseCode, month: e!.month, transferAmount: e!.transferred, amount, date: date!, reason, ref: e!.transfer?.ref ?? "", type: full ? "full" : "partial", settlement: settle, how, note, userId: u.id, ...(settle === "settled" ? { settledAt: new Date(), settledById: u.id } : {}) } });
      if (full && settle === "settled") await applyPolicy(tx, id, how, u.id, `استرداد كلي: ${reason}`);
      // نفس قواعد تقرير الاسترداد: الخصم على الموظف المسؤول + تكرار الاسترداد ← قائمة الغلق + الإجراء
      if (rsn) await chargeStaff(tx, created.id, rsn, st.assign.follow, u.id);
      const rr = await checkRepeat(tx, e!.caseCode, e!.line.serviceId, rcfg);
      const act = findByLabel(rcfg.actions, str(f, "action")) ?? rcfg.actions.find((a) => a.key === str(f, "action"));
      if (act && !(act.kind === "compensate" && rr)) actNote = await applyRefundAction(tx, created.id, act, u.id, { needsConfirm: rsn?.part === "data" });
      if (rr) actNote = [actNote, "الكود اترشح للغلق بسبب تكرار الاسترداد (في «قائمة الغلق»)"].filter(Boolean).join(" · ");
      await logOp(tx, u.id, AUTO_OPS.refund, { caseCode: e!.caseCode, date: date!, result: `${full ? "كلي" : "جزئي"} · ${money(amount)} ج · ${reason}`, ref: id });
      await logAudit(tx, u.id, "refund", e!.caseCode, { month: e!.month, amount, transferred: e!.transferred, type: full ? "full" : "partial", reason });
    });
    return `سُجل الاسترداد (${full ? "كلي" : "جزئي"}). صافي المصروف تحدّث تلقائياً.${actNote ? ` ${actNote}.` : ""}`;
  });
}

export async function settleRefund(_p: State, f: FormData): Promise<State> {
  return run("refund", async (u) => {
    const id = str(f, "id");
    const how = str(f, "how") as SettleHow;
    if (!["carry", "extend", "drop"].includes(how)) fail("اختار طريقة المعالجة.");
    const r = await prisma.refund.findUniqueOrThrow({ where: { id } });
    if (r.settlement === "settled") fail("تمت تسوية هذا الاسترداد من قبل.");
    await prisma.$transaction(async (tx) => {
      await tx.refund.update({ where: { id }, data: { settlement: "settled", how, settledAt: new Date(), settledById: u.id } });
      if (r.type === "full") await applyPolicy(tx, r.entitlementId, how, u.id, "تسوية استرداد");
      await logAudit(tx, u.id, "refund_settled", r.caseCode, { how });
    });
    return "تمت التسوية.";
  });
}

export async function completeAction(_p: State, f: FormData): Promise<State> {
  return run("task", async (u) => {
    const taskId = str(f, "taskId"), result = str(f, "result");
    if (!result) fail("اكتب ما تم تنفيذه.");
    const t = await prisma.task.findUniqueOrThrow({ where: { id: taskId } });
    if (t.kind !== "action") fail("المهمة دي مش مهمة معالجة.");
    if (!["new", "in_progress", "stuck"].includes(t.status)) fail("المهمة دي مقفولة من قبل.");
    if (t.assigneeId && t.assigneeId !== u.id && !can(u, "assign")) fail("المهمة مسندة لموظف آخر.");
    await prisma.$transaction(async (tx) => {
      await tx.task.update({ where: { id: taskId }, data: { status: "done", completedAt: new Date(), completedById: u.id, result } });
      await logOp(tx, u.id, AUTO_OPS.action, { caseCode: t.caseCode, result, ref: t.entitlementId ?? "" });
      await logAudit(tx, u.id, "action_done", t.caseCode, { result });
    });
    return "أُغلقت مهمة المعالجة.";
  });
}


/** أزرار الإجراءات الجماعية في دورة الصرف (الزرار المضغوط بيحدد الإجراء) */
export async function cycleBulk(p: State, f: FormData): Promise<State> {
  const op = str(f, "op");
  // «كل اللي في الفلتر»: نفس فلاتر الشاشة بتتحسب تاني على السيرفر (مش بس الصفحة المعروضة)
  if (str(f, "allMatching") === "1") {
    const g = (k: string) => str(f, `f_${k}`) || undefined;
    const { list } = await cycleList({ m: str(f, "f_m") || str(f, "m"), kind: g("kind") ?? "financial", svc: g("svc"), stage: g("stage"), q: g("q"), data: g("data"), res: g("res"), recv: g("recv"), resexp: g("resexp"), prev: g("prev"), deferred: g("deferred") });
    f.delete("ids");
    for (const e of list) f.append("ids", e.id);
    if (!list.length) return { error: "مفيش استحقاقات بالفلاتر دي." };
  }
  if (op === "send") return sendBatch(p, f);
  if (op === "defer") return deferEnts(p, f);
  if (op === "skip") return skipEnts(p, f);
  if (op === "undo") return undoDeferSkip(p, f);
  if (op === "transfer") { f.set("bulk", "1"); return recordTransfer(p, f); }
  return { error: "اختار الإجراء." };
}

/** إعادة إرسال الكارت (من النظام السابق): المتابعة تبدأ من جديد، والمحاولات القديمة تفضل في السجل */
export async function resendCard(_p: State, f: FormData): Promise<State> {
  return run("send", async (u) => {
    const st = await getSettings();
    const id = str(f, "entId"), reason = str(f, "reason");
    if (!reason) fail("اكتب سبب إعادة الإرسال.");
    const e = await loadEnt(id, st.followDays);
    if (!e || e.kind !== "card" || !e.sentAt) fail("إعادة الإرسال متاحة للكروت المُرسلة فقط.");
    if (e!.stage === "recv" || e!.stage === "stop") fail("لا يمكن إعادة الإرسال في هذه المرحلة.");
    await prisma.$transaction(async (tx) => {
      await tx.contactAttempt.updateMany({ where: { entitlementId: id, kind: "follow" }, data: { voided: true } });
      await tx.entitlement.update({ where: { id }, data: { sentAt: new Date(), sentById: u.id, resendCount: { increment: 1 }, followResult: "none", followAt: null, followById: null, notPaidReason: "", notPaidAction: "", stuckReason: "" } });
      await tx.task.updateMany({ where: { kind: "action", entitlementId: id, status: { in: ["new", "in_progress"] } }, data: { status: "cancelled", result: "أُلغيت: إعادة إرسال الكارت" } });
      const t = await tx.task.findUnique({ where: { kind_entitlementId: { kind: "follow", entitlementId: id } } });
      if (t) await tx.task.update({ where: { id: t.id }, data: { status: "new", completedAt: null, completedById: null, dueAt: due(st.followDays), result: "" } });
      else await tx.task.create({ data: { kind: "follow", title: "مكالمة متابعة استلام", opType: AUTO_OPS.follow, caseCode: e!.caseCode, entitlementId: id, assigneeId: st.assign.follow || null, dueAt: due(st.followDays), createdById: u.id } });
      await logOp(tx, u.id, AUTO_OPS.resendCard, { caseCode: e!.caseCode, result: reason, ref: id });
      await logAudit(tx, u.id, "card_resent", e!.caseCode, { month: e!.month, reason, count: e!.resendCount + 1 });
    });
    return "تمت إعادة إرسال الكارت. المتابعة بدأت من جديد.";
  });
}

// ───────────── تأجيل / عدم تسليم هذا الشهر ─────────────
// الاختيار ده بيتغيّر عادي لحد ما الشهر يتبعت: «عدم تسليم» ← «تأجيل» (أو العكس)، أو «رجوع» كأنه ماتعملش.
// الإيقاف بأي سبب تاني (قرار اتوقف / استبعاد لجنة…) مابيتلمسش من هنا.
/** استحقاقات الشهر اللي لسه ماتبعتتش: الشغالة + اللي اتسجل لها «عدم تسليم» من هنا */
const changeable = (ids: string[]) => prisma.entitlement.findMany({
  where: { id: { in: ids }, sentAt: null, legacySent: false, OR: [{ stoppedAt: null }, { stoppedReason: { startsWith: SKIP_PREFIX }, NOT: { stoppedReason: { contains: SKIP_STOP_WAS } } }] },
});
/** «عدم تسليم» يترجع: الاستحقاق يرجع زي ما كان، والمهام اللي اتلغت بسببه ترجع */
async function reopenSkipped(tx: Prisma.TransactionClient, ids: string[]) {
  if (!ids.length) return;
  await reopenSkip(tx, await tx.entitlement.findMany({ where: { id: { in: ids } }, select: { id: true, stoppedAt: true, stoppedReason: true } }));
}
/** «عدم تسليم» ينفع على أي استحقاق في الشهر — حتى اللي اتبعت (ماوصلش للمستفيد) أو اتوقف بقرار (السبب القديم بيتحفظ ويرجع مع «رجوع»)؛
 *  إلا اللي اتحوّل له فلوس: ده بيتسجل له «استرداد» */
async function skippable(ids: string[]) {
  const all = await prisma.entitlement.findMany({ where: { id: { in: ids } }, include: { transfer: { select: { id: true } }, line: { select: { service: { select: { kind: true } } } } } });
  const paid = all.filter((e) => e.transfer || (e.legacySent && e.line.service.kind === "financial"));
  return { ents: all.filter((e) => !paid.includes(e)), paid: paid.length };
}

/** تأجيل للشهر القادم: بيطلع من دفعة شهره ويظهر في الشهر اللي بعده «مؤجل» بالسبب (حتى لو كان متسجل «عدم تسليم») */
export async function deferEnts(_p: State, f: FormData): Promise<State> {
  return run("send", async (u) => {
    const ids = strs(f, "ids"), reason = str(f, "reason");
    if (!ids.length) fail("حدد حالة واحدة على الأقل.");
    if (!reason) fail("اكتب سبب التأجيل.");
    const ents = await changeable(ids);
    if (!ents.length) fail("مفيش في التحديد حاجة ينفع تتأجل (اللي اتبعت، أو اتوقف بقرار، مينفعش).");
    const wasSkipped = ents.filter((e) => e.stoppedAt).map((e) => e.id);
    await prisma.$transaction(async (tx) => {
      await reopenSkipped(tx, wasSkipped);
      await tx.entitlement.updateMany({ where: { id: { in: ents.map((e) => e.id) } }, data: { deferredAt: new Date(), deferredById: u.id, deferReason: reason } });
      await logOp(tx, u.id, "تأجيل صرف للشهر القادم", { caseCode: ents.length === 1 ? ents[0].caseCode : null, result: `${ents.length} استحقاق${wasSkipped.length ? ` (${wasSkipped.length} كان «عدم تسليم»)` : ""}`, notes: reason, count: ents.length });
      await logAudit(tx, u.id, "ent_deferred", ents.length === 1 ? ents[0].caseCode : `${ents.length} استحقاق`, { ids: ents.map((e) => e.id), reason, prevStop: Object.fromEntries(ents.filter((e) => e.stoppedAt).map((e) => [e.id, e.stoppedReason])) });
    });
    return `اتأجل ${ents.length} للشهر القادم وهيظهر في دفعته بعلامة «مؤجل».${wasSkipped.length ? ` (${wasSkipped.length} كان متسجل «عدم تسليم» واتغيّر)` : ""}${ids.length > ents.length ? ` (${ids.length - ents.length} مينفعش يتأجل)` : ""}`;
  });
}

/** عدم تسليم الحالة هذا الشهر: صرف الشهر ده بيتوقف بالسبب ومش بيترحّل (ولو كان مؤجل أو متسجل قبل كده بيتحدّث السبب) */
export async function skipEnts(_p: State, f: FormData): Promise<State> {
  return run("send", async (u) => {
    const ids = strs(f, "ids"), reason = str(f, "reason");
    if (!ids.length) fail("حدد حالة واحدة على الأقل.");
    if (!reason) fail("اكتب سبب عدم التسليم.");
    const { ents, paid } = await skippable(ids);
    if (!ents.length) fail(paid ? "المحدد كله اتحوّل له فلوس — سجّلي له «استرداد» من صفحة الاستحقاق أو تقرير الاسترداد بدل «عدم التسليم»." : "مفيش في التحديد حاجة ينفع تتسجل.");
    const entIds = ents.map((e) => e.id);
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      for (const e of ents) {
        // كان موقوف بسبب تاني ← السبب القديم بيتحفظ (ويرجع مع «رجوع»)؛ كان «عدم تسليم» قبل كده ← السبب بيتحدّث بس
        const old = !e.stoppedAt ? "" : e.stoppedReason.startsWith(SKIP_PREFIX)
          ? (e.stoppedReason.includes(SKIP_STOP_WAS) ? e.stoppedReason.slice(e.stoppedReason.indexOf(SKIP_STOP_WAS) + SKIP_STOP_WAS.length) : "")
          : e.stoppedReason || "إيقاف";
        await tx.entitlement.update({ where: { id: e.id }, data: { stoppedAt: e.stoppedAt ?? now, stoppedReason: `${SKIP_PREFIX}: ${reason}${old ? SKIP_STOP_WAS + old : ""}` } });
      }
      await tx.task.updateMany({ where: { entitlementId: { in: entIds }, status: { in: ["new", "in_progress", "stuck"] } }, data: { status: "cancelled", result: `${SKIP_TASK_PREFIX} · ${reason}` } });
      await logOp(tx, u.id, "عدم تسليم هذا الشهر", { caseCode: ents.length === 1 ? ents[0].caseCode : null, result: `${ents.length} استحقاق`, notes: reason, count: ents.length });
      await logAudit(tx, u.id, "ent_skipped", ents.length === 1 ? ents[0].caseCode : `${ents.length} استحقاق`, { ids: entIds, reason });
    });
    const sent = ents.filter((e) => e.sentAt || e.legacySent).length;
    return `اتسجل عدم تسليم ${ents.length} هذا الشهر (مش هيترحّل)${sent ? ` — منهم ${sent} كان متبعت` : ""}.${paid ? ` (${paid} اتحوّل لهم فلوس — دول بيتسجل لهم «استرداد»)` : ""}`;
  });
}

/** رجوع عن «التأجيل» / «عدم التسليم»: الاستحقاق يرجع لشهره الطبيعي كأن الاختيار ماتعملش */
export async function undoDeferSkip(_p: State, f: FormData): Promise<State> {
  return run("send", async (u) => {
    const ids = strs(f, "ids");
    if (!ids.length) fail("حدد حالة واحدة على الأقل.");
    const ents = (await prisma.entitlement.findMany({ where: { id: { in: ids } } })).filter((e) => (e.stoppedAt && e.stoppedReason.startsWith(SKIP_PREFIX)) || (e.deferredAt && !e.sentAt && !e.legacySent));
    if (!ents.length) fail("مفيش في التحديد حاجة مؤجلة أو متسجل لها «عدم تسليم» (لسه ماتبعتتش).");
    const skipped = ents.filter((e) => e.stoppedAt && e.stoppedReason.startsWith(SKIP_PREFIX)).map((e) => e.id), deferred = ents.filter((e) => e.deferredAt && !e.sentAt && !e.legacySent).map((e) => e.id);
    await prisma.$transaction(async (tx) => {
      await reopenSkipped(tx, skipped);
      if (deferred.length) await tx.entitlement.updateMany({ where: { id: { in: deferred } }, data: { deferredAt: null, deferredById: null, deferReason: "" } });
      await logOp(tx, u.id, "رجوع عن التأجيل / عدم التسليم", { caseCode: ents.length === 1 ? ents[0].caseCode : null, result: `${ents.length} استحقاق`, count: ents.length });
      await logAudit(tx, u.id, "ent_defer_skip_undone", ents.length === 1 ? ents[0].caseCode : `${ents.length} استحقاق`, {
        ids: ents.map((e) => e.id), skipped, deferred, was: ents.map((e) => ({ id: e.id, stoppedReason: e.stoppedReason, deferReason: e.deferReason })),
      });
    });
    return `رجع ${ents.length} لشهره الطبيعي${skipped.length ? ` (${skipped.length} كان «عدم تسليم»)` : ""}${deferred.length ? ` (${deferred.length} كان مؤجل)` : ""}.`;
  });
}

// ───────── تعديل للشهر ده بس (دورة الصرف منفصلة عن الحالة والقرار) ─────────
/** بيانات الشهر بتتعدل في أي مرحلة (بطلب الإدارة — تصحيح يدوي بعد الإرسال كمان)؛ المبلغ قبل الإرسال بس */

/** بيانات الاستلام / الهاتف / المبلغ لاستحقاق شهر واحد — الحالة والقرار والشهور التانية مابتتلمسش */
export async function editMonth(_p: State, f: FormData): Promise<State> {
  return run("confirm", async (u) => {
    const st = await getSettings();
    const id = str(f, "entId"), note = str(f, "note");
    const e = await loadEnt(id, st.followDays);
    if (!e) fail("الاستحقاق غير موجود.");
    const c0 = await prisma.case.findUniqueOrThrow({ where: { code: e!.caseCode } });
    const base = { ...pickRecv(e!.line), phone: c0.phone, phone2: c0.phone2 };
    const recvPatch = readRecvFields(f);
    const patch: OvFields = { ...recvPatch, ...(f.has("phone") ? { phone: str(f, "phone") } : {}), ...(f.has("phone2") ? { phone2: str(f, "phone2") } : {}) };
    // المبلغ للشهر ده بس (القرار بيفضل بقيمته)
    const lineAmount = Number(e!.line.amount);
    const cur = (e!.override ?? {}) as { amountFrom?: number };
    let amount: number | null = null;
    if (f.has("amount") && str(f, "amount") !== "") {
      const a = num(f, "amount");
      if (!(a >= 0)) fail("اكتب مبلغ صحيح (0 أو أكتر).");
      if (a !== Number(e!.baseAmount)) {
        if (e!.sentAt || e!.legacySent) fail("المبلغ اتبعت في الدفعة خلاص — مبلغ الشهر بيتعدل قبل الإرسال بس.");
        if (!can(u, "generate")) fail("تعديل مبلغ الشهر محتاج صلاحية «توليد استحقاقات الشهر».");
        amount = a;
      }
    }
    const newBase = amount ?? Number(e!.baseAmount);
    const amountFrom = newBase === lineAmount ? null : cur.amountFrom ?? lineAmount;
    const ov = mergeOv(base, e!.override, patch, { amountFrom, note: note || undefined });
    const eff = { ...base, ...ovOf(ov) };
    if (e!.kind === "financial" && eff.recvMethod && WALLET_METHODS.includes(eff.recvMethod) && !eff.recvPhone) fail("رقم المحفظة / الاستلام مطلوب لطريقة الاستلام دي.");
    const before = { ...base, ...ovOf(e!.override) } as Record<string, string>;
    const changed = [...(Object.keys(patch) as string[]).filter((k) => (before[k] ?? "") !== ((eff as Record<string, string>)[k] ?? "")), ...(amount !== null ? ["amount"] : [])];
    if (!changed.length && !note) fail("مفيش تغيير في بيانات الشهر.");
    await prisma.$transaction(async (tx) => {
      await tx.entitlement.update({
        where: { id },
        data: { override: ovData(ov), overrideAt: new Date(), overrideById: u.id, ...(amount !== null ? { baseAmount: amount, amount: amount + Number(e!.carriedAmount) } : {}) },
      });
      await logOp(tx, u.id, "تعديل بيانات شهر صرف", { caseCode: e!.caseCode, result: `${e!.serviceName} · ${fmtMonth(e!.month)} بس${amount !== null ? ` · المبلغ ${money(newBase)} بدل ${money(Number(e!.baseAmount))}` : ""}`, notes: note, ref: id });
      await logAudit(tx, u.id, "month_override", e!.caseCode, { month: e!.month, service: e!.serviceName, before: e!.override ?? null, after: ov, ...(amount !== null ? { amount: { old: Number(e!.baseAmount), new: amount } } : {}), changed });
    });
    return ov ? `اتحفظ التعديل لشهر ${fmtMonth(e!.month)} بس — الحالة والقرار والشهور التانية زي ما هم.` : `الشهر رجع زي بيانات الحالة والقرار.`;
  });
}

/** يلغي تعديل الشهر: البيانات والمبلغ يرجعوا زي الحالة والقرار */
export async function resetMonth(_p: State, f: FormData): Promise<State> {
  return run("confirm", async (u) => {
    const id = str(f, "entId");
    const e = await prisma.entitlement.findUniqueOrThrow({ where: { id }, include: { line: { include: { service: { select: { name: true } } } } } });
    if (!e.override) fail("مفيش تعديل على الشهر ده.");
    // بيانات الشهر بترجع في أي مرحلة؛ بعد الإرسال المبلغ بيفضل زي ما اتبعت
    const amountFrom = e.sentAt || e.legacySent ? undefined : (e.override as { amountFrom?: number }).amountFrom;
    const keep = e.sentAt && (e.override as { amountFrom?: number }).amountFrom !== undefined ? { amountFrom: (e.override as { amountFrom?: number }).amountFrom } : null;
    if (amountFrom !== undefined && !can(u, "generate")) fail("رجوع مبلغ الشهر محتاج صلاحية «توليد استحقاقات الشهر».");
    const lineAmount = Number(e.line.amount);
    await prisma.$transaction(async (tx) => {
      await tx.entitlement.update({ where: { id }, data: { override: ovData(keep), overrideAt: new Date(), overrideById: u.id, ...(amountFrom !== undefined ? { baseAmount: lineAmount, amount: lineAmount + Number(e.carriedAmount) } : {}) } });
      await logOp(tx, u.id, "تعديل بيانات شهر صرف", { caseCode: e.caseCode, result: `${e.line.service.name} · ${fmtMonth(e.month)}: رجوع لبيانات الحالة والقرار`, ref: id });
      await logAudit(tx, u.id, "month_override_reset", e.caseCode, { month: e.month, before: e.override });
    });
    return `شهر ${fmtMonth(e.month)} رجع زي بيانات الحالة والقرار.`;
  });
}
