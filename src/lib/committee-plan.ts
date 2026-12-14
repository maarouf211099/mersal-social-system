import "server-only";
import type { CommitteeDecision, Service } from "@prisma/client";
import { prisma } from "./prisma";
import { addMonths, fmtMonth } from "./months";
import { cleanLines, dueMonth, type CLine } from "./committee";
import { recvDefaults } from "./case-changes";
import type { Recv } from "./recv";

/** خطة تنفيذ قرار لجنة (نفس الحساب في شاشة التأكيد وفي التأكيد نفسه) */
export type PlanLine = CLine & {
  i: number; svc: Service | null; start: string | null; end: string | null; months: number; amountN: number; note: string;
  overlap: string; recv: Recv | null;
};
export async function planOf(cd: CommitteeDecision) {
  const due = dueMonth(cd.decisionDate);
  const lines = cleanLines(cd.lines);
  const services = await prisma.service.findMany({ where: { name: { in: lines.map((l) => l.service) } } });
  const running = await prisma.decisionLine.findMany({
    where: { caseCode: cd.caseCode, status: "active", stoppedAt: null, decision: { status: "active" }, serviceId: { in: services.map((s) => s.id) } },
    include: { decision: { select: { no: true } } },
  });
  const caseExists = !!(await prisma.case.findUnique({ where: { code: cd.caseCode }, select: { code: true } }));
  const out: PlanLine[] = [];
  for (const [i, l] of lines.entries()) {
    const svc = services.find((s) => s.name === l.service) ?? null;
    const months = Math.max(0, Math.round(l.months ?? 1));
    const start = due, end = due ? addMonths(due, Math.max(1, months) - 1) : null;
    // العيني: الكمية والملاحظة بيبقوا تفاصيل الصنف
    const note = [l.qty != null && l.qty !== 1 ? `الكمية: ${l.qty}` : "", l.note].filter(Boolean).join(" · ");
    let overlap = "";
    if (svc && l.action === "grant" && start && end) {
      const hit = running.find((x) => x.serviceId === svc.id && x.beneficiary === "" && !(end < x.startMonth || start > x.endMonth));
      if (hit) overlap = `سارية للحالة في قرار ${hit.decision.no} (${fmtMonth(hit.startMonth)} ← ${fmtMonth(hit.endMonth)})`;
    }
    const recv = svc && l.action === "grant" && caseExists ? await recvDefaults(prisma, cd.caseCode, svc.id) : null;
    out.push({ ...l, i, svc, start, end, months, amountN: l.amount ?? 0, note, overlap, recv });
  }
  const problems = [
    ...(!due ? ["القرار مالوش تاريخ — اطلب تصحيح للجنة"] : []),
    ...out.filter((l) => !l.svc).map((l) => `الخدمة «${l.service}» مش موجودة في السيستم بنفس الاسم — المدير يضيفها، أو اطلب تصحيح للجنة`),
    ...out.filter((l) => l.action === "grant" && l.amount == null && l.qty == null).map((l) => `«${l.service}» من غير قيمة ولا كمية`),
  ];
  return { due, lines: out, problems, caseExists };
}
