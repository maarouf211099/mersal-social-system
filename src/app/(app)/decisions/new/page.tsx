import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/perms";
import { one, type SP } from "@/lib/page";
import { PageHead } from "@/components/ui";
import { DecisionForm } from "@/components/DecisionForm";
import { inkindItemNames } from "@/lib/inkind-items";

export default async function NewDecisionPage({ searchParams }: { searchParams: SP }) {
  const u = await requirePageUser({ perm: "decision" });
  const sp = await searchParams;
  const renewId = one(sp.renew);
  // الأكواد بس (للاختيار) — بيانات الحالة وقراراتها السارية بتتجاب لما الكود يتكتب
  const [services, cases] = await Promise.all([
    prisma.service.findMany({ where: { isActive: true }, orderBy: { sort: "asc" } }),
    prisma.case.findMany({ select: { code: true, name: true }, orderBy: { code: "asc" } }),
  ]);
  let init: Parameters<typeof DecisionForm>[0]["init"] = { code: one(sp.code) };
  let dropped: string[] = [];
  if (renewId) {
    const d = await prisma.decision.findUnique({ where: { id: renewId }, include: { lines: true } });
    // الخدمات اللي اتشالت من الاختيارات (الإعدادات ← الخدمات) مش بتتنقل للتجديد
    const ok = new Set(services.map((x) => x.id));
    if (d) {
      dropped = await prisma.service.findMany({ where: { id: { in: d.lines.filter((l) => !ok.has(l.serviceId)).map((l) => l.serviceId) } }, select: { name: true } }).then((r) => r.map((x) => x.name));
      init = { code: d.caseCode, renewOf: d.id, donor: d.donor, text: d.text, startAfter: d.lines.reduce((m, l) => (l.endMonth > m ? l.endMonth : m), ""), lines: d.lines.filter((l) => ok.has(l.serviceId)).map((l) => ({ svc: l.serviceId, amount: String(l.amount), months: l.months, beneficiary: l.beneficiary, item: l.note })) };
    }
  }
  return (
    <>
      <PageHead title={renewId ? "تجديد قرار" : "تسجيل كود وقرار"} sub="اكتب الكود: لو مسجل قبل كده بياناته بتظهر تلقائياً، ولو جديد بيتسجل بالاسم. بيانات الاستلام بتكمل في «استكمال البيانات»، والقرار بيطلع للصرف من الشهر المحدد." />
      {dropped.length > 0 && <div className="alert warn"><span>خدمات في القرار القديم مش متاحة للقرارات الجديدة ومش هتتنقل للتجديد: {dropped.join("، ")}. لو محتاجها اختار خدمة بديلة.</span></div>}
      <div className="card">
        <DecisionForm services={services.map((s) => ({ id: s.id, name: s.name, kind: s.kind, cycle: s.cycle }))}
          cases={cases} init={init} canOverride={can(u, "decision.override")} inkindItems={await inkindItemNames()} />
      </div>
    </>
  );
}
