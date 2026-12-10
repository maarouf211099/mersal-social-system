import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { fail, num, str } from "./action";
import { logAudit } from "./ops";
import { getSettings } from "./settings";
import type { InKindSrc } from "./inkind-const";

type Tx = Prisma.TransactionClient;

export const event = (tx: Tx, it: { id: string }, userId: string | null, action: string, source: InKindSrc, stage: string, date: Date, note = "", data?: Record<string, unknown>) =>
  tx.inKindEvent.create({ data: { itemId: it.id, action, source, stage, date, note, userId, data: (data ?? undefined) as never } });

export const costOf = (f: FormData) => { const c = num(f, "cost"); if (Number.isNaN(c)) return undefined; if (c < 0) fail("التكلفة مينفعش تكون بالسالب."); return c; };

export const catOf = async (f: FormData) => {
  const st = await getSettings();
  const c = str(f, "category");
  if (!c) fail("اختار نوع الخدمة.");
  if (!st.inkindCats.includes(c)) fail("نوع الخدمة مش في القايمة (الأنواع من الإعدادات).");
  return c;
};
export const qtyOf = (f: FormData) => { const q = Math.floor(num(f, "qty") || 1); if (q < 1 || q > 1000) fail("الكمية من 1 لـ1000."); return q; };

/** مشتركة مع عملية «تسجيل طلب عيني» */
export async function createInKindRequest(userId: string, f: FormData, opId: string | null, tx0?: Tx): Promise<string> {
  const category = await catOf(f), item = str(f, "item"), details = str(f, "details"), qty = qtyOf(f), cost = costOf(f);
  if (!item) fail("اكتب الخدمة المطلوبة (الصنف).");
  const sibling = str(f, "sibling"); // بند من نفس القرار
  const exec = async (tx: Tx) => {
    if (sibling) {
      const s = await tx.inKindItem.findUniqueOrThrow({ where: { id: sibling }, include: { decision: { select: { issueDate: true } } } });
      // مدة التخصيص من تاريخ القرار (زي باقي أصنافه)
      const it = await tx.inKindItem.create({ data: { caseCode: s.caseCode, caseName: s.caseName, lineId: s.lineId, decisionId: s.decisionId, noDecision: s.noDecision, category, item, details, qty, cost: cost ?? 0, createdById: userId, ...(s.decision ? { startedAt: s.decision.issueDate } : {}) } });
      await event(tx, it, userId, "create", "donation", "pending", new Date(), `صنف زيادة لنفس ${s.decisionId ? "القرار" : "الطلب"} (من البند #${s.no})`);
      await logAudit(tx, userId, "inkind_add", it.caseCode, { no: it.no, item, category, qty, sibling: s.no });
      return `اتضاف البند #${it.no} (${item}) لنفس ${s.decisionId ? "القرار" : "الطلب"} — بيبدأ في تخصيص التبرعات.`;
    }
    const code = str(f, "caseCode");
    if (!code) fail("اكتب كود الحالة.");
    const known = await tx.case.findUnique({ where: { code }, select: { name: true } });
    const caseName = known?.name || str(f, "caseName");
    if (!caseName) fail("الكود مش مسجل — اكتب اسم الحالة.");
    const it = await tx.inKindItem.create({ data: { caseCode: code, caseName, noDecision: true, opId, category, item, details, qty, cost: cost ?? 0, createdById: userId } });
    await event(tx, it, userId, "create", "donation", "pending", new Date(), `طلب عيني بدون قرار${known ? "" : " (كود مش مسجل)"}${opId ? " — من سجل العمليات" : ""}`);
    await logAudit(tx, userId, "inkind_request", code, { no: it.no, item, category, qty, known: !!known });
    return `اتسجل الطلب العيني #${it.no} (${item}) — في تخصيص التبرعات (تبرعات بس، بدون قرار).`;
  };
  return tx0 ? exec(tx0) : prisma.$transaction(exec);
}

