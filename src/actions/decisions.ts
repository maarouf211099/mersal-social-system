"use server";

import { syncInKind } from "@/lib/inkind";
import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { applyCaseChanges, readCaseFields, readRecvFields, recvDefaults } from "@/lib/case-changes";
import { can } from "@/lib/perms";
import { fail, run, str, strs, dateOf, type State } from "@/lib/action";
import { AUTO_OPS, DEC_STATUS_LABELS } from "@/lib/constants";
import { logAudit, logOp } from "@/lib/ops";
import { expandAllMatching } from "@/lib/renewal-list";
import { nextDecisionNo } from "@/lib/decision-no";
import { currentMonth, fmtMonth, isMonth, spanMonths } from "@/lib/months";

function changedRecv<T extends Record<string, string | undefined>>(cur: T, before: T, hasBefore: boolean): Partial<T> {
  if (!hasBefore) return cur;
  return Object.fromEntries(Object.entries(cur).filter(([k, v]) => (v ?? "") !== (before[k] ?? ""))) as Partial<T>;
}


/** إضافة قرار (وتسجيل الحالة تلقائياً لو الكود جديد) — يمنع التعارض مع قرار ساري لنفس الخدمة */
export async function createDecision(_p: State, f: FormData): Promise<State> {
  let code = "";
  const r = await run("decision", async (u) => {
    code = str(f, "code");
    const name = str(f, "name");
    const issue = dateOf(str(f, "issueDate"));
    const override = str(f, "override");
    const stopReason = str(f, "stopReason");
    const STATUSES = ["active", "stopped", "ended", "withdrawn", "closed"] as const;
    type St = (typeof STATUSES)[number];
    const lineSt = f.getAll("lineStatus").map((v) => String(v) as St);
    const renewOf = str(f, "renewOf");
    const confirmCall = str(f, "confirmCall") === "1"; // الحالة تنزل «استكمال البيانات» لمكالمة تأكيد (البيانات بتفضل زي ما هي)
    if (!code) fail("اكتب كود الحالة.");
    if (!issue) fail("اختار تاريخ القرار.");
    const existing = await prisma.case.findUnique({ where: { code } });
    if (!existing && !name) fail("الكود جديد: اكتب اسم الحالة لتسجيلها.");

    const svcIds = f.getAll("svc").map(String), amounts = f.getAll("amount").map(String), monthsA = f.getAll("months").map(String);
    const starts = f.getAll("start").map(String), ends = f.getAll("end").map(String), notes = f.getAll("note").map(String), bens = f.getAll("beneficiary").map((v) => String(v).trim());
    const items = f.getAll("item").map((v) => String(v).replace(/\s+/g, " ").trim().slice(0, 80));
    if (!svcIds.length) fail("أضف خدمة واحدة على الأقل.");
    const services = await prisma.service.findMany({ where: { id: { in: svcIds } } });
    const lines = svcIds.map((sid, i) => {
      const n = i + 1;
      const svc = services.find((s) => s.id === sid) ?? fail(`الخدمة ${n}: اختار نوع الخدمة.`);
      const amount = Number(amounts[i]);
      const months = Math.floor(Number(monthsA[i]));
      const start = starts[i], end = ends[i];
      if (!(amount >= 0) || amounts[i] === "") fail(`الخدمة ${n}: اكتب القيمة (0 لو مش مالية).`);
      if (!(months >= 0)) fail(`الخدمة ${n}: اكتب المدة (0 أو أكتر).`);
      if (!isMonth(start) || !isMonth(end) || end < start) fail(`الخدمة ${n}: تاريخ النهاية قبل البداية.`);
      const span = spanMonths(start, end);
      const note = (notes[i] ?? "").trim();
      if (months > 0 && span !== months && !note) fail(`الخدمة ${n}: المدة المكتوبة ${months} شهر والمحسوبة من التواريخ ${span}. اكتب ملاحظة توضح السبب.`);
      const st: St = STATUSES.includes(lineSt[i]) ? lineSt[i] : "active";
      // العيني «مرة واحدة» (بيروح «تخصيص التبرعات»): الصنف المطلوب إجباري وبيتنقل باسمه
      const ik = svc.kind === "in_kind" && svc.cycle === "once";
      const item = ik ? items[i] ?? "" : "";
      if (ik && !item) fail(`الخدمة ${n} «${svc.name}» عيني: اكتبي الصنف المطلوب (مثلًا مرتبة / سرير / ثلاجة).`);
      return { svc, amount, months, start, end, note, beneficiary: bens[i] ?? "", status: st, item };
    });
    // نفس الخدمة ممكن تتكرر في نفس القرار (مثلاً كارتين غذائيين) — كل سطر ليه استحقاقه لوحده

    // التعارض مع قرار ساري لنفس الخدمة
    const running = await prisma.decisionLine.findMany({ where: { caseCode: code, decision: { status: "active" }, serviceId: { in: lines.map((l) => l.svc.id) } }, include: { decision: true } });
    for (const [i, l] of lines.entries()) {
      if (l.status !== "active") continue; // الخدمة المسجلة كغير مستمرة مش بتتعارض مع حاجة
      const hit = running.find((x) => x.serviceId === l.svc.id && x.beneficiary === l.beneficiary && !(l.end < x.startMonth || l.start > x.endMonth));
      if (hit && !(override && can(u, "decision.override"))) {
        fail(`الخدمة ${i + 1}: «${l.svc.name}»${l.beneficiary ? ` لـ${l.beneficiary}` : ""} سارية للحالة في قرار ${hit.decision.no} (${fmtMonth(hit.startMonth)} ← ${fmtMonth(hit.endMonth)}). أوقف القرار القديم أولاً أو اطلب مراجعة المشرف.`);
      }
    }
    // القرار «مستمر» لو فيه خدمة واحدة مستمرة على الأقل، وإلا بياخد حالة خدماته (أو «متوقفة» لو مختلفة)
    const set = new Set(lines.map((l) => l.status));
    const status: St = set.has("active") ? "active" : set.size === 1 ? [...set][0] : "stopped";
    let no = str(f, "no");
    if (no && (await prisma.decision.findUnique({ where: { no } }))) fail(`رقم القرار ${no} مسجل من قبل.`);
    no ||= await nextDecisionNo();

    // بيانات الاستلام لكل خدمة: من آخر خدمة بنفس النوع للحالة (وتتأكد في مكالمة استكمال البيانات) — قراءة بس، برا العملية
    // «تعديل بيانات الحالة / الاستلام» من فورم القرار: بيانات الحالة بتتحدث، وبيانات الاستلام دي بتتسجل على خدمات القرار ده
    const editData = !!existing && str(f, "editData") === "1";
    const casePatch = editData ? readCaseFields(f) : {};
    if (editData && !casePatch.name) fail("اسم الحالة مطلوب.");
    // بيانات الاستلام في «تعديل بيانات الحالة / الاستلام» متعبّية من أول خدمة (ممكن تكون كارت SMS) —
    // فاللي اتغيّر بس هو اللي بيتسجل على كل خدمات القرار، والباقي كل خدمة بتاخده من نفس الخدمة أو نوعها
    const recvOverride = editData ? changedRecv(readRecvFields(f, "nr_"), readRecvFields(f, "nr0_"), f.has("nr0_recvName")) : {};
    const recvOf: Awaited<ReturnType<typeof recvDefaults>>[] = [];
    for (const l of lines) recvOf.push({ ...(await recvDefaults(prisma, code, l.svc.id)), ...recvOverride });
    await prisma.$transaction(async (tx) => {
      if (!existing) {
        await tx.case.create({ data: { code, name, createdById: u.id, updatedById: u.id } });
        await logAudit(tx, u.id, "case_created", code, { name, via: "decision" });
      }
      if (editData) await applyCaseChanges(tx, code, casePatch, u.id, "تعديل مع تسجيل قرار");
      const d = await tx.decision.create({
        data: { no, caseCode: code, issueDate: issue!, donor: str(f, "donor"), text: str(f, "text"), overrideNote: override, renewOfId: renewOf || null, createdById: u.id,
          status, ...(status !== "active" ? { stopReason, stoppedAt: new Date(), stoppedById: u.id } : {}),
          lines: { create: lines.map((l, i) => ({ ...recvOf[i], confirmCall: confirmCall && l.status === "active", caseCode: code, serviceId: l.svc.id, amount: l.amount, months: l.months, startMonth: l.start, endMonth: l.end, mismatchNote: l.note, note: l.item, beneficiary: l.beneficiary,
            status: l.status, ...(l.status !== "active" ? { stoppedAt: new Date(), stoppedById: u.id, stopReason: stopReason || DEC_STATUS_LABELS[l.status] } : {}) })) } },
      });
      if (renewOf) await tx.decision.update({ where: { id: renewOf }, data: { renewalStatus: "renewed", renewalAt: new Date(), renewalById: u.id, renewalNote: `قرار التجديد ${no}` } });
      await logOp(tx, u.id, AUTO_OPS.decision, { caseCode: code, result: `${no} · ${lines.map((l) => l.svc.name).join("، ")}`, ref: d.id });
      await logAudit(tx, u.id, renewOf ? "decision_renewed" : "decision_created", code, { no, lines: lines.length, override: override || undefined });
    });
    return `تم حفظ القرار ${no}${existing ? "" : ` وتسجيل الحالة ${code}`}.`;
  });
  if (r?.ok) await syncInKind(true).catch((e) => console.error("[inkind]", e));
  if (r?.ok) redirect(`/cases/${encodeURIComponent(code)}?saved=1`);
  return r;
}

/** إيقاف / سحب / إغلاق كمنتهي — يوقف الاستحقاقات غير المرسلة من الشهر الحالي وما بعده ويلغي مهامها */
export async function stopDecisions(_p: State, f: FormData): Promise<State> {
  const status = str(f, "status") as "stopped" | "withdrawn" | "ended" | "closed";
  return run(status === "ended" ? "close" : "decision.stop", async (u) => {
    await expandAllMatching(f);
    const ids = strs(f, "ids");
    const reason = str(f, "reason");
    if (!ids.length) fail("حدد قراراً واحداً على الأقل.");
    if (!["stopped", "withdrawn", "ended", "closed"].includes(status)) fail("اختار الحالة الجديدة للقرار.");
    if (!reason) fail("اكتب السبب.");
    const cm = currentMonth();
    await prisma.$transaction(async (tx) => {
      for (const id of ids) {
        const d = await tx.decision.findUniqueOrThrow({ where: { id } });
        if (d.status !== "active") continue;
        await tx.decision.update({ where: { id }, data: { status, stopReason: reason, stoppedAt: new Date(), stoppedById: u.id } });
        await tx.decisionLine.updateMany({ where: { decisionId: id, status: "active" }, data: { status } });
        // أي حالة غير «مستمرة» = للحصر بس: كل اللي ما اتبعتش من القرار بيتوقف (حتى المؤجل)
        const ents = await tx.entitlement.findMany({ where: { decisionId: id, sentAt: null, legacySent: false, stoppedAt: null }, select: { id: true } });
        if (ents.length) {
          await tx.entitlement.updateMany({ where: { id: { in: ents.map((e) => e.id) } }, data: { stoppedAt: new Date(), stoppedReason: reason } });
          await tx.task.updateMany({ where: { entitlementId: { in: ents.map((e) => e.id) }, status: { in: ["new", "in_progress", "stuck"] } }, data: { status: "cancelled", result: `أُلغيت: ${reason}` } });
        }
        // لو الحالة مالهاش قرار مستمر تاني: مهام استكمال بياناتها بتتلغي
        if (!(await tx.decision.count({ where: { caseCode: d.caseCode, status: "active" } })))
          await tx.task.updateMany({ where: { kind: "confirm", caseCode: d.caseCode, status: { in: ["new", "in_progress", "stuck"] } }, data: { status: "cancelled", result: `أُلغيت: القرار ${DEC_STATUS_LABELS[status]}` } });
        await logOp(tx, u.id, AUTO_OPS.closeDecision, { caseCode: d.caseCode, result: `${d.no} · ${DEC_STATUS_LABELS[status]} · ${reason}`, ref: id });
      }
      await logAudit(tx, u.id, "decision_status", `${ids.length} قرار`, { status, reason, ids });
    });
    return `تم تحويل ${ids.length} قرار إلى «${DEC_STATUS_LABELS[status]}».`;
  });
}

/** إرسال قرارات قاربت على الانتهاء للتجديد / إعادة البحث */
export async function sendForRenewal(_p: State, f: FormData): Promise<State> {
  return run("renewal", async (u) => {
    await expandAllMatching(f);
    const ids = strs(f, "ids");
    const note = str(f, "note");
    if (!ids.length) fail("حدد قراراً واحداً على الأقل.");
    await prisma.$transaction(async (tx) => {
      for (const id of ids) {
        const d = await tx.decision.update({ where: { id }, data: { renewalStatus: "sent", renewalAt: new Date(), renewalById: u.id, renewalNote: note } });
        await logOp(tx, u.id, AUTO_OPS.renewal, { caseCode: d.caseCode, result: `إرسال للتجديد · ${d.no}`, notes: note, ref: id });
      }
      await logAudit(tx, u.id, "renewal_sent", `${ids.length} قرار`, { note });
    });
    return `أُرسلت ${ids.length} حالة للتجديد.`;
  });
}

export async function markNotRenewed(_p: State, f: FormData): Promise<State> {
  return run("renewal", async (u) => {
    const id = str(f, "id");
    const d = await prisma.decision.update({ where: { id }, data: { renewalStatus: "not_renewed", renewalAt: new Date(), renewalById: u.id } });
    await prisma.auditLog.create({ data: { userId: u.id, action: "renewal_not_renewed", target: d.caseCode, meta: { no: d.no } } });
    return "سُجل: لم يُجدد.";
  });
}

/** قائمة «تنتهي هذا الشهر»: إرسال للتجديد أو إغلاق كمنتهي أو إيقاف — لنفس التحديد */
export async function endingBulk(p: State, f: FormData): Promise<State> {
  const op = str(f, "op");
  if (op === "renew") { if (!str(f, "note")) f.set("note", str(f, "reason")); return sendForRenewal(p, f); }
  const fd = new FormData();
  await expandAllMatching(f);
  strs(f, "ids").forEach((id) => fd.append("ids", id));
  if (op === "close") { fd.set("status", "ended"); fd.set("reason", str(f, "reason") || "انتهاء المدة"); }
  else if (op === "stop") { fd.set("status", "stopped"); fd.set("reason", str(f, "reason")); }
  else return { error: "اختار الإجراء." };
  return stopDecisions(p, fd);
}

/** غلق خدمة (سطر في قرار) لوحدها بسبب — من «قائمة الغلق». لو كل خدمات القرار اتقفلت، القرار نفسه بيتوقف */
export async function closeLines(_p: State, f: FormData): Promise<State> {
  return run("decision.stop", async (u) => {
    const ids = strs(f, "ids");
    const reason = str(f, "reason");
    if (!ids.length) fail("حدد خدمة واحدة على الأقل.");
    if (!reason) fail("اكتب سبب الغلق.");
    let n = 0;
    await prisma.$transaction(async (tx) => {
      for (const id of ids) {
        const l = await tx.decisionLine.findUnique({ where: { id }, include: { service: true, decision: { include: { lines: true } } } });
        if (!l || l.stoppedAt) continue;
        await tx.decisionLine.update({ where: { id }, data: { status: "closed", stoppedAt: new Date(), stoppedById: u.id, stopReason: reason } });
        // كل اللي ما اتبعتش من الخدمة دي (المؤجل والحالي) بيتوقف، ومهامه بتتلغي
        const ents = await tx.entitlement.findMany({ where: { lineId: id, sentAt: null, legacySent: false, stoppedAt: null }, select: { id: true } });
        if (ents.length) {
          await tx.entitlement.updateMany({ where: { id: { in: ents.map((e) => e.id) } }, data: { stoppedAt: new Date(), stoppedReason: reason } });
          await tx.task.updateMany({ where: { entitlementId: { in: ents.map((e) => e.id) }, status: { in: ["new", "in_progress", "stuck"] } }, data: { status: "cancelled", result: `أُلغيت: غلق الخدمة · ${reason}` } });
        }
        const others = l.decision.lines.filter((x) => x.id !== id && !x.stoppedAt);
        if (!others.length && l.decision.status === "active") {
          await tx.decision.update({ where: { id: l.decisionId }, data: { status: "closed", stopReason: reason, stoppedAt: new Date(), stoppedById: u.id } });
        }
        await logOp(tx, u.id, AUTO_OPS.closeDecision, { caseCode: l.caseCode, result: `غلق خدمة ${l.service.name} · ${l.decision.no} · ${reason}`, ref: id });
        n++;
      }
      await logAudit(tx, u.id, "lines_closed", `${n} خدمة`, { reason, ids });
    });
    return `اتقفلت ${n} خدمة. نزّل شيت «اتقفلت هذا الشهر» وابعته في الإيميل للإثبات.`;
  });
}

/** إرسال حالات للتجديد بالكود (من خارج القائمة): لكل كود آخر قرار مستمر له، أو آخر قرار لو مفيش مستمر */
export async function sendCodesForRenewal(_p: State, f: FormData): Promise<State> {
  return run("renewal", async (u) => {
    const codes = [...new Set(str(f, "codes").split(/[\s,،;]+/).map((c) => c.trim()).filter(Boolean))];
    const note = str(f, "note");
    if (!codes.length) fail("اكتب كود واحد على الأقل (كود في كل سطر أو بينهم مسافة).");
    if (codes.length > 2000) fail("الحد 2000 كود في المرة.");
    const decs = await prisma.decision.findMany({ where: { caseCode: { in: codes } }, include: { lines: { select: { endMonth: true } } }, orderBy: { issueDate: "desc" } });
    const endOf = (d: (typeof decs)[number]) => d.lines.reduce((m, l) => (l.endMonth > m ? l.endMonth : m), "");
    const sent: string[] = [], missing: string[] = [], already: string[] = [];
    await prisma.$transaction(async (tx) => {
      for (const code of codes) {
        const mine = decs.filter((d) => d.caseCode === code);
        if (!mine.length) { missing.push(code); continue; }
        const active = mine.filter((d) => d.status === "active").sort((a, b) => endOf(b).localeCompare(endOf(a)));
        const d = active[0] ?? mine[0];
        if (d.renewalStatus === "sent") { already.push(code); continue; }
        await tx.decision.update({ where: { id: d.id }, data: { renewalStatus: "sent", renewalAt: new Date(), renewalById: u.id, renewalNote: note || "إرسال بالكود من خارج القائمة" } });
        await logOp(tx, u.id, AUTO_OPS.renewal, { caseCode: code, result: `إرسال للتجديد · ${d.no} (بالكود)`, notes: note, ref: d.id });
        sent.push(code);
      }
      await logAudit(tx, u.id, "renewal_sent_codes", `${sent.length} كود`, { note, sent: sent.length, missing, already: already.length });
    }, { timeout: 60_000 });
    if (!sent.length && !already.length) fail(`ولا كود من دول مسجل في السيستم: ${missing.slice(0, 30).join("، ")}`);
    return [`أُرسلت ${sent.length} حالة للتجديد.`, already.length ? `${already.length} كانت مرسلة قبل كده.` : "", missing.length ? `مش مسجلين في السيستم (${missing.length}): ${missing.slice(0, 30).join("، ")}${missing.length > 30 ? "…" : ""}` : ""].filter(Boolean).join(" ");
  });
}
