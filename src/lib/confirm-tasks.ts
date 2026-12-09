import "server-only";
import { prisma } from "./prisma";
import { dataList } from "./data-list";
import { getSettings } from "./settings";
import { addMonths, currentMonth } from "./months";
import { addDays } from "./action";
import { AUTO_OPS } from "./constants";

const OPEN = ["new", "in_progress", "stuck"] as const;
const EVERY_MS = 2 * 60_000;
let last = 0;
let running: Promise<SyncResult> | null = null;

export type SyncResult = { closed: number; dup: number; created: number };

/**
 * مهام «استكمال البيانات» لازم تطابق قائمة «استكمال البيانات» (الشهر الحالي + المؤجل + الشهر الجاي):
 * - المهمة بتتقفل لوحدها لو بيانات الحالة كملت بأي طريقة (تعديل البيانات، فورم القرار، الاستيراد، الكروت بقت هاتف بس…)
 *   أو الخدمة اتوقفت/اتصرفت — قبل كده كانت بتتقفل من مكالمة التأكيد بس، فكانت بتفضل مفتوحة ومتأخرة.
 * - مهمة واحدة بس لكل حالة (المكرر بيتقفل).
 * - الحالة اللي ناقصة ومالهاش مهمة بتتعمل لها مهمة (عشان تتوزع).
 * بتشتغل لوحدها كل دقيقتين على الأكتر (من صفحة المهام واستكمال البيانات)، أو فوراً بـ force.
 */
export function syncConfirmTasks(force = false): Promise<SyncResult> {
  if (running) return running;
  if (!force && Date.now() - last < EVERY_MS) return Promise.resolve({ closed: 0, dup: 0, created: 0 });
  running = doSync().finally(() => { last = Date.now(); running = null; });
  return running;
}

async function doSync(): Promise<SyncResult> {
  const cm = currentMonth();
  const st = await getSettings();
  const [a, b] = await Promise.all([dataList(cm), dataList(addMonths(cm, 1))]);
  const need = new Map<string, (typeof a)[number]>();
  for (const r of [...a, ...b]) if (!need.has(r.code)) need.set(r.code, r);

  const open = await prisma.task.findMany({
    where: { kind: "confirm", status: { in: [...OPEN] } },
    select: { id: true, caseCode: true, assigneeId: true, status: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  const now = new Date();
  // اللي مالهاش لازمة: الحالة مش في «استكمال البيانات»
  const stale = open.filter((t) => !t.caseCode || !need.has(t.caseCode)).map((t) => t.id);
  // المكرر لنفس الحالة: بنسيب واحدة (المسندة / اللي اتبدأت الأول، وبعدين الأقدم)
  const keep = new Map<string, (typeof open)[number]>();
  const dups: string[] = [];
  const rank = (t: (typeof open)[number]) => (t.assigneeId ? 2 : 0) + (t.status !== "new" ? 1 : 0);
  for (const t of open) {
    if (!t.caseCode || !need.has(t.caseCode)) continue;
    const k = keep.get(t.caseCode);
    if (!k) { keep.set(t.caseCode, t); continue; }
    if (rank(t) > rank(k)) { dups.push(k.id); keep.set(t.caseCode, t); } else dups.push(t.id);
  }
  if (stale.length) await prisma.task.updateMany({ where: { id: { in: stale } }, data: { status: "done", completedAt: now, result: "اتقفلت تلقائياً: بيانات الاستلام كاملة أو الخدمة مبقتش محتاجة استكمال" } });
  if (dups.length) await prisma.task.updateMany({ where: { id: { in: dups } }, data: { status: "cancelled", completedAt: now, result: "اتقفلت تلقائياً: مهمة مكررة لنفس الحالة" } });

  // الحالات الناقصة اللي مالهاش مهمة مفتوحة
  const missingTask = [...need.values()].filter((r) => !keep.has(r.code));
  let created = 0;
  if (missingTask.length) {
    const entIds = missingTask.flatMap((r) => r.ents.map((e) => e.id));
    const used = new Set((await prisma.task.findMany({ where: { kind: "confirm", entitlementId: { in: entIds } }, select: { entitlementId: true } })).map((t) => t.entitlementId));
    for (const r of missingTask) {
      const e = r.ents.find((x) => !used.has(x.id));
      if (!e) continue; // كل استحقاقاتها ليها مهمة قديمة مقفولة — بتظهر في «استكمال البيانات» عادي
      await prisma.task.create({ data: { kind: "confirm", title: `استكمال بيانات الاستلام: ${r.missing.join("، ")}`.slice(0, 300), opType: AUTO_OPS.confirm, caseCode: r.code, entitlementId: e.id, assigneeId: st.assign.confirm || null, dueAt: addDays(now, st.confirmDays) } }).then(() => created++, () => {});
    }
  }
  if (stale.length || dups.length || created) console.log(`[confirm-tasks] closed ${stale.length} · duplicates ${dups.length} · created ${created}`);
  return { closed: stale.length, dup: dups.length, created };
}
