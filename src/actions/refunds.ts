"use server";
import type { Prisma } from "@prisma/client";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { fail, run, str, type State } from "@/lib/action";
import { logAudit, logOp } from "@/lib/ops";
import { isMonth, fmtMonth, todayISO } from "@/lib/months";
import { money } from "@/lib/format";
import { getSettings } from "@/lib/settings";
import { AUTO_OPS } from "@/lib/constants";
import { readXlsx } from "@/lib/xlsx-read";
import { readCsv } from "@/lib/pay-reports";
import { storeUpload } from "@/lib/files";
import { cleanRefundCfg, type RefundCfg } from "@/lib/refund-cfg";
import { getRefundCfg, REFUND_CFG_KEY } from "@/lib/refund-cfg-db";
import { applyRefundAction, chargeStaff, checkRefundRows, checkRepeat, parseRefundSheet, type RRow } from "@/lib/refunds";

/** إعدادات الاستردادات (المدير): الأسباب والإجراءات وعدد شهور التكرار */
export async function saveRefundCfg(_p: State, f: FormData): Promise<State> {
  return run("admin", async (u) => {
    const old = await getRefundCfg();
    const slug = (s: string, i: number) => `r${Date.now().toString(36)}${i}`;
    const reasons = f.getAll("r_label").map((v, i) => {
      const label = String(v).trim(), staff = f.getAll("r_staff")[i] === "1";
      return { key: String(f.getAll("r_key")[i] || "") || slug(label, i), label, staff, part: staff ? String(f.getAll("r_part")[i] || "data") : "", points: staff ? Number(f.getAll("r_points")[i] || 0) : 0 };
    }).filter((r) => r.label);
    const actions = f.getAll("a_label").map((v, i) => ({ key: String(f.getAll("a_key")[i] || "") || `a${Date.now().toString(36)}${i}`, label: String(v).trim(), kind: String(f.getAll("a_kind")[i] || "none") })).filter((a) => a.label);
    if (!reasons.length) fail("لازم سبب واحد على الأقل.");
    if (!actions.length) fail("لازم إجراء واحد على الأقل.");
    if (new Set(reasons.map((r) => r.label)).size !== reasons.length || new Set(actions.map((a) => a.label)).size !== actions.length) fail("فيه اسم متكرر في القايمة.");
    const value = cleanRefundCfg({ reasons, actions, repeatMonths: Number(str(f, "repeatMonths")), base: Number(str(f, "base")) }) as RefundCfg;
    await prisma.setting.upsert({ where: { key: REFUND_CFG_KEY }, create: { key: REFUND_CFG_KEY, value: value as unknown as Prisma.InputJsonValue, updatedById: u.id }, update: { value: value as unknown as Prisma.InputJsonValue, updatedById: u.id } });
    await logAudit(prisma, u.id, "refund_config", "إعدادات الاستردادات", { old, new: value });
    return "اتحفظت إعدادات الاستردادات.";
  });
}

/** رفع تقرير استرداد لشهر ← معاينة (مسودة) بكل صف وسبب رفضه — مفيش حاجة بتتسجل لحد التأكيد */
export async function uploadRefundReport(_p: State, f: FormData): Promise<State> {
  let go = "";
  const res = await run("refund", async (u) => {
    const month = str(f, "month");
    if (!isMonth(month)) fail("اختاري الشهر.");
    const file = f.get("file");
    if (!(file instanceof File) || !file.size) fail("اختاري ملف التقرير.");
    const fl = file as File;
    if (!/\.(xlsx|csv)$/i.test(fl.name)) fail("الملف لازم يكون Excel (.xlsx) أو CSV — لو .xls افتحيه واحفظيه تاني كـ.xlsx.");
    const buf = Buffer.from(await fl.arrayBuffer());
    let rows: RRow[] = [];
    try { rows = parseRefundSheet(/\.csv$/i.test(fl.name) ? readCsv(buf) : readXlsx(buf)); } catch (e) { fail(`الملف ماتقراش: ${(e as Error).message}`); }
    if (!rows.length) fail("مفيش صفوف تحت العناوين.");
    if (rows.length > 5000) fail("الملف فيه أكتر من 5000 صف — قسّميه.");
    const checked = await checkRefundRows(month, rows, await getRefundCfg());
    const bad = checked.filter((r) => r.errors.length).length;
    const rep = await prisma.$transaction(async (tx) => {
      const att = await storeUpload(tx, new File([buf], fl.name, { type: fl.type }), { note: `تقرير استرداد ${fmtMonth(month)}` }, u.id);
      const r = await tx.refundReport.create({ data: { month, fileName: fl.name.slice(0, 200), attachmentId: att?.id ?? null, rows: checked as unknown as Prisma.InputJsonValue, accepted: checked.length - bad, rejected: bad, uploadedById: u.id } });
      await logAudit(tx, u.id, "refund_report_upload", month, { file: fl.name, rows: checked.length, ok: checked.length - bad, bad, report: r.id });
      return r;
    }, { timeout: 60_000 });
    go = `/refunds?m=${month}&report=${rep.id}`;
    return `اترفع «${fl.name}»: ${checked.length} صف — ${checked.length - bad} سليم و${bad} فيه مشكلة.`;
  });
  if (res?.ok && go) redirect(go);
  return res;
}

/** تأكيد التقرير: الصفوف السليمة بس بتتسجل (بتتفحص تاني وقت التأكيد) + السبب والإجراء والخصم والتكرار */
export async function applyRefundReport(_p: State, f: FormData): Promise<State> {
  return run("refund", async (u) => {
    const rep = await prisma.refundReport.findUnique({ where: { id: str(f, "id") } });
    if (!rep || rep.status !== "draft") fail("التقرير ده اتأكد أو اتلغى قبل كده.");
    const cfg = await getRefundCfg(), st = await getSettings();
    // فحص من جديد (ممكن يكون اتسجل استرداد تاني من وقت الرفع)
    const rows = await checkRefundRows(rep!.month, (rep!.rows as unknown as RRow[]).map((r) => ({ ...r, errors: [] })), cfg);
    const good = rows.filter((r) => !r.errors.length);
    if (!good.length) fail("مفيش صفوف سليمة تتأكد.");
    const today = new Date(`${todayISO()}T00:00:00Z`);
    const res = await prisma.$transaction(async (tx) => {
      let full = 0, charged = 0, comp = 0, held = 0;
      const repeats = new Set<string>();
      for (const r of good) {
        await tx.$queryRaw`SELECT id FROM "Entitlement" WHERE id = ${r.entitlementId} FOR UPDATE`;
        const done = await tx.refund.aggregate({ where: { entitlementId: r.entitlementId! }, _sum: { amount: true } });
        const before = Number(done._sum.amount ?? 0);
        if (r.amount! > r.transferred! - before + 0.001) fail(`صف ${r.n} (${r.code}): اتسجل استرداد تاني على نفس الخدمة دلوقتي — ارفعي التقرير تاني.`);
        const isFull = before + r.amount! >= r.transferred! - 0.001;
        if (isFull) full++;
        const reason = cfg.reasons.find((x) => x.key === r.reasonKey)!;
        const ref = await tx.refund.create({ data: {
          entitlementId: r.entitlementId!, caseCode: r.code, month: rep!.month, transferAmount: r.transferred!, amount: r.amount!, date: today,
          reason: reason.label, reasonKey: reason.key, ref: r.ref ?? "", type: isFull ? "full" : "partial", settlement: "pending", userId: u.id, reportId: rep!.id,
          note: `تقرير استرداد «${rep!.fileName}» صف ${r.n}`,
        } });
        if (await chargeStaff(tx, ref.id, reason, st.assign.follow, u.id)) charged++;
        const svc = await tx.entitlement.findUniqueOrThrow({ where: { id: r.entitlementId! }, select: { line: { select: { serviceId: true } } } });
        const rr = await checkRepeat(tx, r.code, svc.line.serviceId, cfg);
        if (rr) repeats.add(rr);
        const action = r.actionKey ? cfg.actions.find((a) => a.key === r.actionKey) : undefined;
        if (action) {
          if (action.kind === "compensate" && rr) { held++; continue; } // مرشح للغلق ← الإجراء يستنى قرار «قائمة الغلق»
          await applyRefundAction(tx, ref.id, action, u.id, { needsConfirm: reason.part === "data" });
          if (action.kind === "compensate") comp++;
        }
      }
      await tx.refundReport.update({ where: { id: rep!.id }, data: { status: "applied", appliedAt: new Date(), appliedById: u.id, rows: rows as unknown as Prisma.InputJsonValue, accepted: good.length, rejected: rows.length - good.length } });
      await logOp(tx, u.id, AUTO_OPS.refund, { dept: `تقرير استرداد ${fmtMonth(rep!.month)}`, result: `${good.length} استرداد · ${money(good.reduce((s, r) => s + r.amount!, 0))} ج`, count: good.length, ref: rep!.id });
      await logAudit(tx, u.id, "refund_report_apply", rep!.month, { report: rep!.id, file: rep!.fileName, applied: good.length, rejected: rows.length - good.length, full, charged, comp, repeats: repeats.size });
      return { full, charged, comp, held, repeats: repeats.size };
    }, { timeout: 120_000 });
    return `اتسجل ${good.length} استرداد (${res.full} كلي · ${good.length - res.full} جزئي)${res.charged ? ` · خصم على موظف في ${res.charged}` : ""}${res.comp ? ` · ${res.comp} تعويض نزل في الشهر الجاري` : ""}`
      + `${res.repeats ? ` · ${res.repeats} كود مرشح للغلق بسبب تكرار الاسترداد (في «قائمة الغلق»)` : ""}${res.held ? ` · ${res.held} تعويض مستني قرار قائمة الغلق` : ""}`
      + `${rows.length - good.length ? ` · ${rows.length - good.length} صف مرفوض — نزّلي ملف المرفوض وصلّحيه` : ""}.`;
  });
}

export async function discardRefundReport(_p: State, f: FormData): Promise<State> {
  return run("refund", async (u) => {
    const rep = await prisma.refundReport.findUnique({ where: { id: str(f, "id") } });
    if (!rep || rep.status !== "draft") fail("التقرير ده اتأكد أو اتلغى قبل كده.");
    await prisma.$transaction(async (tx) => {
      await tx.refundReport.update({ where: { id: rep!.id }, data: { status: "discarded" } });
      await logAudit(tx, u.id, "refund_report_discard", rep!.month, { report: rep!.id, file: rep!.fileName });
    });
    return "اتلغت المعاينة — مفيش حاجة اتسجلت.";
  });
}

/** الإجراء على استرداد معلق (من الجدول) */
export async function setRefundAction(_p: State, f: FormData): Promise<State> {
  return run("refund", async (u) => {
    const cfg = await getRefundCfg();
    const r = await prisma.refund.findUnique({ where: { id: str(f, "id") } });
    if (!r) fail("الاسترداد مش موجود.");
    if (r!.actionKey) fail("اتاخد إجراء في الاسترداد ده قبل كده.");
    const action = cfg.actions.find((a) => a.key === str(f, "action"));
    if (!action) fail("اختاري الإجراء.");
    const reason = cfg.reasons.find((x) => x.key === r!.reasonKey);
    let note = "";
    try {
      note = await prisma.$transaction((tx) => applyRefundAction(tx, r!.id, action!, u.id, { needsConfirm: reason?.part === "data" }));
    } catch (e) { fail((e as Error).message); }
    return `اتسجل الإجراء «${action!.label}»${note ? ` — ${note}` : ""}.`;
  });
}

/** قرار الكود المرشح للغلق بسبب تكرار الاسترداد: غلق الخدمة + إعادة بحث · أو تغاضي واستكمال القرار من غير تعويض */
export async function decideRefundRepeat(_p: State, f: FormData): Promise<State> {
  return run("decision.stop", async (u) => {
    const rr = await prisma.refundRepeat.findUnique({ where: { id: str(f, "id") } });
    if (!rr || rr.status !== "pending") fail("الترشيح ده اتقرر فيه قبل كده.");
    const how = str(f, "how"), note = str(f, "note");
    if (how !== "close" && how !== "waive") fail("اختاري الإجراء.");
    const svc = await prisma.service.findUnique({ where: { id: rr!.serviceId }, select: { name: true } });
    const msg = await prisma.$transaction(async (tx) => {
      const done = await tx.refundRepeat.updateMany({ where: { id: rr!.id, status: "pending" }, data: { status: how === "close" ? "closed" : "waived", decidedAt: new Date(), decidedById: u.id, note } });
      if (done.count !== 1) fail("الترشيح ده اتقرر فيه قبل كده.");
      const lines = await tx.decisionLine.findMany({ where: { caseCode: rr!.caseCode, serviceId: rr!.serviceId, status: "active", stoppedAt: null }, select: { id: true, decisionId: true } });
      // أي تعويض لسه ما اتصرفش عن الاستردادات اللي فاتت بيتلغي (في الحالتين)
      const comps = await tx.refund.findMany({ where: { caseCode: rr!.caseCode, compEntitlementId: { not: null }, entitlement: { line: { serviceId: rr!.serviceId } } }, select: { compEntitlementId: true } });
      const unsentComp = await tx.entitlement.findMany({ where: { id: { in: comps.map((c) => c.compEntitlementId!) }, sentAt: null, stoppedAt: null }, select: { id: true, lineId: true } });
      const why = how === "close" ? "غلق الخدمة بسبب تكرار الاسترداد — إعادة بحث" : "التغاضي عن الاستردادات السابقة — استكمال القرار من غير تعويض";
      if (unsentComp.length) {
        await tx.entitlement.updateMany({ where: { id: { in: unsentComp.map((e) => e.id) } }, data: { stoppedAt: new Date(), stoppedReason: why } });
        await tx.decisionLine.updateMany({ where: { id: { in: unsentComp.map((e) => e.lineId) } }, data: { status: "withdrawn", stoppedAt: new Date(), stoppedById: u.id, stopReason: why } });
        await tx.task.updateMany({ where: { entitlementId: { in: unsentComp.map((e) => e.id) }, status: { in: ["new", "in_progress", "stuck"] } }, data: { status: "cancelled", result: `أُلغيت: ${why}` } });
      }
      // الاستردادات المعلقة على الخدمة دي بتتقفل «بدون تعويض»
      await tx.refund.updateMany({ where: { caseCode: rr!.caseCode, actionKey: "", entitlement: { line: { serviceId: rr!.serviceId } } }, data: { actionKey: "none", actedAt: new Date(), actedById: u.id, settlement: "settled", settledAt: new Date(), settledById: u.id } });
      let stopped = 0;
      if (how === "close") {
        for (const l of lines.filter((l) => !unsentComp.some((e) => e.lineId === l.id))) {
          await tx.decisionLine.update({ where: { id: l.id }, data: { status: "stopped", stoppedAt: new Date(), stoppedById: u.id, stopReason: why } });
          const ents = await tx.entitlement.findMany({ where: { lineId: l.id, sentAt: null, legacySent: false, stoppedAt: null }, select: { id: true } });
          if (ents.length) {
            await tx.entitlement.updateMany({ where: { id: { in: ents.map((e) => e.id) } }, data: { stoppedAt: new Date(), stoppedReason: why } });
            await tx.task.updateMany({ where: { entitlementId: { in: ents.map((e) => e.id) }, status: { in: ["new", "in_progress", "stuck"] } }, data: { status: "cancelled", result: `أُلغيت: ${why}` } });
          }
          stopped++;
        }
        // الحالة تروح «إعادة البحث» (قايمة التجديد / إعادة البحث)
        const decIds = [...new Set(lines.map((l) => l.decisionId))];
        if (decIds.length) await tx.decision.updateMany({ where: { id: { in: decIds }, renewalStatus: { in: ["none"] } }, data: { renewalStatus: "sent", renewalAt: new Date(), renewalById: u.id, renewalNote: why } });
        await logOp(tx, u.id, AUTO_OPS.renewal, { caseCode: rr!.caseCode, result: `${svc?.name ?? ""} · ${why}`, ref: rr!.id });
      } else {
        await logOp(tx, u.id, AUTO_OPS.action, { caseCode: rr!.caseCode, result: `${svc?.name ?? ""} · ${why}`, ref: rr!.id });
      }
      await logAudit(tx, u.id, "refund_repeat_decision", rr!.caseCode, { service: svc?.name, decision: how, note, months: rr!.months, compCancelled: unsentComp.length, linesStopped: stopped });
      return how === "close"
        ? `اتقفلت «${svc?.name}» للكود ${rr!.caseCode} واتبعت لإعادة البحث${unsentComp.length ? ` · اتلغى ${unsentComp.length} تعويض ما اتصرفش` : ""}.`
        : `الكود ${rr!.caseCode} هيكمّل قراره عادي من غير تعويض${unsentComp.length ? ` · اتلغى ${unsentComp.length} تعويض ما اتصرفش` : ""}.`;
    });
    return msg;
  });
}
