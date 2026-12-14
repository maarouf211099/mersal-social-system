import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { addMonths } from "./months";
import { logAudit } from "./ops";

/**
 * استبعاد خدمة بقرار لجنة (ServiceExclusion): الخدمة بتقف من أول شهر مستحق بعد تاريخ القرار، ومابتدخلش أي دفعة بعده —
 * للخدمات اللي قرارها في يوم الاستبعاد أو قبله (قرار جديد بعده بيرجّعها عادي).
 */
type Tx = Prisma.TransactionClient;

/** الاستحقاقات اللي عليها استبعاد (مايتولدش/مايتبعتش) */
export async function excludedEntitlementIds(ids: string[], db: Tx | typeof prisma = prisma): Promise<Set<string>> {
  if (!ids.length) return new Set();
  const rows = await db.$queryRaw<{ id: string }[]>`
    SELECT e.id FROM "Entitlement" e
    JOIN "DecisionLine" l ON l.id = e."lineId" JOIN "Decision" d ON d.id = l."decisionId"
    JOIN "ServiceExclusion" x ON x."caseCode" = e."caseCode" AND x."serviceId" = l."serviceId" AND e.month >= x."fromMonth" AND d."issueDate" <= x."decisionDate"
    WHERE e.id = ANY(${ids})`;
  return new Set(rows.map((r) => r.id));
}

/** الخدمات (السطور) اللي عليها استبعاد في شهر معيّن */
export async function excludedLineIds(lineIds: string[], month: string): Promise<Set<string>> {
  if (!lineIds.length) return new Set();
  const rows = await prisma.$queryRaw<{ id: string }[]>`
    SELECT l.id FROM "DecisionLine" l JOIN "Decision" d ON d.id = l."decisionId"
    JOIN "ServiceExclusion" x ON x."caseCode" = l."caseCode" AND x."serviceId" = l."serviceId" AND ${month} >= x."fromMonth" AND d."issueDate" <= x."decisionDate"
    WHERE l.id = ANY(${lineIds})`;
  return new Set(rows.map((r) => r.id));
}

/** تطبيق الاستبعاد: السطور الشغالة من الخدمة دي بتقف من fromMonth، والاستحقاقات اللي ما اتبعتتش من الشهر ده وبعده بتتوقف ومهامها بتتلغي */
export async function applyExclusion(tx: Tx, o: { caseCode: string; serviceId: string; serviceName: string; fromMonth: string; decisionDate: Date; ref: number | null; reason: string; userId: string }) {
  await tx.serviceExclusion.upsert({
    where: { caseCode_serviceId_committeeRef: { caseCode: o.caseCode, serviceId: o.serviceId, committeeRef: o.ref ?? 0 } },
    create: { caseCode: o.caseCode, serviceId: o.serviceId, fromMonth: o.fromMonth, decisionDate: o.decisionDate, committeeRef: o.ref ?? 0, reason: o.reason, createdById: o.userId },
    update: { fromMonth: o.fromMonth, decisionDate: o.decisionDate, reason: o.reason },
  });
  const lines = await tx.decisionLine.findMany({
    where: { caseCode: o.caseCode, serviceId: o.serviceId, status: "active", stoppedAt: null, endMonth: { gte: o.fromMonth }, decision: { issueDate: { lte: o.decisionDate } } },
  });
  const why = `استبعاد ${o.serviceName} بقرار لجنة${o.ref ? ` #${o.ref}` : ""}${o.reason ? ` — ${o.reason}` : ""}`;
  for (const l of lines) {
    if (l.startMonth >= o.fromMonth) await tx.decisionLine.update({ where: { id: l.id }, data: { status: "withdrawn", stoppedAt: new Date(), stoppedById: o.userId, stopReason: why } });
    else await tx.decisionLine.update({ where: { id: l.id }, data: { endMonth: addMonths(o.fromMonth, -1), note: [l.note, `${why} (كانت لحد ${l.endMonth})`].filter(Boolean).join(" · ") } });
    await logAudit(tx, o.userId, "service_excluded", o.caseCode, { line: l.id, service: o.serviceName, fromMonth: o.fromMonth, oldEnd: l.endMonth, ref: o.ref });
  }
  const ents = await tx.entitlement.findMany({
    where: { caseCode: o.caseCode, month: { gte: o.fromMonth }, sentAt: null, legacySent: false, stoppedAt: null, line: { serviceId: o.serviceId, decision: { issueDate: { lte: o.decisionDate } } } },
    select: { id: true },
  });
  if (ents.length) {
    await tx.entitlement.updateMany({ where: { id: { in: ents.map((e) => e.id) } }, data: { stoppedAt: new Date(), stoppedReason: why } });
    await tx.task.updateMany({ where: { entitlementId: { in: ents.map((e) => e.id) }, status: { in: ["new", "in_progress", "stuck"] } }, data: { status: "cancelled", result: `أُلغيت: ${why}` } });
  }
  return { lines: lines.length, ents: ents.length };
}
