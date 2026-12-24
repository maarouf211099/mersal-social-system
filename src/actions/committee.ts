"use server";

import { redirect } from "next/navigation";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { fail, run, str, type State } from "@/lib/action";
import { can } from "@/lib/perms";
import { logAudit, logOp } from "@/lib/ops";
import { AUTO_OPS } from "@/lib/constants";
import { readRecvFields } from "@/lib/case-changes";
import { syncInKind } from "@/lib/inkind";
import { nextDecisionNo } from "@/lib/decision-no";
import { applyExclusion } from "@/lib/exclusions";
import { LOCAL_ROWS, committeeBack, cleanLines, lineText, noSourceLines, snapOf, syncCommittee, type CLine } from "@/lib/committee";
import { planOf } from "@/lib/committee-plan";

/** «اسحب دلوقتي» من مرسال الأونلاين */
export async function syncNow(_p: State, _f: FormData): Promise<State> {
  return run("decision", async (u) => {
    const st = await syncCommittee(u.id);
    if (st.lastError) fail(`السحب ماكملش: ${st.lastError}`);
    return `تم السحب: ${st.lastNew ?? 0} قرار جديد · ${st.lastChanged ?? 0} اتعدّل.`;
  });
}

async function load(id: string) {
  const cd = await prisma.committeeDecision.findUnique({ where: { id } });
  if (!cd) fail("القرار مش موجود.");
  return cd!;
}

/**
 * تأكيد قرار لجنة: خانات اللجنة (الخدمة/القيمة/الكمية/المدة/التاريخ/النوع) بتتاخد زي ما اتسحبت — مفيش خانة منهم في الفورم أصلاً.
 * الموظفة بتكمّل بيانات الاستلام لكل خدمة (r{i}_…) والمسؤول بس. بيتعمل قرار في السيستم (والحالة لو جديدة)،
 * والاستبعاد بيوقف الخدمة من شهر التنفيذ المستحق.
 */
export async function confirmCommittee(_p: State, f: FormData): Promise<State> {
  let id = "";
  const r = await run("decision", async (u) => {
    id = str(f, "id");
    const cd = await load(id);
    if (cd.status !== "pending") fail(cd.status === "correction" ? "القرار عليه طلب تصحيح للجنة — بيرجع للتأكيد لما يتعدّل في مرسال ويتسحب." : "القرار مش في انتظار التأكيد.");
    if (str(f, "ver") !== cd.sourceVersion) fail("القرار اتحدّث من مرسال وإنت فاتحه — افتحه تاني وراجع النسخة الجديدة.");
    const plan = await planOf(cd);
    if (plan.problems.length) fail(plan.problems.join(" · "));
    const responsible = str(f, "responsible") || u.id;
    if (!(await prisma.user.findFirst({ where: { id: responsible, isActive: true, deletedAt: null } }))) fail("اختار المسؤول.");
    // «خدمة إضافية»: القرار القديم بنفس الخدمة يفضل زي ما هو، والجديد بمدته من شهر التنفيذ
    const grants = plan.lines.filter((l) => l.action === "grant").map((l) => (l.replaces.length && str(f, `keep${l.i}`) === "1" ? { ...l, replaces: [], start: l.start0, end: l.end0, extra: true } : { ...l, extra: false }));
    const replaced = grants.flatMap((l) => l.replaces.map((x) => ({ ...x, service: l.service })));
    // تجديد لقرار قديم بنفس الخدمة (خلص أو اتبعت للتجديد) ← بيتربط بيه ويبقى «تم التجديد»
    const renews = [...new Map(grants.filter((l) => !l.extra && l.renews).map((l) => [l.renews!.decisionId, l.renews!])).values()];
    // بيانات الاستلام لكل خدمة: اللي اقترحه السيستم + اللي الموظفة كتبته
    const recvOf = grants.map((l) => ({ ...(l.recv ?? {}), ...readRecvFields(f, `r${l.i}_`) }));
    const exists = plan.caseExists;
    const excludes = plan.lines.filter((l) => l.action === "exclude");
    // الحالة مسجلة قبل كده: تنزل «استكمال البيانات» لمكالمة تأكيد (البيانات القديمة بتفضل زي ما هي) ولا البيانات مؤكدة
    const confirmCall = exists && str(f, "confirmCall") === "1";
    let decisionId: string | null = null, no = "";
    await prisma.$transaction(async (tx) => {
      // نفس القرار اتأكد من عملية تانية في نفس اللحظة؟
      const lock = await tx.committeeDecision.updateMany({ where: { id, status: "pending", sourceVersion: cd.sourceVersion }, data: { status: "confirmed" } });
      if (!lock.count) fail("القرار اتأكد أو اتحدّث من شوية — افتحه تاني.");
      if (!exists) {
        await tx.case.create({ data: { code: cd.caseCode, name: cd.caseName || cd.caseCode, createdById: u.id, updatedById: u.id } });
        await logAudit(tx, u.id, "case_created", cd.caseCode, { name: cd.caseName, via: "committee", ref: cd.committeeRef });
      }
      // القرار بيتسجل في السيستم بكل خدماته: الصرف «مستمرة» والاستبعاد سطر «استبعاد» (من غير استحقاقات) — عشان القرار يبان في ملف الحالة
      if (grants.length || excludes.length) {
        no = await nextDecisionNo();
        const exWhy = `استبعاد بقرار لجنة #${cd.committeeRef}`;
        const d = await tx.decision.create({ data: {
          no, caseCode: cd.caseCode, issueDate: cd.decisionDate!, text: cd.decisionText, createdById: u.id, renewOfId: renews[0]?.decisionId ?? null,
          overrideNote: replaced.length ? `قرار لجنة #${cd.committeeRef} — بدل ${[...new Set(replaced.map((x) => x.decisionNo))].join("، ")} (نفس الخدمة)` : "",
          ...(grants.length ? {} : { status: "withdrawn" as const, stopReason: exWhy, stoppedAt: new Date(), stoppedById: u.id }),
          lines: { create: [
            ...grants.map((l, k) => ({
              ...recvOf[k], confirmCall, caseCode: cd.caseCode, serviceId: l.svc!.id, amount: l.amountN, months: l.months, startMonth: l.start!, endMonth: l.end!,
              note: l.note, mismatchNote: [l.months === 0 ? "مرة واحدة (قرار لجنة)" : "", l.extra ? "خدمة إضافية جنب قرار ساري بنفس الخدمة" : ""].filter(Boolean).join(" · "),
            })),
            ...excludes.map((l) => ({
              caseCode: cd.caseCode, serviceId: l.svc!.id, amount: 0, months: 0, startMonth: plan.due!, endMonth: plan.due!,
              note: l.note, mismatchNote: `استبعاد من ${plan.due}`, status: "withdrawn" as const, stoppedAt: new Date(), stoppedById: u.id, stopReason: [exWhy, l.note].filter(Boolean).join(" — "),
            })),
          ] },
        } });
        decisionId = d.id;
        for (const x of renews) {
          const done = await tx.decision.updateMany({ where: { id: x.decisionId, renewalStatus: { in: ["none", "sent"] } }, data: { renewalStatus: "renewed", renewalAt: new Date(), renewalById: u.id, renewalNote: `قرار لجنة #${cd.committeeRef} · ${no}` } });
          if (done.count) await logAudit(tx, u.id, "decision_renewed", cd.caseCode, { no, old: x.decisionNo, via: `قرار لجنة #${cd.committeeRef}` });
        }
        await logOp(tx, u.id, AUTO_OPS.decision, { caseCode: cd.caseCode, result: `${no} · قرار لجنة #${cd.committeeRef} · ${[...grants.map((l) => l.service), ...excludes.map((l) => `⛔ استبعاد ${l.service}`)].join("، ")}`, ref: d.id });
      }
      // القرار القديم بنفس الخدمة: يتقفل على آخر شهر اتبعت، واللي بعده ومااتبعتش يتوقف (والخدمات التانية في القديم ماتتلمسش)
      for (const x of replaced) {
        const why = `اتقفل بقرار لجنة #${cd.committeeRef}${no ? ` (القرار ${no})` : ""} بنفس الخدمة`;
        const line = await tx.decisionLine.findUnique({ where: { id: x.lineId } });
        if (!line || line.status !== "active" || line.stoppedAt) continue;
        if (!x.closeAt) await tx.decisionLine.update({ where: { id: x.lineId }, data: { status: "withdrawn", stoppedAt: new Date(), stoppedById: u.id, stopReason: `${why} — مااتبعتش منه حاجة` } });
        else if (x.closeAt < line.endMonth) await tx.decisionLine.update({ where: { id: x.lineId }, data: { endMonth: x.closeAt, note: [line.note, `${why} (كانت لحد ${line.endMonth})`].filter(Boolean).join(" · ") } });
        const ents = await tx.entitlement.findMany({ where: { lineId: x.lineId, sentAt: null, legacySent: false, stoppedAt: null, ...(x.closeAt ? { month: { gt: x.closeAt } } : {}) }, select: { id: true } });
        if (ents.length) {
          await tx.entitlement.updateMany({ where: { id: { in: ents.map((e) => e.id) } }, data: { stoppedAt: new Date(), stoppedReason: why } });
          await tx.task.updateMany({ where: { entitlementId: { in: ents.map((e) => e.id) }, status: { in: ["new", "in_progress", "stuck"] } }, data: { status: "cancelled", result: `أُلغيت: ${why}` } });
        }
        // القرار القديم كله اتغطى بالجديد (كل خدماته الشغالة اتقفلت) ← «تم التجديد»
        const left = await tx.decisionLine.count({ where: { decisionId: x.decisionId, status: "active", stoppedAt: null, id: { notIn: replaced.map((r) => r.lineId) } } });
        if (!left) await tx.decision.update({ where: { id: x.decisionId }, data: { renewalStatus: "renewed", renewalAt: new Date(), renewalById: u.id, renewalNote: `قرار لجنة #${cd.committeeRef}${no ? ` · ${no}` : ""}` } });
        await logAudit(tx, u.id, "committee_replaced", cd.caseCode, { ref: cd.committeeRef, old: x.decisionNo, service: x.service, oldEnd: x.endMonth, closeAt: x.closeAt, ents: ents.length, decision: no || null });
      }
      for (const l of excludes) {
        const r = await applyExclusion(tx, { caseCode: cd.caseCode, serviceId: l.svc!.id, serviceName: l.service, fromMonth: plan.due!, decisionDate: cd.decisionDate!, ref: cd.committeeRef, reason: l.note, userId: u.id });
        await logOp(tx, u.id, "استبعاد خدمة بقرار لجنة", { caseCode: cd.caseCode, result: `${l.service} من ${plan.due} · ${r.lines} خدمة · ${r.ents} استحقاق اتوقف`, ref: id });
      }
      await tx.committeeDecision.update({ where: { id }, data: {
        confirmedById: u.id, confirmedAt: new Date(), confirmedVersion: cd.sourceVersion, confirmedSnapshot: snapOf(cd) as unknown as Prisma.InputJsonValue,
        decisionId, responsibleId: responsible, correctionRequested: false,
      } });
      await logAudit(tx, u.id, "committee_confirmed", cd.caseCode, {
        ref: cd.committeeRef, version: cd.sourceVersion, decision: no || null, responsible, due: plan.due, lines: plan.lines.map(lineText), replaced: replaced.length ? replaced.map((x) => `${x.decisionNo}→${x.closeAt ?? "ملغي"}`) : undefined,
      });
    });
    return `تم تأكيد قرار اللجنة #${cd.committeeRef}${no ? ` — القرار ${no}` : ""}${exists ? "" : ` وتسجيل الحالة ${cd.caseCode}`}${renews.length ? ` · تجديد لـ${renews.map((x) => x.decisionNo).join("، ")}` : ""}${replaced.length ? ` · اتقفل ${[...new Set(replaced.map((x) => x.decisionNo))].join("، ")} (نفس الخدمة)` : ""}.`;
  });
  if (r?.ok) await syncInKind(true).catch((e) => console.error("[inkind]", e));
  if (r?.ok) { const back = committeeBack(str(f, "back")); redirect(`/committee?${back ? `${back}&` : ""}done=${encodeURIComponent(id)}`); }
  return r;
}

/** «طلب تصحيح للجنة»: القرار بيفضل معلّق لحد ما يتعدّل في مرسال ويتسحب تاني */
export async function requestCorrection(_p: State, f: FormData): Promise<State> {
  return run("decision", async (u) => {
    const cd = await load(str(f, "id"));
    const reason = str(f, "reason");
    if (!reason) fail("اكتب سبب طلب التصحيح.");
    if (cd.status !== "pending") fail("طلب التصحيح للقرارات اللي في انتظار التأكيد بس.");
    await prisma.$transaction(async (tx) => {
      await tx.committeeDecision.update({ where: { id: cd.id }, data: { status: "correction", correctionRequested: true, correctionReason: reason, correctionAt: new Date(), correctionById: u.id } });
      await logAudit(tx, u.id, "committee_correction", cd.caseCode, { ref: cd.committeeRef, version: cd.sourceVersion, reason });
    });
    return "اتسجل طلب التصحيح — القرار معلّق لحد ما يتعدّل في مرسال الأونلاين.";
  });
}

/** «إلغاء — غير تابع للإدارة»: القرار مابيتسحبش في الحالات والقرارات ومحدش يشتغل عليه (ومن غير ما يتبعت حاجة للجنة) */
export async function dismissCommittee(_p: State, f: FormData): Promise<State> {
  const r = await run("decision", async (u) => {
    const cd = await load(str(f, "id"));
    if (cd.status !== "pending" && cd.status !== "correction") fail("الإلغاء للقرارات اللي لسه ما اتأكدتش بس.");
    const reason = str(f, "reason") || "غير تابع للإدارة";
    await prisma.$transaction(async (tx) => {
      const done = await tx.committeeDecision.updateMany({ where: { id: cd.id, status: cd.status }, data: { status: "dismissed", dismissedAt: new Date(), dismissedById: u.id, dismissReason: reason } });
      if (done.count !== 1) fail("القرار اتغيّر وإنت فاتحه — حدّث الصفحة.");
      await tx.task.updateMany({ where: { notes: `/committee/${cd.id}`, status: { in: ["new", "in_progress", "stuck"] } }, data: { status: "cancelled", result: `أُلغيت: قرار اللجنة ${reason}` } });
      await logAudit(tx, u.id, "committee_dismissed", cd.caseCode, { ref: cd.committeeRef, version: cd.sourceVersion, from: cd.status, reason });
    });
    return `اتلغى قرار اللجنة #${cd.committeeRef} (${reason}) — مش هيتسحب في الحالات والقرارات.`;
  });
  // من صفحة القرار ← يرجع للقايمة بنفس الفلاتر (زي التأكيد)
  if (r?.ok && f.has("back")) { const back = committeeBack(str(f, "back")); redirect(`/committee?${back ? `${back}&` : ""}dismissed=${encodeURIComponent(str(f, "id"))}`); }
  return r;
}

/** رجوع عن «غير تابع للإدارة» ← يرجع «في انتظار التأكيد» */
export async function undismissCommittee(_p: State, f: FormData): Promise<State> {
  return run("decision", async (u) => {
    const cd = await load(str(f, "id"));
    if (cd.status !== "dismissed") fail("القرار مش ملغي.");
    await prisma.$transaction(async (tx) => {
      await tx.committeeDecision.update({ where: { id: cd.id }, data: { status: cd.deleted ? "cancelled" : "pending", dismissedAt: null, dismissedById: null, dismissReason: "" } });
      await logAudit(tx, u.id, "committee_undismissed", cd.caseCode, { ref: cd.committeeRef, reason: cd.dismissReason });
    });
    return `قرار اللجنة #${cd.committeeRef} رجع «في انتظار التأكيد».`;
  });
}

/** القرار اتعدّل/اتلغى في المصدر بعد التأكيد: المسؤول راجع النسختين وعدّل التنفيذ بنفسه (لو محتاج) ← «تم التعامل» */
export async function handleSourceChange(_p: State, f: FormData): Promise<State> {
  return run("decision", async (u) => {
    const cd = await load(str(f, "id"));
    const note = str(f, "note");
    if (cd.status !== "source_changed") fail("القرار مش متعلّم «اتعدّل في المصدر».");
    if (!note) fail("اكتب إيه اللي اتعمل في التنفيذ (أو ليه مش محتاج تغيير).");
    if (str(f, "ver") !== cd.sourceVersion) fail("فيه نسخة أحدث اتسحبت — افتحه تاني.");
    await prisma.$transaction(async (tx) => {
      await tx.committeeDecision.update({ where: { id: cd.id }, data: {
        status: "confirmed", confirmedVersion: cd.sourceVersion, confirmedSnapshot: snapOf(cd) as unknown as Prisma.InputJsonValue,
        changeHandledAt: new Date(), changeHandledById: u.id, changeNote: note,
      } });
      await tx.task.updateMany({ where: { caseCode: cd.caseCode, kind: "manual", notes: `/committee/${cd.id}`, status: { in: ["new", "in_progress", "stuck"] } }, data: { status: "done", completedAt: new Date(), completedById: u.id, result: note } });
      await logAudit(tx, u.id, "committee_change_handled", cd.caseCode, { ref: cd.committeeRef, version: cd.sourceVersion, note, deleted: cd.deleted });
    });
    return "اتسجل — النسخة الجديدة بقت هي المعتمدة.";
  });
}

/** تغيير المسؤول عن قرار متأكد */
export async function setResponsible(_p: State, f: FormData): Promise<State> {
  return run("decision", async (u) => {
    const cd = await load(str(f, "id"));
    const who = str(f, "responsible");
    if (!(await prisma.user.findFirst({ where: { id: who, isActive: true, deletedAt: null } }))) fail("اختار المسؤول.");
    await prisma.$transaction(async (tx) => {
      await tx.committeeDecision.update({ where: { id: cd.id }, data: { responsibleId: who } });
      await logAudit(tx, u.id, "committee_responsible", cd.caseCode, { ref: cd.committeeRef, from: cd.responsibleId, to: who });
    });
    return "اتغيّر المسؤول.";
  });
}

/** تصحيح إجراء سطر من سطور اللجنة: «صرف» ← «استبعاد» أو العكس (نص القرار بيقول حاجة واللجنة سمّعت غيرها). تاني ضغطة بترجّعه */
export async function fixLineAction(_p: State, f: FormData): Promise<State> {
  return run("decision", async (u) => {
    const cd = await load(str(f, "id"));
    if (cd.status !== "pending" && cd.status !== "correction") fail("التصحيح للقرارات اللي لسه ما اتأكدتش بس.");
    if (str(f, "ver") !== cd.sourceVersion) fail("القرار اتحدّث من مرسال وإنتي فاتحاه — افتحيه تاني.");
    const service = str(f, "service");
    const src = cleanLines(cd.lines).find((l) => l.service === service);
    if (!src) fail("الخدمة دي مش في سطور اللجنة.");
    const before = cleanLines(cd.localLines);
    const had = before.some((l) => l.fix && l.service === service);
    const to = src!.action === "grant" ? "exclude" as const : "grant" as const;
    const lines = had ? before.filter((l) => !(l.fix && l.service === service)) : [...before, { ...src!, action: to, months: to === "exclude" ? null : src!.months, fix: true }];
    await prisma.$transaction(async (tx) => {
      await tx.committeeDecision.update({ where: { id: cd.id }, data: lines.length
        ? { localLines: lines as unknown as Prisma.InputJsonValue, localLinesById: u.id, localLinesAt: new Date() }
        : { localLines: Prisma.DbNull, localLinesById: null, localLinesAt: null } });
      await logAudit(tx, u.id, "committee_fix_action", cd.caseCode, { ref: cd.committeeRef, version: cd.sourceVersion, service, from: had ? to : src!.action, to: had ? src!.action : to });
    });
    const lbl = (a: string) => (a === "exclude" ? "استبعاد" : "صرف");
    return had ? `«${service}» رجعت «${lbl(src!.action)}» زي ما اللجنة بعتتها.` : `«${service}» اتسجلت «${lbl(to)}» بدل «${lbl(src!.action)}» — راجعي التنفيذ تحت وكمّلي التأكيد.`;
  });
}

/** قرار اجتماعي جه من غير سطور خدمات: الفريق بيختار الخدمات من نص القرار (بتتنفذ زي سطور اللجنة بالظبط) */
export async function setLocalLines(_p: State, f: FormData): Promise<State> {
  return run("decision", async (u) => {
    const cd = await load(str(f, "id"));
    if (cd.status !== "pending" && cd.status !== "correction") fail("الخدمات بتتختار للقرارات اللي لسه ما اتأكدتش بس.");
    const src = cleanLines(cd.lines);
    if (str(f, "ver") !== cd.sourceVersion) fail("القرار اتحدّث من مرسال وإنتي فاتحاه — افتحيه تاني.");
    const services = await prisma.service.findMany({ where: { isActive: true }, select: { name: true, kind: true } });
    const numOf = (k: string) => { const v = str(f, k).replace(/[,،\s]/g, "").replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))); return v === "" ? null : Number(v); };
    const lines: CLine[] = [];
    for (let i = 0; i < LOCAL_ROWS; i++) {
      const service = str(f, `l${i}_service`);
      if (!service) continue;
      const svc = services.find((x) => x.name === service);
      if (!svc) fail(`الخدمة «${service}» مش في السيستم.`);
      const action = str(f, `l${i}_action`) === "exclude" ? "exclude" as const : "grant" as const;
      const amount = numOf(`l${i}_amount`), qty = numOf(`l${i}_qty`), months = numOf(`l${i}_months`);
      for (const [v, what] of [[amount, "القيمة"], [qty, "الكمية"], [months, "المدة"]] as const) if (v != null && (!Number.isFinite(v) || v < 0)) fail(`«${service}»: ${what} مش رقم صحيح.`);
      if (action === "grant" && amount == null && qty == null) fail(`«${service}»: اكتبي القيمة أو الكمية.`);
      if (months != null && (!Number.isInteger(months) || months > 36)) fail(`«${service}»: المدة بالشهور (0 = مرة واحدة، لحد 36).`);
      if (src.some((x) => x.service === service && x.action === action)) fail(`«${service}» موجودة في سطور اللجنة أصلًا — الخدمة الناقصة بس اللي بتتضاف هنا.`);
      lines.push({ service, action, amount, qty, months: action === "exclude" ? null : months ?? 1, note: str(f, `l${i}_note`) });
    }
    const before = cleanLines(cd.localLines);
    lines.push(...before.filter((l) => l.fix)); // تصحيحات الإجراء بتفضل زي ما هي
    await prisma.$transaction(async (tx) => {
      await tx.committeeDecision.update({ where: { id: cd.id }, data: lines.length
        ? { localLines: lines as unknown as Prisma.InputJsonValue, localLinesById: u.id, localLinesAt: new Date() }
        : { localLines: Prisma.DbNull, localLinesById: null, localLinesAt: null } });
      await logAudit(tx, u.id, "committee_local_lines", cd.caseCode, { ref: cd.committeeRef, version: cd.sourceVersion, before: before.map(lineText), lines: lines.map(lineText) });
    });
    return lines.length ? `اتحفظت ${lines.length} خدمة — راجعي التنفيذ تحت وكمّلي التأكيد.` : "اتشالت الخدمات اللي كانت متختارة.";
  });
}
