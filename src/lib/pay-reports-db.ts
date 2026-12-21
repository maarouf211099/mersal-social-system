import "server-only";
import { prisma } from "./prisma";
import { payIndex } from "./pay-reports";

/** صفوف تقارير الصرف للشهور دي ← فهرس للربط مع الاستحقاقات */
export async function loadPayIndex(months: string[]) {
  const ms = [...new Set(months)];
  const rows = ms.length ? await prisma.payReportRow.findMany({
    where: { month: { in: ms } },
    select: { id: true, reportId: true, month: true, kind: true, idNo: true, caseCode: true, name: true, status: true, result: true, payDate: true, branch: true },
    orderBy: [{ report: { createdAt: "asc" } }, { rowNo: "asc" }],
  }) : [];
  return { ...payIndex(rows), rows };
}
