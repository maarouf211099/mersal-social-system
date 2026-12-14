import type { Prisma } from "@prisma/client";

export const TASK_OPEN = { in: ["new", "in_progress"] as ("new" | "in_progress")[] };

/** فلتر عرض «توزيع المهام» (نفس اللي في الصفحة) — بيستخدمه كمان «إسناد عدد» */
export function taskViewWhere(view: string, q: string, who: string, me: string): Prisma.TaskWhereInput {
  const now = new Date();
  const base: Prisma.TaskWhereInput = {
    ...(q ? { OR: [{ caseCode: { contains: q } }, { title: { contains: q, mode: "insensitive" } }] } : {}),
    ...(who ? { assigneeId: who } : {}),
  };
  const byView: Record<string, Prisma.TaskWhereInput> = {
    open: { status: TASK_OPEN }, unassigned: { status: TASK_OPEN, assigneeId: null }, late: { status: TASK_OPEN, dueAt: { lt: now } },
    stuck: { status: "stuck" }, done: { status: "done" }, mine: { status: TASK_OPEN, assigneeId: me },
  };
  return { ...base, ...(byView[view] ?? byView.open) };
}

export const taskViewOrder = (view: string): Prisma.TaskOrderByWithRelationInput[] =>
  view === "done" ? [{ completedAt: "desc" }] : [{ dueAt: "asc" }, { createdAt: "asc" }, { id: "asc" }];
