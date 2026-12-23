import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { addMonths } from "./months";
import { ovOf, pickRecv, recvMissing, type OvFields } from "./recv";
import { effStopped, isResolved, netReceived, stageOf, transferredAmount, type Kind, type Stage } from "./stage";

export const ENT_INCLUDE = {
  line: { include: { service: true, decision: { select: { id: true, no: true, status: true, text: true, issueDate: true } } } },
  case: { select: { code: true, name: true, phone: true, governorate: true, nationality: true, recvMethod: true, recvPhone: true, recvName: true, recvIdNo: true, residencyStatus: true, residencyExpiry: true, dataConfirmed: true } },
  transfer: true,
  refunds: { select: { amount: true, settlement: true } },
  attempts: { where: { kind: "follow", voided: false }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.EntitlementInclude;

/** الشهر اللي فات لنفس الخدمة: بيانات أخف (للمرحلة بس) */
const PREV_INCLUDE = {
  line: { select: { recvMethod: true, recvName: true, recvPhone: true, recvIdNo: true, recvBranch: true, idExpiry: true, residencyStatus: true, residencyExpiry: true, confirmCall: true, service: { select: { kind: true, needsFollow: true, name: true } } } },
  case: { select: { phone: true } },
  transfer: true,
  refunds: { select: { amount: true, settlement: true } },
  attempts: { where: { kind: "follow", voided: false }, orderBy: { createdAt: "asc" } },
} satisfies Prisma.EntitlementInclude;

type Raw = Prisma.EntitlementGetPayload<{ include: typeof ENT_INCLUDE }>;
type PrevRaw = Prisma.EntitlementGetPayload<{ include: typeof PREV_INCLUDE }>;
/** ملخص الشهر اللي فات لنفس الخدمة */
export type PrevEnt = { id: string; month: string; stage: Stage; kind: Kind; stoppedReason: string; settled: boolean };
export type Ent = Raw & {
  stage: Stage; kind: Kind; serviceName: string; amountN: number; transferred: number; refundTotal: number; received: number;
  unanswered: number; followDone: boolean; settled: boolean; missing: string[];
  /** الشهر اللي فات لنفس الخدمة (null = مفيش) */
  prev: PrevEnt | null;
  /** الحقول المعدلة للشهر ده بس */
  ov: OvFields;
};

type Core = Omit<PrevRaw, "line" | "case"> & { line: { service: { kind: string; needsFollow: boolean; name: string } } & Partial<Record<string, unknown>>; case: { phone: string } & Partial<Record<string, unknown>> };

/** المرحلة وباقي الحسابات (مشتركة بين الاستحقاق والشهر اللي فات) */
function compute(raw: Core, prevResolved: boolean | null, followDays: number) {
  // تعديل الشهر ده (لو موجود) بيغطي على بيانات الخدمة والحالة
  const recvCase = { ...raw.case, ...pickRecv(raw.line as never), confirmCall: !!(raw.line as { confirmCall?: boolean }).confirmCall, ...ovOf((raw as { override?: unknown }).override) } as { confirmCall: boolean; phone: string; recvPhone: string; recvName: string; recvIdNo: string; residencyStatus: string; residencyExpiry: string };
  const kind = raw.line.service.kind as Kind;
  const amountN = Number(raw.amount);
  const refundTotal = raw.refunds.reduce((s, r) => s + Number(r.amount), 0);
  const unanswered = raw.attempts.filter((a) => !a.answered).length;
  const transfer = raw.transfer ? { amount: Number(raw.transfer.amount), date: raw.transfer.date } : null;
  const missing = recvMissing(recvCase, kind);
  const stage = stageOf({
    kind, needsFollow: raw.line.service.needsFollow, amount: amountN, needsConfirm: raw.needsConfirm, confirmedAt: raw.confirmedAt,
    holdApprovedAt: raw.holdApprovedAt, sentAt: raw.sentAt, legacySent: raw.legacySent, followResult: raw.followResult,
    stuckReason: raw.stuckReason, transfer, refundTotal, unanswered, prevResolved, followDays,
    stoppedAt: effStopped({ stoppedAt: raw.stoppedAt, sentAt: raw.sentAt, legacySent: raw.legacySent, lineStatus: (raw.line as { status?: string }).status,
      decisionStatus: (raw.line as { decision?: { status?: string } }).decision?.status, lineStoppedAt: (raw.line as { stoppedAt?: Date | null }).stoppedAt }),
    missing: missing.length > 0,
  });
  return { kind, amountN, refundTotal, unanswered, transfer, missing, stage };
}

function enrich(raw: Raw, prev: PrevEnt | null, followDays: number): Ent {
  // بيانات الاستلام بتاعة الخدمة نفسها (مش الحالة): e.case.recv* / residency* هنا = قيم الخدمة
  // + تعديل الشهر ده بس (override) لو موجود
  const ov = ovOf(raw.override);
  const e = { ...raw, case: { ...raw.case, ...pickRecv(raw.line), ...ov } };
  const c = compute(raw as unknown as Core, prev ? isResolved(prev.stage, prev.settled) : null, followDays);
  const transferred = transferredAmount({ transfer: c.transfer, legacySent: e.legacySent, kind: c.kind, amount: c.amountN });
  return {
    ...e, stage: c.stage, kind: c.kind, serviceName: e.line.service.name, amountN: c.amountN, transferred, refundTotal: c.refundTotal,
    received: netReceived(c.stage, transferred, c.amountN, c.refundTotal), unanswered: c.unanswered,
    followDone: e.followResult !== "none" || e.attempts.some((a) => a.answered) || c.unanswered >= 3,
    settled: !!e.settledHow, missing: c.missing, prev, ov,
  };
}

/** يحمّل الاستحقاقات ويحسب مرحلة كل واحد (بما فيها التعليق على الشهر السابق) — الشهر اللي فات بيتحمّل مرة واحدة وبشكل خفيف */
export async function loadEnts(where: Prisma.EntitlementWhereInput, followDays: number, orderBy: Prisma.EntitlementOrderByWithRelationInput[] = [{ caseCode: "asc" }]): Promise<Ent[]> {
  const rows = await prisma.entitlement.findMany({ where, include: ENT_INCLUDE, orderBy });
  if (!rows.length) return [];
  const byMonth = new Map<string, Set<string>>();
  for (const r of rows) { const pm = addMonths(r.month, -1); byMonth.set(pm, (byMonth.get(pm) ?? new Set()).add(r.lineId)); }
  const prevMap = new Map<string, PrevEnt>();
  const parts = [...byMonth].flatMap(([month, ids]) => { const a = [...ids]; return Array.from({ length: Math.ceil(a.length / 5000) }, (_, i) => ({ month, lineId: { in: a.slice(i * 5000, i * 5000 + 5000) } })); });
  const prev = parts.length ? await prisma.entitlement.findMany({ where: { OR: parts }, include: PREV_INCLUDE }) : [];
  for (const p of prev) {
    const c = compute(p as unknown as Core, null, followDays);
    prevMap.set(`${p.lineId}|${p.month}`, { id: p.id, month: p.month, stage: c.stage, kind: c.kind, stoppedReason: p.stoppedReason, settled: !!p.settledHow });
  }
  return rows.map((r) => enrich(r, prevMap.get(`${r.lineId}|${addMonths(r.month, -1)}`) ?? null, followDays));
}

export async function loadEnt(id: string, followDays: number) {
  const r = await loadEnts({ id }, followDays);
  return r[0] ?? null;
}
