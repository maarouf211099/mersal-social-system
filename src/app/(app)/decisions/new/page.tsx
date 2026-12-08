import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/perms";
import { one, type SP } from "@/lib/page";
import { PageHead } from "@/components/ui";
import { DecisionForm } from "@/components/DecisionForm";

export default async function NewDecisionPage({ searchParams }: { searchParams: SP }) {
  const u = await requirePageUser({ perm: "decision" });
  const sp = await searchParams;
  const renewId = one(sp.renew);
  const [services, cases, lines, bens] = await Promise.all([
    prisma.service.findMany({ where: { isActive: true }, orderBy: { sort: "asc" } }),
    prisma.case.findMany({ select: { code: true, name: true }, orderBy: { code: "asc" } }),
    prisma.decisionLine.findMany({ where: { decision: { status: "active" } }, select: { caseCode: true, serviceId: true, startMonth: true, endMonth: true, beneficiary: true, decision: { select: { no: true } } } }),
    prisma.decisionLine.findMany({ where: { beneficiary: { not: "" } }, select: { caseCode: true, beneficiary: true }, distinct: ["caseCode", "beneficiary"] }),
  ]);
  const running = new Map<string, { serviceId: string; start: string; end: string; no: string; beneficiary: string }[]>();
  const benMap = new Map<string, string[]>();
  bens.forEach((b) => benMap.set(b.caseCode, [...(benMap.get(b.caseCode) ?? []), b.beneficiary]));
  lines.forEach((l) => running.set(l.caseCode, [...(running.get(l.caseCode) ?? []), { serviceId: l.serviceId, start: l.startMonth, end: l.endMonth, no: l.decision.no, beneficiary: l.beneficiary }]));
  let init: Parameters<typeof DecisionForm>[0]["init"] = { code: one(sp.code) };
  let dropped: string[] = [];
  if (renewId) {
    const d = await prisma.decision.findUnique({ where: { id: renewId }, include: { lines: true } });
    // الخدمات اللي اتشالت من الاختيارات (الإعدادات ← الخدمات) مش بتتنقل للتجديد
    const ok = new Set(services.map((x) => x.id));
    if (d) {
      dropped = await prisma.service.findMany({ where: { id: { in: d.lines.filter((l) => !ok.has(l.serviceId)).map((l) => l.serviceId) } }, select: { name: true } }).then((r) => r.map((x) => x.name));
      init = { code: d.caseCode, renewOf: d.id, donor: d.donor, text: d.text, startAfter: d.lines.reduce((m, l) => (l.endMonth > m ? l.endMonth : m), ""), lines: d.lines.filter((l) => ok.has(l.serviceId)).map((l) => ({ svc: l.serviceId, amount: String(l.amount), months: l.months, beneficiary: l.beneficiary })) };
    }
  }
  return (
    <>
      <PageHead title={renewId ? "تجديد قرار" : "تسجيل كود وقرار"} sub="اكتب الكود: لو مسجل قبل كده بياناته بتظهر تلقائياً، ولو جديد بيتسجل بالاسم. بيانات الاستلام بتكمل في «استكمال البيانات»، والقرار بيطلع للصرف من الشهر المحدد." />
      {dropped.length > 0 && <div className="alert warn"><span>خدمات في القرار القديم مش متاحة للقرارات الجديدة ومش هتتنقل للتجديد: {dropped.join("، ")}. لو محتاجها اختار خدمة بديلة.</span></div>}
      <div className="card">
        <DecisionForm services={services.map((s) => ({ id: s.id, name: s.name, kind: s.kind, cycle: s.cycle }))}
          cases={cases.map((c) => ({ ...c, running: running.get(c.code) ?? [], beneficiaries: benMap.get(c.code) ?? [] }))} init={init} canOverride={can(u, "decision.override")} />
      </div>
    </>
  );
}
