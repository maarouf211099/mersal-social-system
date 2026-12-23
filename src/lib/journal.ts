import "server-only";
import { prisma } from "./prisma";

/** سجل التغييرات بيتمسح بعد المدة دي (والعمليات الأقدم مالهاش تراجع كامل) */
export const JOURNAL_DAYS = 120;

/** سجل تغييرات الصفوف (للتراجع الكامل) بيتمسح بعد JOURNAL_DAYS يوم — العمليات الأقدم مالهاش تراجع كامل */
export async function pruneJournal() {
  const n = await prisma.$executeRaw`DELETE FROM "RowChange" WHERE "at" < now() - make_interval(days => ${JOURNAL_DAYS}::int)`;
  if (n) console.log(`[journal] اتمسح ${n} سطر أقدم من ${JOURNAL_DAYS} يوم`);
}
