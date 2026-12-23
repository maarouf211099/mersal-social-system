import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { addMonths } from "./months";
import { recvMissing } from "./recv";
import { effStopped, stageOf, transferredAmount, type Kind, type Stage } from "./stage";
import type { PrevEnt } from "./entitlements";

/**
 * تحميل سريع للقوائم الكبيرة (آلاف الاستحقاقات): المرحلة والفلاتر والعدّ بس، من غير كل العلاقات.
 * Prisma بيلاقي الـ ids (سريع)، وبعدين استعلام SQL واحد بيجيب الحقول اللازمة — أسرع ~20 مرة من include الكامل.
 * التفاصيل الكاملة (نص القرار، التحويل…) بتتحمّل بـ loadEnts للصفحة المعروضة بس.
 */
export type LightEnt = {
  id: string; month: string; lineId: string; caseCode: string; decisionId: string;
  amountN: number; sentAt: Date | null; legacySent: boolean; stoppedAt: Date | null; stoppedReason: string; deferredAt: Date | null;
  followResult: string; settled: boolean; transferred: boolean;
  /** للتقارير */
  transferredN: number; notPaidReason: string; stuckReason: string; lastAt: Date; sentById: string | null; confirmedById: string | null;
  trUserId: string | null; attemptUsers: string[]; decisionStatus: string;
  kind: Kind; serviceName: string; serviceId: string; stage: Stage; missing: string[];
  case: { name: string; phone: string; recvName: string; recvIdNo: string; recvMethod: string; recvPhone: string; residencyStatus: string; residencyExpiry: string };
  prev: PrevEnt | null;
  /** فيه تعديل للشهر ده بس */
  hasOv: boolean;
};

type Row = {
  id: string; month: string; lineId: string; caseCode: string; decisionId: string; amount: number; needsConfirm: boolean; confirmedAt: Date | null;
  holdApprovedAt: Date | null; sentAt: Date | null; legacySent: boolean; followResult: string; stuckReason: string; stoppedAt: Date | null; stoppedReason: string;
  settledHow: string | null; deferredAt: Date | null; notPaidReason: string; sentById: string | null; confirmedById: string | null; createdAt: Date;
  trUserId: string | null; trCreatedAt: Date | null; lastAttemptAt: Date | null; attemptUsers: string[]; decisionStatus: string; lineStatus: string; lineStoppedAt: Date | null;
  recvMethod: string; recvName: string; recvPhone: string; recvIdNo: string; residencyStatus: string; residencyExpiry: string; confirmCall: boolean; hasOv: boolean;
  kind: string; needsFollow: boolean; serviceName: string; serviceId: string; caseName: string; casePhone: string;
  trAmount: number | null; trDate: Date | null; refundTotal: number; unanswered: number;
};

const SELECT = Prisma.sql`
  SELECT e.id, e.month, e."lineId", e."caseCode", e."decisionId", e.amount::float8 AS amount, e."needsConfirm", e."confirmedAt", e."holdApprovedAt",
    e."sentAt", e."legacySent", e."followResult"::text AS "followResult", e."stuckReason", e."stoppedAt", e."stoppedReason", e."settledHow"::text AS "settledHow", e."deferredAt",
    e."notPaidReason", e."sentById", e."confirmedById", e."createdAt", t."userId" AS "trUserId", t."createdAt" AS "trCreatedAt", d.status::text AS "decisionStatus", l.status::text AS "lineStatus", COALESCE(l."stoppedAt", d."stoppedAt") AS "lineStoppedAt",
    (SELECT MAX(a."createdAt") FROM "ContactAttempt" a WHERE a."entitlementId" = e.id AND a.kind = 'follow' AND a.voided = false) AS "lastAttemptAt",
    ARRAY(SELECT DISTINCT a."userId" FROM "ContactAttempt" a WHERE a."entitlementId" = e.id AND a.kind = 'follow' AND a.voided = false AND a."userId" IS NOT NULL) AS "attemptUsers",
    COALESCE(e.override->>'recvMethod', l."recvMethod") AS "recvMethod", COALESCE(e.override->>'recvName', l."recvName") AS "recvName",
    COALESCE(e.override->>'recvPhone', l."recvPhone") AS "recvPhone", COALESCE(e.override->>'recvIdNo', l."recvIdNo") AS "recvIdNo",
    COALESCE(e.override->>'residencyStatus', l."residencyStatus") AS "residencyStatus", COALESCE(e.override->>'residencyExpiry', l."residencyExpiry") AS "residencyExpiry",
    l."confirmCall", (e.override IS NOT NULL) AS "hasOv",
    s.kind::text AS kind, s."needsFollow", s.name AS "serviceName", s.id AS "serviceId", c.name AS "caseName", COALESCE(e.override->>'phone', c.phone) AS "casePhone",
    t.amount::float8 AS "trAmount", t.date AS "trDate",
    COALESCE((SELECT SUM(r.amount)::float8 FROM "Refund" r WHERE r."entitlementId" = e.id), 0) AS "refundTotal",
    (SELECT COUNT(*)::int FROM "ContactAttempt" a WHERE a."entitlementId" = e.id AND a.kind = 'follow' AND a.voided = false AND a.answered = false) AS unanswered
  FROM "Entitlement" e
  JOIN "DecisionLine" l ON l.id = e."lineId"
  JOIN "Decision" d ON d.id = l."decisionId"
  JOIN "Service" s ON s.id = l."serviceId"
  JOIN "Case" c ON c.code = e."caseCode"
  LEFT JOIN "Transfer" t ON t."entitlementId" = e.id`;

function calc(r: Row, followDays: number) {
  const kind = r.kind as Kind;
  const recv = { phone: r.casePhone, recvPhone: r.recvPhone, recvName: r.recvName, recvIdNo: r.recvIdNo, residencyStatus: r.residencyStatus, residencyExpiry: r.residencyExpiry, confirmCall: r.confirmCall };
  const missing = recvMissing(recv, kind);
  const transfer = r.trAmount != null && r.trDate ? { amount: r.trAmount, date: r.trDate } : null;
  const stopped = effStopped({ stoppedAt: r.stoppedAt, sentAt: r.sentAt, legacySent: r.legacySent, lineStatus: r.lineStatus, decisionStatus: r.decisionStatus, lineStoppedAt: r.lineStoppedAt });
  const stage = stageOf({
    kind, needsFollow: r.needsFollow, amount: r.amount, needsConfirm: r.needsConfirm, confirmedAt: r.confirmedAt, holdApprovedAt: r.holdApprovedAt,
    sentAt: r.sentAt, legacySent: r.legacySent, followResult: r.followResult as never, stuckReason: r.stuckReason,
    stoppedAt: stopped,
    transfer, refundTotal: r.refundTotal, unanswered: r.unanswered, prevResolved: null, followDays, missing: missing.length > 0,
  });
  return { kind, missing, stage, transfer, stoppedAt: stopped };
}

const chunks = <T,>(a: T[], n = 5000) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

/** الاستحقاقات بالمرحلة (خفيف) — بنفس شروط Prisma وبنفس الترتيب (بالكود) */
export async function loadLight(where: Prisma.EntitlementWhereInput, followDays: number, opts: { prev?: boolean } = {}): Promise<LightEnt[]> {
  const ids = (await prisma.entitlement.findMany({ where, select: { id: true }, orderBy: [{ caseCode: "asc" }, { month: "asc" }] })).map((x) => x.id);
  if (!ids.length) return [];
  const rows: Row[] = [];
  for (const part of chunks(ids)) rows.push(...(await prisma.$queryRaw<Row[]>`${SELECT} WHERE e.id = ANY(${part}::text[])`));
  const order = new Map(ids.map((id, i) => [id, i]));
  rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!);

  // الشهر اللي فات لنفس الخدمة
  const pairs = rows.map((r) => ({ lineId: r.lineId, month: addMonths(r.month, -1) }));
  const prevRows: Row[] = [];
  for (const part of opts.prev === false ? [] : chunks(pairs)) {
    prevRows.push(...(await prisma.$queryRaw<Row[]>`${SELECT}
      JOIN unnest(${part.map((p) => p.lineId)}::text[], ${part.map((p) => p.month)}::text[]) AS k(line_id, m) ON k.line_id = e."lineId" AND k.m = e.month`));
  }
  const prevMap = new Map<string, PrevEnt>();
  for (const p of prevRows) {
    const c = calc(p, followDays);
    prevMap.set(`${p.lineId}|${p.month}`, { id: p.id, month: p.month, stage: c.stage, kind: c.kind, stoppedReason: p.stoppedReason, settled: !!p.settledHow });
  }
  return rows.map((r) => {
    const c = calc(r, followDays);
    return {
      id: r.id, month: r.month, lineId: r.lineId, caseCode: r.caseCode, decisionId: r.decisionId, amountN: r.amount,
      sentAt: r.sentAt, legacySent: r.legacySent, stoppedAt: c.stoppedAt, stoppedReason: r.stoppedReason || (c.stoppedAt ? "القرار / الخدمة اتوقفت" : ""), deferredAt: r.deferredAt,
      followResult: r.followResult, settled: !!r.settledHow, transferred: !!c.transfer,
      transferredN: transferredAmount({ transfer: c.transfer, legacySent: r.legacySent, kind: c.kind, amount: r.amount }),
      notPaidReason: r.notPaidReason, stuckReason: r.stuckReason, lastAt: r.lastAttemptAt ?? r.trCreatedAt ?? r.sentAt ?? r.createdAt,
      sentById: r.sentById, confirmedById: r.confirmedById, trUserId: r.trUserId, attemptUsers: r.attemptUsers ?? [], decisionStatus: r.decisionStatus,
      kind: c.kind, serviceName: r.serviceName, serviceId: r.serviceId, stage: c.stage, missing: c.missing,
      case: { name: r.caseName, phone: r.casePhone, recvName: r.recvName, recvIdNo: r.recvIdNo, recvMethod: r.recvMethod, recvPhone: r.recvPhone, residencyStatus: r.residencyStatus, residencyExpiry: r.residencyExpiry },
      prev: prevMap.get(`${r.lineId}|${addMonths(r.month, -1)}`) ?? null,
      hasOv: !!r.hasOv,
    };
  });
}

