import "server-only";
import { prisma } from "../prisma";
import { addMonths, monthRange, todayISO } from "../months";
import { addTo, compliance, emptyTally, OPEN_FINDING, type Tally } from "./const";

/** مؤشرات شهر (شهر التنفيذ) — من الأحكام المعتمدة بس */
export async function monthStats(m: string) {
  const results = await prisma.qaResult.findMany({
    where: { sampleCase: { month: m, approvedAt: { not: null } } },
    select: { verdict: true, itemCode: true, sampleCase: { select: { staffId: true, serviceGroup: true, serviceName: true, caseCode: true } } },
  });
  const all = emptyTally();
  const by = (k: (r: (typeof results)[number]) => string) => {
    const mp = new Map<string, Tally>();
    for (const r of results) { const key = k(r); addTo(mp.get(key) ?? mp.set(key, emptyTally()).get(key)!, r.verdict); }
    return [...mp.entries()].map(([key, t]) => ({ key, ...t, rate: compliance(t) })).sort((a, b) => (a.rate ?? 2) - (b.rate ?? 2) || b.fail - a.fail);
  };
  for (const r of results) addTo(all, r.verdict);
  const r = monthRange(m);
  const today = new Date(`${todayISO()}T00:00:00Z`);
  const [created, closed, recurring, overdue, causes] = await Promise.all([
    prisma.qaFinding.count({ where: { createdAt: { gte: r.gte, lt: r.lt }, voided: false } }),
    prisma.qaFinding.count({ where: { closedAt: { gte: r.gte, lt: r.lt }, voided: false } }),
    prisma.qaFinding.count({ where: { createdAt: { gte: r.gte, lt: r.lt }, repeatOfId: { not: null }, voided: false } }),
    prisma.qaFinding.count({ where: { status: { in: OPEN_FINDING }, voided: false, targetDate: { lt: m < todayISO().slice(0, 7) ? new Date(r.lt) : today } } }),
    prisma.qaFinding.groupBy({ by: ["rootCause"], where: { rootCause: { not: "" }, voided: false, createdAt: { lt: r.lt } }, _count: true, orderBy: { _count: { rootCause: "desc" } }, take: 10 }),
  ]);
  const cases = new Set(results.map((x) => x.sampleCase.caseCode)).size;
  return {
    month: m, tally: all, rate: compliance(all), cases,
    byStaff: by((x) => x.sampleCase.staffId ?? ""), byService: by((x) => x.sampleCase.serviceGroup), byItem: by((x) => x.itemCode),
    findings: { created, closed, recurring, overdue }, causes: causes.map((c) => ({ cause: c.rootCause, n: c._count })),
  };
}
export type MonthStats = Awaited<ReturnType<typeof monthStats>>;

export async function compare(m: string) {
  const [cur, prev] = await Promise.all([monthStats(m), monthStats(addMonths(m, -1))]);
  return { cur, prev };
}

/** محتاجين تدريب/دعم: الالتزام أقل من 80% أو 3 «غير مطابق» أو أكتر */
export const needsSupport = (rows: MonthStats["byStaff"]) => rows.filter((r) => (r.rate != null && r.rate < 0.8) || r.fail >= 3);
