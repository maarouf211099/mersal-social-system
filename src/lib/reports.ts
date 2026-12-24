import type { Sheet } from "./xlsx";
import "server-only";
import { getRefundCfg } from "./refund-cfg-db";
import { PART_LABELS, REFUND_TEMPLATE_HEADS } from "./refund-cfg";
import type { RRow } from "./refunds";
import { vals } from "./multi";
import { prisma } from "./prisma";
import { getSettings } from "./settings";
import { lastMonths, metrics, staffStats, type Filter } from "./metrics";
import { STAGES } from "./stage";
import { fmtMonth, addMonths, currentMonth } from "./months";
import { fmtDate, fmtDur, fmtTs, pct } from "./format";
import { userNames } from "./users";
import { cycleList, cycleRow, CYCLE_HEADS, batchCodes, fullOf } from "./cycle-list";
import { casesSheet, readCaseFilter } from "./cases-list";
import { closedLines, closingCandidates, closingSheet } from "./closing";
import { ALL_MONTHS, dataFilter, dataList } from "./data-list";

const KIND_LABELS: Record<string, string> = { financial: "مالي", card: "كارت", in_kind: "عيني", service: "خدمات" };
import { RENEWAL_LABELS, OP_STATUS_LABELS } from "./constants";

/** صفوف التصدير (CSV) — نفس الأرقام اللي في الشاشة */
export async function exportRows(kind: string, m: string, f: Filter, extra: Record<string, string>): Promise<{ name: string; rows: (string | number)[][]; title?: string; sheets?: Sheet[] }> {
  const st = await getSettings();
  const names = await userNames();
  if (kind === "data") {
    const isAll = extra.m === ALL_MONTHS;
    const dm = isAll ? ALL_MONTHS : m;
    const rows = dataFilter(await dataList(dm), { view: extra.view || "all", who: extra.who, svc: extra.svc, tries: extra.tries, q: extra.q });
    const label = isAll ? "كل الشهور" : fmtMonth(m);
    return { name: `استكمال-البيانات-${isAll ? "كل-الشهور" : m}`, title: `مؤسسة مرسال · الإدارة الاجتماعية — استكمال بيانات الاستلام · ${label}${extra.svc ? ` · ${extra.svc}` : ""} · ${rows.length} حالة`,
      rows: [["الكود", "الاسم", "رقم الهاتف", "الناقص", "الخدمات", "القرار", "محاولات بدون رد", "آخر محاولة", "المسؤول"],
        ...rows.map((r) => [r.code, r.name, r.phone, r.missing.join("، "), r.ents.map((e) => e.serviceName + (isAll ? ` (${fmtMonth(e.month)})` : e.month !== m ? ` (مؤجل ${fmtMonth(e.month)})` : "")).join(" + "),
          r.ents.map((e) => `${e.line.decision.no} · ${e.serviceName} ${Number(e.line.amount)} ج · ${fmtMonth(e.line.startMonth)} ← ${fmtMonth(e.line.endMonth)}`).join(" + "), r.tries, r.lastTry ? fmtTs(r.lastTry) : "", r.assignee ? names.name(r.assignee) : ""])] };
  }
  if (kind === "refund-template") {
    const cfg = await getRefundCfg();
    return { name: "نموذج-تقرير-الاسترداد", sheets: [
      { name: "التقرير", rows: [REFUND_TEMPLATE_HEADS, ["12345", 500, "كفالة شهرية", cfg.reasons[0]?.label ?? "", cfg.actions[0]?.label ?? ""]] },
      { name: "الأسباب المعتمدة", rows: [["سبب الاسترداد", "راجع للموظف؟", "الجزء في التقييم", "الدرجات"], ...cfg.reasons.map((r) => [r.label, r.staff ? "نعم" : "لا", PART_LABELS[r.part] ?? "—", r.points || ""])] },
      { name: "الإجراءات المعتمدة", rows: [["الإجراء المتخذ"], ...cfg.actions.map((a) => [a.label])] },
    ], rows: [REFUND_TEMPLATE_HEADS] };
  }
  if (kind === "refund-rejected") {
    const rep = await prisma.refundReport.findUnique({ where: { id: extra.id ?? "" } });
    if (!rep) throw new Error("نوع تصدير غير معروف");
    const bad = (rep.rows as unknown as RRow[]).filter((r) => r.errors?.length);
    return { name: `المرفوض-${rep.month}`, rows: [[...REFUND_TEMPLATE_HEADS, "سبب الرفض"], ...bad.map((r) => [r.code, r.amount ?? "", r.service, r.reason, r.action, r.errors.join(" · ")])] };
  }
  if (kind === "closing") {
    if (extra.view === "closed") {
      const ls = await closedLines(m);
      return { name: `خدمات-اتقفلت-${m}`, title: `مؤسسة مرسال · الإدارة الاجتماعية — خدمات اتقفلت في ${fmtMonth(m)} · ${ls.length}`,
        rows: [["الكود", "الاسم", "رقم الهاتف", "الخدمة", "المستفيد", "رقم القرار", "نص القرار", "سبب الغلق", "قفلها", "وقت الغلق"],
          ...ls.map((l) => [l.caseCode, l.decision.case.name, l.decision.case.phone, l.service.name, l.beneficiary, l.decision.no, l.decision.text, l.stopReason, names.name(l.stoppedById), fmtTs(l.stoppedAt)])] };
    }
    const rows = await closingCandidates();
    return { name: `مرشحة-للغلق-${currentMonth()}`, title: `مؤسسة مرسال · الإدارة الاجتماعية — خدمات مرشحة للغلق (عدم الوصول للحالة شهرين) · ${rows.length}`, rows: closingSheet(rows) };
  }
  if (kind === "cases") {
    const cf = readCaseFilter((k) => extra[k] ?? "");
    const { rows, cases } = await casesSheet(cf);
    return { name: `الحالات-والقرارات-${currentMonth()}`, title: `مؤسسة مرسال · الإدارة الاجتماعية — الحالات والقرارات · ${cases} حالة · ${rows.length - 1} صف (صف لكل خدمة في كل قرار)`, rows };
  }
  if (kind === "cycle") {
    const kindKey = extra.kind || "financial";
    const batchIds = extra.batch ? vals(extra.batch) : [];
    const batches = batchIds.length ? await prisma.paymentBatch.findMany({ where: { id: { in: batchIds } }, orderBy: { createdAt: "asc" } }) : [];
    const batch = batches.length === 1 ? batches[0] : null;
    const svcNames = extra.svc ? (await prisma.service.findMany({ where: { id: { in: vals(extra.svc) } }, select: { name: true } })).map((x) => x.name).join(" + ") : "";
    const svc = svcNames ? { name: svcNames } : null;
    const { list: light, prevOf, followDays } = await cycleList({ m, kind: kindKey, svc: extra.svc, stage: extra.stage, q: extra.q, batch: extra.batch, data: extra.data, res: extra.res, recv: extra.recv, resexp: extra.resexp, deferred: extra.deferred, prev: extra.prev });
    const list = await fullOf(light, followDays);
    const codes = await batchCodes(list.map((e) => e.batchId));
    const total = list.reduce((a, e) => a + e.amountN, 0);
    // أكتر من دفعة ← ملف واحد للحسابات: شيت مجمّع + شيت لكل دفعة
    if (batches.length > 1) {
      const sum = (l: typeof list) => l.reduce((a, e) => a + e.amountN, 0).toLocaleString("en-US");
      const rowOf = (e: (typeof list)[number]) => cycleRow(e, e.batchId ? codes.get(e.batchId) ?? "" : "", prevOf.get(e.id));
      const codesTxt = batches.map((b) => b.code).join("، ");
      return {
        name: `دفعات-${batches.length}-${m}`,
        title: `مؤسسة مرسال · الإدارة الاجتماعية — ${batches.length} دفعات (${codesTxt}) · ${list.length} حالة · الإجمالي ${sum(list)} جنيه`,
        rows: [CYCLE_HEADS, ...list.map(rowOf)],
        sheets: [
          { name: `كل الدفعات (${batches.length})`, title: `مؤسسة مرسال · الإدارة الاجتماعية — ${batches.length} دفعات (${codesTxt}) · ${list.length} حالة · الإجمالي ${sum(list)} جنيه`, rows: [CYCLE_HEADS, ...list.map(rowOf)] },
          ...batches.map((b) => { const l = list.filter((e) => e.batchId === b.id); return { name: `دفعة ${b.code}`, title: `مؤسسة مرسال · الإدارة الاجتماعية — دفعة ${b.code} · ${l.length} حالة · الإجمالي ${sum(l)} جنيه`, rows: [CYCLE_HEADS, ...l.map(rowOf)] }; }),
        ],
      };
    }
    const label = batch ? `دفعة ${batch.code}` : `${svc?.name ?? KIND_LABELS[kindKey] ?? ""} ${fmtMonth(m)}`;
    return {
      name: batch ? `دفعة-${batch.code}` : `دورة-الصرف-${svc?.name ?? KIND_LABELS[kindKey] ?? kindKey}-${m}`,
      title: `مؤسسة مرسال · الإدارة الاجتماعية — ${label} · ${list.length} حالة · الإجمالي ${total.toLocaleString("en-US")} جنيه`,
      rows: [CYCLE_HEADS, ...list.map((e) => cycleRow(e, e.batchId ? codes.get(e.batchId) ?? "" : "", prevOf.get(e.id)))],
    };
  }
  if (kind === "month") {
    const M = await metrics(m, f, st.followDays);
    const full = await fullOf(M.ents, st.followDays);
    return { name: `تقرير-${m}`, rows: [["الكود", "الاسم", "المحافظة", "الجنسية", "الخدمة", "المستفيد", "القيمة", "الموقف", "المحوّل", "مرجع التحويل", "المسترد", "وصل للمستفيد", "محاولات المتابعة", "أرسله", "تاريخ الإرسال"],
      ...full.map((e) => [e.caseCode, e.case.name, e.case.governorate, e.case.nationality, e.serviceName, e.line.beneficiary, e.amountN, STAGES[e.stage].label, e.transferred, e.transfer?.ref ?? "", e.refundTotal, e.received, e.attempts.length, names.name(e.sentById), fmtTs(e.sentAt)])] };
  }
  if (kind === "staff") {
    const rows = await staffStats(m, f);
    return { name: `الموظفين-${m}`, rows: [["الموظف", "مهام مسندة", "المسند المكتمل", "نسبة الإنجاز", "نفّذ بنفسه", "العمليات", "عمليات مكتملة", "متوسط زمن التنفيذ", "متأخرة", "أُرجعت", "الإنتاجية بالأوزان"],
      ...rows.map((r) => [names.name(r.uid), r.assigned, r.assignedDone, pct(r.assignedDone, r.assigned), r.doneBy, r.ops, r.opsDone, fmtDur(r.avgMs), r.late, r.returned, r.weight])] };
  }
  if (kind === "ops") {
    const [y, mo] = m.split("-").map(Number);
    const ops = await prisma.operation.findMany({ where: { date: { gte: new Date(Date.UTC(y, mo - 1, 1)), lt: new Date(Date.UTC(y, mo, 1)) }, ...(f.staff ? { userId: f.staff } : {}), ...(extra.team ? { team: extra.team } : {}), ...(extra.status ? { status: extra.status as any } : {}), ...(extra.by ? { userId: extra.by } : {}) }, orderBy: { createdAt: "asc" } });
    return { name: `العمليات-${m}`, rows: [["تاريخ التنفيذ", "العملية", "الفريق", "كود الحالة", "اسم الحالة (كود مش مسجل)", "الجهة", "النتيجة", "الملاحظات", "التكلفة", "العدد", "الوزن", "حالة التنفيذ", "المنفذ", "تاريخ ووقت التسجيل", "تلقائية"],
      ...ops.map((o) => [fmtDate(o.date), o.type, o.team, o.caseCode ?? o.extCode, o.caseName, o.dept, o.result, o.notes, o.cost == null ? "" : Number(o.cost), o.count, Number(o.weight), OP_STATUS_LABELS[o.status], names.name(o.userId), fmtTs(o.createdAt), o.auto ? "نعم" : "لا"])] };
  }
  if (kind === "compare") {
    const ms = lastMonths(m);
    const Ms = await Promise.all(ms.map((x) => metrics(x, f, st.followDays)));
    const def: [string, (x: (typeof Ms)[number]) => number][] = [["عمليات منفذة", (x) => x.opsTotal], ["خدمات مستحقة", (x) => x.ents.length], ["حالات مستفيدة", (x) => x.beneficiaries], ["خدمات لم تُستلم", (x) => x.notReceived], ["المحوّل", (x) => x.transferred], ["المسترد", (x) => x.refunded], ["صافي المصروف", (x) => x.net], ["قرارات جديدة", (x) => x.newDecs]];
    return { name: `مقارنة-${m}`, rows: [["المؤشر", ...ms.map(fmtMonth)], ...def.map(([l, fn]) => [l, ...Ms.map(fn)])] };
  }
  if (kind === "renewal") {
    const cm = currentMonth();
    const view = extra.view || "soon";
    const decs = await prisma.decision.findMany({ where: view === "sent" ? { renewalStatus: "sent" } : { status: "active" }, include: { case: true, lines: { include: { service: true } } } });
    const rows = decs.map((d) => ({ d, end: d.lines.reduce((a, l) => (l.endMonth > a ? l.endMonth : a), "") })).filter(({ d, end }) =>
      view === "ending" ? end === m && d.renewalStatus === "none" : view === "ended" ? end < cm : view === "sent" ? d.renewalStatus === "sent"
        : d.renewalStatus === "none" && end >= m && end >= cm && end <= addMonths(m, st.renewLead) && (!extra.end || end === extra.end))
      .sort((a, b) => a.d.caseCode.localeCompare(b.d.caseCode, "en", { numeric: true }) || a.end.localeCompare(b.end)); // قرارات الحالة تحت بعض
    return { name: `التجديد-${view}-${extra.end && view === "soon" ? extra.end : m}`, rows: [["رقم القرار", "الكود", "الاسم", "الهاتف", "المحافظة", "الخدمات", "نص القرار", "بداية القرار", "آخر شهر", "موقف التجديد"],
      ...rows.map(({ d, end }) => [d.no, d.caseCode, d.case.name, d.case.phone, d.case.governorate, d.lines.map((l) => l.service.name).join(" + "), d.text, fmtMonth(d.lines.reduce((a, l) => (!a || l.startMonth < a ? l.startMonth : a), "")), fmtMonth(end), RENEWAL_LABELS[d.renewalStatus]])] };
  }
  throw new Error("نوع تصدير غير معروف");
}

// خلية نصية بتبدأ بـ = + - @ Excel بيشغّلها كمعادلة (اسم أو ملاحظة متكتبة كده) — نسبقها بـ ' عشان تتقري نص
const safeCell = (c: string | number) => {
  const s = String(c ?? "");
  return typeof c === "string" && /^[=+\-@\t\r]/.test(s) && !/^[-+]?\d[\d.,\s]*$/.test(s) ? "'" + s : s;
};
export const toCSV = (rows: (string | number)[][]) =>
  "﻿" + rows.map((r) => r.map((c) => { const s = safeCell(c); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; }).join(",")).join("\r\n");
