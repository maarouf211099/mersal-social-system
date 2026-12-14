import "server-only";
import type { ServiceKind } from "@prisma/client";
import { prisma } from "../prisma";
import { addMonths, monthRange } from "../months";
import { OPEN_FINDING } from "./const";
import type { QaConfig } from "./config";

/** مجموعة الخدمة في المصفوفة (من اسم الخدمة ونوعها) */
export function serviceGroup(name: string, kind: ServiceKind): string {
  if (/كفال/.test(name)) return "كفالة";
  if (kind === "card" || /كارت/.test(name)) return "كارت";
  if (/حفاض/.test(name)) return "حفاضات";
  if (/غذائ|موسم|رمضان|عيد|شنط|كرتون|كراتين/.test(name)) return "غذائي وموسمي";
  if (kind === "in_kind") return "عيني";
  return "أخرى";
}
/** الطبي مش مسؤولية الإدارة الاجتماعية — برا المجتمع */
export const isMedical = (name: string) => /علاج|طب|دواء|عمليات?\s|أشعة|تحاليل/.test(name);

/** عملية منفذة: خدمة قرار في شهر (استحقاق اتبعت) أو بند عيني اتسلّم في الشهر */
export type Op = {
  key: string; caseCode: string; lineId: string | null; inKindId: string | null; month: string;
  serviceName: string; serviceGroup: string; staffId: string | null; staffIds: string[]; executedAt: Date;
};

export async function population(month: string, cfg: QaConfig): Promise<{ ops: Op[]; excluded: { future: number; medical: number; beforeProc: number } }> {
  const r = monthRange(month);
  const eff = new Date(`${cfg.effectiveDate}T00:00:00Z`);
  const ents = await prisma.entitlement.findMany({
    where: { month, sentAt: { not: null } },
    select: {
      id: true, caseCode: true, lineId: true, sentAt: true, sentById: true, confirmedById: true, followById: true, createdById: true,
      transfer: { select: { userId: true } }, attempts: { select: { userId: true } },
      line: { select: { service: { select: { name: true, kind: true } }, decision: { select: { issueDate: true, createdById: true } } } },
    },
  });
  const ops: Op[] = [];
  const excluded = { future: 0, medical: 0, beforeProc: 0 };
  for (const e of ents) {
    const svc = e.line.service;
    if (isMedical(svc.name)) { excluded.medical++; continue; }
    if (e.line.decision.issueDate.getTime() >= r.lt.getTime()) { excluded.future++; continue; }
    if (e.sentAt!.getTime() < eff.getTime()) { excluded.beforeProc++; continue; }
    const ids = [e.sentById, e.confirmedById, e.followById, e.transfer?.userId, e.line.decision.createdById, ...e.attempts.map((a) => a.userId)].filter((x): x is string => !!x);
    ops.push({ key: `L:${e.lineId}:${month}`, caseCode: e.caseCode, lineId: e.lineId, inKindId: null, month, serviceName: svc.name, serviceGroup: serviceGroup(svc.name, svc.kind),
      staffId: e.sentById ?? e.confirmedById ?? null, staffIds: [...new Set(ids)], executedAt: e.sentAt! });
  }
  const items = await prisma.inKindItem.findMany({
    where: { status: "received", receivedAt: { gte: new Date(`${month}-01T00:00:00Z`), lt: new Date(`${addMonths(month, 1)}-01T00:00:00Z`) }, noDecision: false },
    select: { id: true, caseCode: true, lineId: true, receivedAt: true, createdById: true, category: true, item: true, line: { select: { service: { select: { name: true, kind: true } } } }, events: { select: { userId: true, action: true } } },
  });
  for (const it of items) {
    const name = it.line?.service.name ?? it.category;
    if (isMedical(name)) { excluded.medical++; continue; }
    if (it.receivedAt!.getTime() < eff.getTime()) { excluded.beforeProc++; continue; }
    const recv = [...it.events].reverse().find((e) => e.action === "receive");
    const ids = [it.createdById, ...it.events.map((e) => e.userId)].filter((x): x is string => !!x);
    ops.push({ key: `K:${it.id}`, caseCode: it.caseCode, lineId: it.lineId, inKindId: it.id, month, serviceName: name, serviceGroup: it.line ? serviceGroup(name, it.line.service.kind) : "عيني",
      staffId: recv?.userId ?? it.createdById ?? null, staffIds: [...new Set(ids)], executedAt: it.receivedAt! });
  }
  return { ops, excluded };
}

/** عشوائي ثابت بالبذرة (عشان نفس العينة تتشرح بعدين) */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
function shuffle<T>(arr: T[], rand: () => number) { const a = [...arr]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

export type Pick = Op & { reason: string; reasonNote: string };
export type SampleParams = { size: number; minPerStaff: number; highRiskPct: number; priorPct: number; seed: number };

/**
 * اختيار العينة بالترتيب: (أ) شكاوى ← (ب) عالية المخاطر ~30% ← (ج) ملاحظات سابقة ~20% ← (د) حد أدنى لكل موظف ← (هـ) الباقي عشوائي بالتساوي على الخدمات.
 * عملية واحدة لكل حالة في كل مصدر قبل ما نكرر الحالة.
 */
export async function selectSample(month: string, ops: Op[], p: SampleParams): Promise<Pick[]> {
  const rand = rng(p.seed);
  const pool = shuffle(ops, rand);
  const codes = [...new Set(ops.map((o) => o.caseCode))];
  const r = monthRange(month);
  const [complaints, critical, mismatch, dupRefunds, prior] = await Promise.all([
    prisma.operation.findMany({ where: { caseCode: { in: codes }, type: { contains: "شكو" }, date: { lt: r.lt } }, select: { caseCode: true, date: true } }),
    prisma.qaFinding.findMany({ where: { caseCode: { in: codes }, severity: "critical", status: { in: OPEN_FINDING }, voided: false }, select: { caseCode: true, no: true } }),
    prisma.decisionLine.findMany({ where: { caseCode: { in: codes }, mismatchNote: { not: "" } }, select: { id: true } }),
    prisma.refund.findMany({ where: { caseCode: { in: codes }, reason: { contains: "مكرر" } }, select: { caseCode: true } }),
    prisma.qaFinding.findMany({ where: { caseCode: { in: codes }, voided: false }, select: { caseCode: true } }),
  ]);
  const compSet = new Set(complaints.map((c) => c.caseCode!));
  const critSet = new Set(critical.map((c) => c.caseCode));
  const misSet = new Set(mismatch.map((m) => m.id));
  const dupSet = new Set(dupRefunds.map((d) => d.caseCode));
  const priorSet = new Set(prior.map((x) => x.caseCode));

  const picked = new Map<string, Pick>();
  const usedCases = new Set<string>();
  const take = (o: Op, reason: string, note: string) => { if (picked.size >= p.size || picked.has(o.key)) return false; picked.set(o.key, { ...o, reason, reasonNote: note }); usedCases.add(o.caseCode); return true; };
  const fill = (cands: { o: Op; note: string }[], limit: number, reason: string) => {
    let n = 0;
    for (const pass of [0, 1]) for (const c of cands) {
      if (n >= limit) return;
      if (pass === 0 && usedCases.has(c.o.caseCode)) continue;
      if (take(c.o, reason, c.note)) n++;
    }
  };
  fill(pool.filter((o) => compSet.has(o.caseCode)).map((o) => ({ o, note: "حالة عليها شكوى" })), p.size, "complaint");
  fill(pool.filter((o) => critSet.has(o.caseCode) || (o.lineId && misSet.has(o.lineId)) || dupSet.has(o.caseCode)).map((o) => ({
    o, note: critSet.has(o.caseCode) ? "ملاحظة حرجة مفتوحة" : o.lineId && misSet.has(o.lineId) ? "تنفيذ غير مطابق للقرار (ملاحظة مطابقة)" : "تحويل مكرر",
  })), Math.round((p.size * p.highRiskPct) / 100), "high_risk");
  fill(pool.filter((o) => priorSet.has(o.caseCode)).map((o) => ({ o, note: "عليها ملاحظات من مراجعات سابقة" })), Math.round((p.size * p.priorPct) / 100), "prior");
  // حد أدنى لكل موظف
  const staff = [...new Set(pool.map((o) => o.staffId).filter((x): x is string => !!x))];
  for (const s of staff) {
    const have = [...picked.values()].filter((x) => x.staffId === s).length;
    if (have < p.minPerStaff) fill(pool.filter((o) => o.staffId === s).map((o) => ({ o, note: "الحد الأدنى للموظف" })), p.minPerStaff - have, "min_staff");
  }
  // الباقي عشوائي بالتساوي على الخدمات (دور على الخدمات واحدة واحدة)
  const bySvc = new Map<string, Op[]>();
  for (const o of pool) if (!picked.has(o.key)) bySvc.set(o.serviceName, [...(bySvc.get(o.serviceName) ?? []), o]);
  const svcs = shuffle([...bySvc.keys()], rand);
  while (picked.size < p.size && svcs.some((s) => bySvc.get(s)!.length)) {
    for (const s of svcs) {
      const list = bySvc.get(s)!;
      const i = list.findIndex((o) => !usedCases.has(o.caseCode));
      const o = list.splice(i >= 0 ? i : 0, 1)[0];
      if (o) take(o, "random", `عشوائي — ${s}`);
      if (picked.size >= p.size) break;
    }
  }
  return [...picked.values()];
}

/** التغطية: العمليات الكلية واللي اتراجعت لكل موظف ولكل خدمة */
export function coverageOf(ops: Op[], picks: Pick[]) {
  const agg = (key: (o: Op) => string) => {
    const m = new Map<string, { total: number; reviewed: number }>();
    for (const o of ops) { const k = key(o); const v = m.get(k) ?? { total: 0, reviewed: 0 }; v.total++; m.set(k, v); }
    for (const o of picks) { const k = key(o); const v = m.get(k) ?? { total: 0, reviewed: 0 }; v.reviewed++; m.set(k, v); }
    return Object.fromEntries(m);
  };
  return { total: ops.length, reviewed: picks.length, byStaff: agg((o) => o.staffId ?? ""), byService: agg((o) => o.serviceName) };
}
