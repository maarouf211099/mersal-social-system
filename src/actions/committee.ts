"use server";

import { redirect } from "next/navigation";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { fail, run, str, type State } from "@/lib/action";
import { can } from "@/lib/perms";
import { logAudit, logOp } from "@/lib/ops";
import { AUTO_OPS } from "@/lib/constants";
import { readRecvFields } from "@/lib/case-changes";
import { syncInKind } from "@/lib/inkind";
import { nextDecisionNo } from "@/lib/decision-no";
import { applyExclusion } from "@/lib/exclusions";
import { lineText, snapOf, syncCommittee } from "@/lib/committee";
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
    const grants = plan.lines.filter((l) => l.action === "grant");
    const overlaps = grants.filter((l) => l.overlap);
    const override = str(f, "override") === "1";
    if (overlaps.length && !(override && can(u, "decision.override")))
      fail(`${overlaps.map((l) => `«${l.service}» ${l.overlap}`).join(" · ")}. محتاج اعتماد المشرف للتداخل (أو أوقف القرار القديم الأول).`);
    // بيانات الاستلام لكل خدمة: اللي اقترحه السيستم + اللي الموظفة كتبته
    const recvOf = grants.map((l) => ({ ...(l.recv ?? {}), ...readRecvFields(f, `r${l.i}_`) }));
    const exists = plan.caseExists;
    let decisionId: string | null = null, no = "";
    await prisma.$transaction(async (tx) => {
      // نفس القرار اتأكد من عملية تانية في نفس اللحظة؟
      const lock = await tx.committeeDecision.updateMany({ where: { id, status: "pending", sourceVersion: cd.sourceVersion }, data: { status: "confirmed" } });
      if (!lock.count) fail("القرار اتأكد أو اتحدّث من شوية — افتحه تاني.");
      if (!exists) {
        await tx.case.create({ data: { code: cd.caseCode, name: cd.caseName || cd.caseCode, createdById: u.id, updatedById: u.id } });
        await logAudit(tx, u.id, "case_created", cd.caseCode, { name: cd.caseName, via: "committee", ref: cd.committeeRef });
      }
      if (grants.length) {
        no = await nextDecisionNo();
        const d = await tx.decision.create({ data: {
          no, caseCode: cd.caseCode, issueDate: cd.decisionDate!, text: cd.decisionText, createdById: u.id,
          overrideNote: overlaps.length ? `قرار لجنة #${cd.committeeRef} — تداخل اعتمده ${u.name}` : "",
          lines: { create: grants.map((l, k) => ({
            ...recvOf[k], caseCode: cd.caseCode, serviceId: l.svc!.id, amount: l.amountN, months: l.months, startMonth: l.start!, endMonth: l.end!,
            note: l.note, mismatchNote: l.months === 0 ? "مرة واحدة (قرار لجنة)" : "",
          })) },
        } });
        decisionId = d.id;
        await logOp(tx, u.id, AUTO_OPS.decision, { caseCode: cd.caseCode, result: `${no} · قرار لجنة #${cd.committeeRef} · ${grants.map((l) => l.service).join("، ")}`, ref: d.id });
      }
      for (const l of plan.lines.filter((x) => x.action === "exclude")) {
        const r = await applyExclusion(tx, { caseCode: cd.caseCode, serviceId: l.svc!.id, serviceName: l.service, fromMonth: plan.due!, decisionDate: cd.decisionDate!, ref: cd.committeeRef, reason: l.note, userId: u.id });
        await logOp(tx, u.id, "استبعاد خدمة بقرار لجنة", { caseCode: cd.caseCode, result: `${l.service} من ${plan.due} · ${r.lines} خدمة · ${r.ents} استحقاق اتوقف`, ref: id });
      }
      await tx.committeeDecision.update({ where: { id }, data: {
        confirmedById: u.id, confirmedAt: new Date(), confirmedVersion: cd.sourceVersion, confirmedSnapshot: snapOf(cd) as unknown as Prisma.InputJsonValue,
        decisionId, responsibleId: responsible, correctionRequested: false,
      } });
      await logAudit(tx, u.id, "committee_confirmed", cd.caseCode, {
        ref: cd.committeeRef, version: cd.sourceVersion, decision: no || null, responsible, due: plan.due, lines: plan.lines.map(lineText), override: overlaps.length ? true : undefined,
      });
    });
    return `تم تأكيد قرار اللجنة #${cd.committeeRef}${no ? ` — القرار ${no}` : ""}${exists ? "" : ` وتسجيل الحالة ${cd.caseCode}`}.`;
  });
  if (r?.ok) await syncInKind(true).catch((e) => console.error("[inkind]", e));
  if (r?.ok) redirect(`/committee?done=${encodeURIComponent(id)}`);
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
