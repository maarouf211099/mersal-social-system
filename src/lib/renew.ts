import type { prisma } from "./prisma";
import { addMonths } from "./months";

/** القرار القديم اللي القرار الجديد تجديد له: نفس الخدمة، اتبعت للتجديد أو خلص/اتوقف ومااتجددش،
 *  وآخره قبل بداية الجديد بـ6 شهور على الأكتر (أو سطر متوقف اتبعت للتجديد) — الأحدث */
export async function renewCandidates(db: Pick<typeof prisma, "decisionLine">, caseCode: string, serviceIds: string[], start: string, excludeDecisionId?: string) {
  if (!serviceIds.length) return [];
  const rows = await db.decisionLine.findMany({
    where: { caseCode, serviceId: { in: serviceIds }, beneficiary: "", decision: { renewalStatus: { in: ["none", "sent"] }, ...(excludeDecisionId ? { id: { not: excludeDecisionId } } : {}) }, startMonth: { lt: start } },
    include: { decision: { select: { id: true, no: true, status: true, renewalStatus: true } } }, orderBy: { endMonth: "desc" },
  });
  const live = (x: (typeof rows)[number]) => x.status === "active" && !x.stoppedAt && x.decision.status === "active";
  return rows.filter((x) => x.decision.renewalStatus === "sent" || (x.status !== "withdrawn" && x.endMonth >= addMonths(start, -6) && (x.endMonth < start || !live(x))));
}
