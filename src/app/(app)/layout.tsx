import { headers } from "next/headers";
import { Shell } from "@/components/Shell";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/lib/settings";
import { addMonths, currentMonth } from "@/lib/months";
import { syncConfirmTasks } from "@/lib/confirm-tasks";
import { syncInKind } from "@/lib/inkind";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requirePageUser({ allowMustChange: true });
  const current = (await headers()).get("x-app-path") ?? "/";
  // في الخلفية (كل دقيقتين على الأكتر): مهام استكمال البيانات تطابق القائمة — عشان العدادات تبقى صح
  void syncConfirmTasks().catch((e) => console.error("[confirm-tasks]", e));
  void syncInKind().catch((e) => console.error("[inkind]", e));
  const st = await getSettings();
  const now = new Date();
  const cm = currentMonth();
  const [my, late, soon, data, inkindDon, inkindPur, committee, qa] = await Promise.all([
    prisma.task.count({ where: { assigneeId: user.id, status: { in: ["new", "in_progress"] } } }),
    prisma.task.count({ where: { status: { in: ["new", "in_progress"] }, dueAt: { lt: now } } }),
    prisma.decisionLine.groupBy({ by: ["decisionId"], where: { decision: { status: "active", renewalStatus: "none" } }, _max: { endMonth: true } }),
    prisma.task.count({ where: { kind: "confirm", status: { in: ["new", "in_progress", "stuck"] } } }), // استكمال البيانات المفتوح
    prisma.inKindItem.count({ where: { status: "open", source: "donation", donStage: "pending" } }), // بانتظار التخصيص
    prisma.inKindItem.count({ where: { status: "open", source: "purchase", purStage: "pending" } }), // بانتظار طلب الشراء
    prisma.committeeDecision.count({ where: { status: { in: ["pending", "source_changed"] } } }), // قرارات لجنة مستنية تأكيد أو اتعدّلت في المصدر
    prisma.qaFinding.count({ where: { staffId: user.id, voided: false, status: { not: "closed" } } }), // ملاحظات جودة مفتوحة عليا
  ]);
  const renew = soon.filter((g) => g._max.endMonth && g._max.endMonth >= cm && g._max.endMonth <= addMonths(cm, st.renewLead)).length;
  return (
    <Shell user={user} current={current} counts={{ my, late, renew, data, inkindDon, inkindPur, committee, qa }}>
      {children}
    </Shell>
  );
}
