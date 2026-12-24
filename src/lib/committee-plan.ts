import "server-only";
import type { CommitteeDecision, Service } from "@prisma/client";
import { prisma } from "./prisma";
import { addMonths, fmtMonth } from "./months";
import { dueMonth, effLines, type CLine } from "./committee";
import { recvDefaults } from "./case-changes";
import type { Recv } from "./recv";
import { renewCandidates } from "./renew";

/** خطة تنفيذ قرار لجنة (نفس الحساب في شاشة التأكيد وفي التأكيد نفسه) */
export type PlanLine = CLine & {
  i: number; svc: Service | null; start: string | null; end: string | null; months: number; amountN: number; note: string;
  /** البداية والنهاية لو الخدمة «إضافية» (القديم بنفس الخدمة يفضل زي ما هو) */
  start0: string | null; end0: string | null;
  overlap: string; recv: Recv | null;
  /** قرارات سارية بنفس الخدمة: بتتقفل على آخر شهر اتبعت للحالة (closeAt = null ← مااتبعتش منها حاجة فبتتلغي) */
  replaces: { lineId: string; decisionId: string; decisionNo: string; startMonth: string; endMonth: string; closeAt: string | null }[];
  /** قرار قديم بنفس الخدمة خلص أو اتبعت للتجديد (من غير تداخل) ← القرار ده تجديد ليه */
  renews: RenewHit | null;
};
export type RenewHit = { decisionId: string; decisionNo: string; startMonth: string; endMonth: string; status: string; renewalStatus: string };

export async function planOf(cd: CommitteeDecision) {
  const due = dueMonth(cd.decisionDate);
  const lines = effLines(cd);
  const services = await prisma.service.findMany({ where: { name: { in: lines.map((l) => l.service) } } });
  const running = await prisma.decisionLine.findMany({
    where: { caseCode: cd.caseCode, status: "active", stoppedAt: null, decision: { status: "active" }, serviceId: { in: services.map((s) => s.id) } },
    include: { decision: { select: { no: true, id: true } } },
  });
  // آخر شهر اتبعت فعلاً من كل سطر ساري (المرسل أو المسجل إنه اتصرف في النظام القديم)
  const sentMax = new Map((await prisma.entitlement.groupBy({
    by: ["lineId"], where: { lineId: { in: running.map((x) => x.id) }, OR: [{ sentAt: { not: null } }, { legacySent: true }] }, _max: { month: true },
  })).map((g) => [g.lineId, g._max.month ?? null]));
  const caseExists = !!(await prisma.case.findUnique({ where: { code: cd.caseCode }, select: { code: true } }));
  const out: PlanLine[] = [];
  for (const [i, l] of lines.entries()) {
    const svc = services.find((s) => s.name === l.service) ?? null;
    const months = Math.max(0, Math.round(l.months ?? 1));
    let start = due, end = due ? addMonths(due, Math.max(1, months) - 1) : null;
    const start0 = start, end0 = end;
    // العيني: الكمية والملاحظة بيبقوا تفاصيل الصنف
    const note = [l.qty != null && l.qty !== 1 ? `الكمية: ${l.qty}` : "", l.note].filter(Boolean).join(" · ");
    // قرار جديد بنفس الخدمة لقرار ساري ← القديم يتقفل على آخر شهر اتبعت، والجديد يبدأ بعده (مفيش شهر يتصرف مرتين).
    // خدمة مختلفة ← القرار القديم مايتلمسش.
    let overlap = "";
    const replaces: PlanLine["replaces"] = [];
    if (svc && l.action === "grant" && start && end) {
      const s0 = start, e0 = end;
      for (const x of running.filter((x) => x.serviceId === svc.id && x.beneficiary === "" && !(e0 < x.startMonth || s0 > x.endMonth))) {
        const last = sentMax.get(x.id) ?? null;
        const closeAt = last && last >= x.startMonth ? (last < x.endMonth ? last : x.endMonth) : null;
        replaces.push({ lineId: x.id, decisionId: x.decision.id, decisionNo: x.decision.no, startMonth: x.startMonth, endMonth: x.endMonth, closeAt });
        if (closeAt && closeAt >= start) { start = addMonths(closeAt, 1); end = addMonths(start, Math.max(1, months) - 1); }
      }
      overlap = replaces.map((x) => `بيقفل قرار ${x.decisionNo} (${fmtMonth(x.startMonth)} ← ${fmtMonth(x.endMonth)}) ${x.closeAt ? `على آخر شهر اتبعت: ${fmtMonth(x.closeAt)}` : "— مااتبعتش منه حاجة فبيتلغي"}`).join(" · ");
      if (start !== s0) overlap += ` · الجديد بيبدأ ${fmtMonth(start)} بدل ${fmtMonth(s0)} (عشان ${fmtMonth(s0)} اتبعت في القديم)`;
    }
    const recv = svc && l.action === "grant" && caseExists ? await recvDefaults(prisma, cd.caseCode, svc.id) : null;
    let renews: RenewHit | null = null;
    if (svc && l.action === "grant" && start0 && caseExists) {
      const hit = (await renewCandidates(prisma, cd.caseCode, [svc.id], start0)).find((x) => !replaces.some((r) => r.lineId === x.id));
      if (hit) renews = { decisionId: hit.decision.id, decisionNo: hit.decision.no, startMonth: hit.startMonth, endMonth: hit.endMonth, status: hit.decision.status, renewalStatus: hit.decision.renewalStatus };
    }
    out.push({ ...l, i, svc, start, end, start0, end0, months, amountN: l.amount ?? 0, note, overlap, recv, replaces, renews });
  }
  const problems = [
    ...(!due ? ["القرار مالوش تاريخ — اطلب تصحيح للجنة"] : []),
    ...(!lines.length ? ["القرار جه من اللجنة من غير خدمات اجتماعية — اختاري الخدمات من نص القرار (تحت) أو اطلبي تصحيح للجنة"] : []),
    ...out.filter((l) => !l.svc).map((l) => `الخدمة «${l.service}» مش موجودة في السيستم بنفس الاسم — المدير يضيفها، أو اطلب تصحيح للجنة`),
    ...out.filter((l) => l.action === "grant" && l.amount == null && l.qty == null).map((l) => `«${l.service}» من غير قيمة ولا كمية`),
  ];
  return { due, lines: out, problems, caseExists };
}
