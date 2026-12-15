"use server";
import { redirect } from "next/navigation";
import type { QaFindingStatus, QaSeverity, QaVerdict } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { run, fail, str, num, dateOf, type State } from "@/lib/action";
import { can } from "@/lib/perms";
import { logAudit } from "@/lib/ops";
import { isMonth } from "@/lib/months";
import { FINDING_STATUSES, SEVERITIES, VERDICTS, VERDICT_LABELS } from "@/lib/qa/const";
import { DEFAULT_QA, getQaConfig, getQaMonth } from "@/lib/qa/config";
import { coverageOf, population, selectSample } from "@/lib/qa/sample";
import { evaluateCase } from "@/lib/qa/evaluate";
import { approveCase, FINDING_FIELDS } from "@/lib/qa/findings";
import { ensureMatrix } from "@/lib/qa/matrix";

const int = (f: FormData, k: string, def: number, min = 0, max = 1000) => { const v = num(f, k); return isNaN(v) ? def : Math.min(max, Math.max(min, Math.round(v))); };

/** عينة جديدة — بتتحفظ مرة واحدة ومفيش تعديل عليها بعد كده (مع سبب اختيار كل عملية) */
export async function createSample(_p: State, f: FormData): Promise<State> {
  let id = "";
  const st = await run("qa", async (u) => {
    const month = str(f, "month");
    if (!isMonth(month)) fail("اختار الشهر.");
    const cfg = await getQaConfig();
    await ensureMatrix();
    const params = {
      size: int(f, "size", cfg.sampleSize, 1, 500), minPerStaff: int(f, "minPerStaff", cfg.minPerStaff, 0, 50),
      highRiskPct: int(f, "highRiskPct", cfg.highRiskPct, 0, 100), priorPct: int(f, "priorPct", cfg.priorPct, 0, 100), seed: Math.floor(Math.random() * 2 ** 31),
    };
    const { ops, excluded } = await population(month, cfg);
    if (!ops.length) fail(`مفيش عمليات منفذة في ${month} بعد تاريخ سريان الإجراء (${cfg.effectiveDate}).`);
    const picks = await selectSample(month, ops, params);
    const s = await prisma.$transaction(async (tx) => {
      const s = await tx.qaSample.create({ data: { month, params: { ...params, excluded, procVersion: cfg.procVersion }, population: ops.length, coverage: coverageOf(ops, picks) as never, createdById: u.id } });
      await tx.qaSampleCase.createMany({ data: picks.map((o) => ({
        sampleId: s.id, caseCode: o.caseCode, lineId: o.lineId, inKindId: o.inKindId, month: o.month, serviceName: o.serviceName, serviceGroup: o.serviceGroup,
        staffId: o.staffId, staffIds: o.staffIds, executedAt: o.executedAt, reason: o.reason, reasonNote: o.reasonNote,
      })) });
      await logAudit(tx, u.id, "qa_sample_create", `عينة #${s.no}`, { month, population: ops.length, picked: picks.length, params });
      return s;
    });
    for (const sc of await prisma.qaSampleCase.findMany({ where: { sampleId: s.id } })) await evaluateCase(sc);
    id = s.id;
    return `العينة #${s.no}: ${picks.length} عملية من ${ops.length}.`;
  });
  if (id) redirect(`/quality/samples/${id}`);
  return st;
}

/** إعادة التقييم الآلي (بيحدّث المقترح بس) لعملية لسه ما اتعتمدتش */
export async function reevaluate(_p: State, f: FormData): Promise<State> {
  return run("qa", async (u) => {
    const sc = await prisma.qaSampleCase.findUnique({ where: { id: str(f, "id") } });
    if (!sc) fail("العملية مش موجودة.");
    if (sc!.approvedAt) fail("العملية اتعتمدت — مفيش تعديل.");
    const n = await evaluateCase(sc!);
    await logAudit(prisma, u.id, "qa_reevaluate", sc!.caseCode, { sampleCase: sc!.id });
    return `اتقيّمت ${n} بند.`;
  });
}

const notOwn = (u: { id: string }, sc: { staffIds: string[] }) => { if (sc.staffIds.includes(u.id)) fail("مينفعش تراجع عملية إنت شاركت في تنفيذها — خلّي مراجع تاني يراجعها."); };

/** حفظ أحكام المراجع (وتغيير الحكم الآلي لازم سبب) — و«حفظ واعتماد» بيعتمد كمان */
export async function saveReview(_p: State, f: FormData): Promise<State> {
  return run("qa", async (u) => {
    const sc = await prisma.qaSampleCase.findUnique({ where: { id: str(f, "id") }, include: { results: true } });
    if (!sc) fail("العملية مش موجودة.");
    notOwn(u, sc!);
    if (sc!.approvedAt) return "العملية دي معتمدة من قبل — مفيش تعديل ولا ملاحظات جديدة.";
    const now = new Date();
    const changes: { item: string; from: string | null; to: string | null; reason: string }[] = [];
    const updates: { id: string; data: Record<string, unknown> }[] = [];
    for (const r of sc!.results) {
      const raw = str(f, `v_${r.id}`);
      const v = (VERDICTS as string[]).includes(raw) ? (raw as QaVerdict) : null;
      const note = str(f, `n_${r.id}`), why = str(f, `o_${r.id}`);
      if (v && r.proposed && v !== r.proposed && !why) fail(`البند ${r.itemCode}: لازم تكتب سبب تغيير الحكم الآلي (${VERDICT_LABELS[r.proposed]} ← ${VERDICT_LABELS[v]}).`);
      if (v === r.verdict && note === r.note && why === r.overrideReason) continue;
      updates.push({ id: r.id, data: { verdict: v, note, overrideReason: v && r.proposed && v !== r.proposed ? why : "", decidedById: u.id, decidedAt: now } });
      if (v !== r.verdict) changes.push({ item: r.itemCode, from: r.verdict ?? r.proposed, to: v, reason: why });
    }
    const approve = str(f, "approve") === "1";
    let msg = "اتحفظ.";
    await prisma.$transaction(async (tx) => {
      for (const x of updates) await tx.qaResult.update({ where: { id: x.id }, data: x.data });
      for (const c of changes) await logAudit(tx, u.id, c.from && c.to && c.from !== c.to && c.reason ? "qa_override" : "qa_verdict", sc!.caseCode, { sampleCase: sc!.id, ...c });
      if (approve) {
        const r = await approveCase(tx, sc!.id, u.id);
        msg = r.already ? "العملية دي معتمدة من قبل — مفيش ملاحظات جديدة." : `اتعتمدت: ${r.findings} ملاحظة جديدة${r.linked ? ` · ${r.linked} عليها ملاحظة مفتوحة من قبل` : ""}.`;
      }
    });
    return msg;
  });
}

/** «اعتماد كل المقترح» للعينة: كل عملية لسه ما اتعتمدتش (ماعدا اللي المراجع شارك في تنفيذها) */
export async function approveAll(_p: State, f: FormData): Promise<State> {
  return run("qa", async (u) => {
    const list = await prisma.qaSampleCase.findMany({ where: { sampleId: str(f, "id"), approvedAt: null } });
    let n = 0, findings = 0, own = 0;
    for (const sc of list) {
      if (sc.staffIds.includes(u.id)) { own++; continue; }
      const r = await prisma.$transaction((tx) => approveCase(tx, sc.id, u.id));
      if (!r.already) { n++; findings += r.findings; }
    }
    return `اتعتمدت ${n} عملية · ${findings} ملاحظة جديدة${own ? ` · ${own} إنت شاركت في تنفيذها ومحتاجة مراجع تاني` : ""}.`;
  });
}

/** تعديل ملاحظة / الإجراء التصحيحي: المراجع والمدير كل حاجة، ومسؤول الإجراء التحليل والتنفيذ بس */
export async function updateFinding(_p: State, f: FormData): Promise<State> {
  return run(undefined, async (u) => {
    const cur = await prisma.qaFinding.findUnique({ where: { id: str(f, "id") } });
    if (!cur) fail("الملاحظة مش موجودة.");
    const reviewer = can(u, "qa");
    const owner = cur!.ownerId === u.id;
    if (!reviewer && !owner) fail("التعديل للمراجع أو مسؤول الإجراء بس.");
    // المراجع مايقفلش/يخفّفش ملاحظة على شغله هو — صلاحياته عليها زي مسؤول الإجراء بس (المدير مستثنى)
    if (reviewer && cur!.staffId === u.id && u.role !== "admin" && !owner) fail("الملاحظة دي على شغلك أنت — مراجع تاني أو المدير يعدّل فيها.");
    const asReviewer = reviewer && !(cur!.staffId === u.id && u.role !== "admin");
    const want: Record<string, unknown> = {};
    const status = str(f, "status") as QaFindingStatus;
    if (status && FINDING_STATUSES.includes(status)) want.status = status;
    for (const k of ["rootCause", "corrective", "preventive", "rereviewResult", "effectiveness", "description"] as const) if (f.has(k)) want[k] = str(f, k);
    if (f.has("ownerId")) want.ownerId = str(f, "ownerId") || null;
    if (f.has("targetDate")) { const d = str(f, "targetDate"); want.targetDate = d ? dateOf(d) ?? fail("الموعد المستهدف مش مظبوط.") : null; }
    if (f.has("severity") && (SEVERITIES as string[]).includes(str(f, "severity"))) want.severity = str(f, "severity") as QaSeverity;
    if (!asReviewer) {
      for (const k of ["rereviewResult", "effectiveness", "description", "ownerId", "severity", "targetDate"]) delete want[k];
      if (want.status && !["analysis", "action_required", "in_progress", "awaiting_rereview"].includes(want.status as string)) fail("الإغلاق وإعادة المراجعة للمراجع بس.");
    }
    const diff = FINDING_FIELDS.filter(([k]) => k in want).map(([k, label]) => {
      const a = cur![k], b = want[k];
      const s = (x: unknown) => (x instanceof Date ? x.toISOString().slice(0, 10) : x == null ? "" : String(x));
      return { field: k, label, old: s(a), new: s(b) };
    }).filter((d) => d.old !== d.new);
    if (!diff.length) return "مفيش تغيير.";
    const reason = str(f, "editReason");
    if (cur!.status === "closed" && !reason) fail("الملاحظة مغلقة — أي تعديل عليها محتاج سبب مكتوب.");
    const next = (want.status as QaFindingStatus | undefined) ?? cur!.status;
    if (next === "closed" && cur!.status !== "closed" && !String(want.rereviewResult ?? cur!.rereviewResult).trim()) fail("مينفعش تتقفل الملاحظة من غير نتيجة إعادة المراجعة.");
    await prisma.$transaction(async (tx) => {
      await tx.qaFinding.update({ where: { id: cur!.id }, data: { ...want, ...(next === "closed" && cur!.status !== "closed" ? { closedAt: new Date() } : {}), ...(next !== "closed" && cur!.status === "closed" ? { closedAt: null } : {}) } });
      await logAudit(tx, u.id, "qa_finding_edit", `ملاحظة #${cur!.no}`, { no: cur!.no, case: cur!.caseCode, changes: diff, reason: reason || undefined });
    });
    return "اتحفظ.";
  });
}

/** الموظف يعترض على ملاحظته */
export async function objectFinding(_p: State, f: FormData): Promise<State> {
  return run(undefined, async (u) => {
    const cur = await prisma.qaFinding.findUnique({ where: { id: str(f, "id") } });
    if (!cur || cur.staffId !== u.id) fail("الملاحظة مش موجودة.");
    if (cur!.objectionDecision) fail("الاعتراض اتقرر فيه خلاص.");
    const text = str(f, "objection");
    if (text.length < 5) fail("اكتب سبب الاعتراض.");
    await prisma.$transaction(async (tx) => {
      await tx.qaFinding.update({ where: { id: cur!.id }, data: { objection: text, objectionAt: new Date() } });
      await logAudit(tx, u.id, "qa_objection", `ملاحظة #${cur!.no}`, { no: cur!.no, objection: text });
    });
    return "اتسجل الاعتراض — المراجع هيقرر فيه.";
  });
}

/** المراجع يقرر في الاعتراض: قبول ← الملاحظة بتتلغي من الحساب وتتقفل · رفض ← تكمل */
export async function decideObjection(_p: State, f: FormData): Promise<State> {
  return run("qa", async (u) => {
    const cur = await prisma.qaFinding.findUnique({ where: { id: str(f, "id") } });
    if (!cur?.objection) fail("مفيش اعتراض.");
    // اللي سجّل الملاحظة (أو الموظف صاحبها) مايحكمش في الاعتراض عليها — مراجع تاني أو المدير
    if ((cur!.createdById === u.id || cur!.staffId === u.id) && u.role !== "admin") fail("الاعتراض ده على ملاحظة سجّلتها أنت — لازم مراجع تاني أو المدير يقرر فيه.");
    const d = str(f, "decision"), note = str(f, "objectionNote");
    if (d !== "accepted" && d !== "rejected") fail("اختار القرار.");
    if (!note) fail("اكتب سبب القرار.");
    if (cur!.objectionDecision) fail("الاعتراض اتقرر فيه خلاص.");
    await prisma.$transaction(async (tx) => {
      // updateMany بشرط إن مفيش قرار — عشان ضغطتين أو مراجعين في نفس اللحظة مايقلبوش القرار
      const done = await tx.qaFinding.updateMany({ where: { id: cur!.id, objectionDecision: "" }, data: {
        objectionDecision: d, objectionNote: note, objectionById: u.id,
        ...(d === "accepted" ? { voided: true, status: "closed", closedAt: new Date(), rereviewResult: `اعتراض مقبول: ${note}` } : {}),
      } });
      if (done.count !== 1) fail("الاعتراض اتقرر فيه خلاص.");
      await logAudit(tx, u.id, "qa_objection_decision", `ملاحظة #${cur!.no}`, { no: cur!.no, decision: d, note });
    });
    return d === "accepted" ? "الاعتراض اتقبل والملاحظة اتلغت من الحساب." : "الاعتراض اترفض.";
  });
}

/** ملاحظة يدوية (من المراجع) */
export async function addFinding(_p: State, f: FormData): Promise<State> {
  return run("qa", async (u) => {
    const caseCode = str(f, "caseCode"), itemCode = str(f, "itemCode"), description = str(f, "description");
    const severity = str(f, "severity") as QaSeverity;
    if (!caseCode || !itemCode || !description) fail("الكود والبند والوصف مطلوبين.");
    if (!SEVERITIES.includes(severity)) fail("اختار الخطورة.");
    const open = await prisma.qaFinding.findFirst({ where: { caseCode, itemCode, status: { notIn: ["closed"] }, voided: false } });
    if (open) fail(`فيه ملاحظة مفتوحة على نفس الحالة والبند (#${open.no}).`);
    const closed = await prisma.qaFinding.findFirst({ where: { caseCode, itemCode, status: "closed", voided: false } });
    const it = await prisma.qaItem.findFirst({ where: { code: itemCode }, orderBy: { validFrom: "desc" } });
    const fd = await prisma.$transaction(async (tx) => {
      const fd = await tx.qaFinding.create({ data: {
        caseCode, itemCode, itemRef: it ? [it.ref, `إصدار ${it.version}`].filter(Boolean).join(" · ") : "", description, severity,
        staffId: str(f, "staffId") || null, source: "manual", status: closed ? "recurring" : "new", repeatOfId: closed?.id ?? null, createdById: u.id,
      } });
      await logAudit(tx, u.id, "qa_finding_new", caseCode, { no: fd.no, item: itemCode, severity, manual: true });
      return fd;
    });
    return `اتسجلت الملاحظة #${fd.no}.`;
  });
}

/** إعدادات المراجعة (المدير) */
export async function saveQaConfig(_p: State, f: FormData): Promise<State> {
  return run("admin", async (u) => {
    const cur = await getQaConfig();
    const eff = str(f, "effectiveDate");
    if (!dateOf(eff)) fail("تاريخ السريان مش مظبوط.");
    const v = {
      effectiveDate: eff, procVersion: str(f, "procVersion") || cur.procVersion,
      cycleStartDay: int(f, "cycleStartDay", DEFAULT_QA.cycleStartDay, 1, 31), permitDay: int(f, "permitDay", DEFAULT_QA.permitDay, 1, 31),
      batchDay: int(f, "batchDay", DEFAULT_QA.batchDay, 1, 31), batchMonthOffset: str(f, "batchMonthOffset") === "0" ? 0 : -1,
      responseDays: int(f, "responseDays", DEFAULT_QA.responseDays, 0, 30), weekend: f.getAll("weekend").map(Number).filter((n) => n >= 0 && n <= 6),
      sampleSize: int(f, "sampleSize", DEFAULT_QA.sampleSize, 1, 500), minPerStaff: int(f, "minPerStaff", DEFAULT_QA.minPerStaff, 0, 50),
      highRiskPct: int(f, "highRiskPct", DEFAULT_QA.highRiskPct, 0, 100), priorPct: int(f, "priorPct", DEFAULT_QA.priorPct, 0, 100),
    };
    await prisma.setting.upsert({ where: { key: "qa_cfg" }, create: { key: "qa_cfg", value: v, updatedById: u.id }, update: { value: v, updatedById: u.id } });
    await logAudit(prisma, u.id, "qa_config", "إعدادات مراجعة الجودة", { from: cur, to: v });
    return "اتحفظت الإعدادات.";
  });
}

/** تقويم الشهر: تواريخ إيميل إذن الصرف + تأخير الحسابات (لحد ما Microsoft 365 يتربط) */
export async function saveQaMonth(_p: State, f: FormData): Promise<State> {
  return run("admin", async (u) => {
    const m = str(f, "month");
    if (!isMonth(m)) fail("اختار الشهر.");
    const permit: Record<string, string> = {};
    for (const g of ["كفالة", "حفاضات", "كارت"]) { const d = str(f, `permit_${g}`); if (d) { if (!dateOf(d)) fail(`تاريخ إذن ${g} مش مظبوط.`); permit[g] = d; } }
    const before = await getQaMonth(m);
    const v = { permit, accountsDelay: str(f, "accountsDelay") === "1", note: str(f, "note") };
    await prisma.setting.upsert({ where: { key: `qa_month:${m}` }, create: { key: `qa_month:${m}`, value: v, updatedById: u.id }, update: { value: v, updatedById: u.id } });
    await logAudit(prisma, u.id, "qa_month", m, { from: before, to: v });
    return `اتحفظ تقويم ${m}.`;
  });
}

/** بند في المصفوفة (المدير): تعديل، أو إصدار جديد ساري من تاريخ (القديم بيقفل قبله — مفيش أثر رجعي) */
export async function saveItem(_p: State, f: FormData): Promise<State> {
  return run("admin", async (u) => {
    const id = str(f, "id");
    const severity = str(f, "severity") as QaSeverity;
    const data = {
      code: str(f, "code"), service: str(f, "service"), ref: str(f, "ref"), version: str(f, "version") || "1", question: str(f, "question"),
      role: str(f, "role"), evidence: str(f, "evidence"), level: str(f, "level"), check: str(f, "check"), severity: SEVERITIES.includes(severity) ? severity : "major" as QaSeverity,
    };
    if (!data.code || !data.question) fail("الكود والسؤال مطلوبين.");
    if (!["execution", "quality", "handling"].includes(data.level)) fail("اختار المستوى.");
    if (!["auto", "human", "both"].includes(data.check)) fail("اختار نوع الفحص.");
    const from = dateOf(str(f, "validFrom")), to = str(f, "validTo") ? dateOf(str(f, "validTo")) : null;
    if (!from) fail("تاريخ «ساري من» مطلوب.");
    const asNew = str(f, "asNew") === "1";
    await prisma.$transaction(async (tx) => {
      if (id && !asNew) {
        const cur = await tx.qaItem.findUniqueOrThrow({ where: { id } });
        const used = await tx.qaResult.count({ where: { itemId: id, sampleCase: { approvedAt: { not: null } } } });
        if (used && (cur.code !== data.code || +cur.validFrom !== +from!)) fail("البند عليه نتايج معتمدة — غيّر الصياغة بس، أو اعمل «إصدار جديد» بتاريخ سريان.");
        await tx.qaItem.update({ where: { id }, data: { ...data, validFrom: from!, validTo: to, updatedById: u.id } });
        await logAudit(tx, u.id, "qa_item_edit", data.code, { from: { ...cur }, to: data });
      } else {
        if (id) {
          const cur = await tx.qaItem.findUniqueOrThrow({ where: { id } });
          if (+from! <= +cur.validFrom) fail("الإصدار الجديد لازم يبدأ بعد بداية الإصدار الحالي.");
          await tx.qaItem.update({ where: { id }, data: { validTo: new Date(+from! - 864e5) } });
        }
        const it = await tx.qaItem.create({ data: { ...data, validFrom: from!, validTo: to, sort: int(f, "sort", 999, 0, 9999), updatedById: u.id } });
        await logAudit(tx, u.id, "qa_item_new", it.code, { version: it.version, validFrom: str(f, "validFrom"), replaces: id || undefined });
      }
    });
    return "اتحفظ البند.";
  });
}
