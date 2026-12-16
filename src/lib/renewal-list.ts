import "server-only";
import { prisma } from "./prisma";
import { getSettings } from "./settings";
import { addMonths, currentMonth } from "./months";
import { noReplyDecisionIds } from "./noreply";

/** ترتيب الأكواد طبيعي (رقمي): 9458 قبل 100094 */
export const byCode = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

export type RenewalView = "ending" | "soon" | "sent" | "ended" | "noreply";

/** قوائم التجديد (ids بس) — من آخر شهر لكل قرار. نفس الحساب في الشاشة وفي «كل اللي في القائمة» */
export async function renewalLists(m: string) {
  const st = await getSettings();
  const cm = currentMonth();
  const [ends, sentIds, noReplyIds, sentAny] = await Promise.all([
    prisma.decisionLine.groupBy({ by: ["decisionId"], where: { decision: { status: "active" } }, _max: { endMonth: true } }),
    prisma.decision.findMany({ where: { status: "active", renewalStatus: { not: "none" } }, select: { id: true } }),
    noReplyDecisionIds(), // عدم الرد لشهرين متتاليين: آخر نتيجتين متابعة لنفس الخدمة «لم يتم الرد»
    prisma.decision.findMany({ where: { renewalStatus: "sent" }, select: { id: true } }),
  ]);
  const endOf = new Map(ends.map((g) => [g.decisionId, g._max.endMonth ?? ""]));
  // اللي اتبعت للتجديد (أو اتجدد / ماتجددش) بيطلع من «تنتهي…» ويفضل في «أُرسلت للتجديد» بس
  const handled = new Set(sentIds.map((d) => d.id));
  const pending = ends.filter((g) => !handled.has(g.decisionId));
  const ids: Record<RenewalView, string[]> = {
    ending: pending.filter((g) => (g._max.endMonth ?? "") === m).map((g) => g.decisionId),
    soon: pending.filter((g) => { const e = g._max.endMonth ?? ""; return e >= m && e >= cm && e <= addMonths(m, st.renewLead); }).map((g) => g.decisionId),
    sent: sentAny.map((d) => d.id),
    ended: ends.filter((g) => (g._max.endMonth ?? "") < cm).map((g) => g.decisionId),
    noreply: [...noReplyIds].filter((id) => endOf.has(id)),
  };
  // الترتيب بكود الحالة: قرارات نفس الحالة تيجي تحت بعض (وجوه الحالة بآخر شهر) — ثابت عشان الصفحات
  const all = [...new Set(Object.values(ids).flat())];
  const codeOf = new Map((await prisma.decision.findMany({ where: { id: { in: all } }, select: { id: true, caseCode: true } })).map((d) => [d.id, d.caseCode]));
  const byCase = (a: string, b: string) => byCode(codeOf.get(a) ?? "", codeOf.get(b) ?? "") || (endOf.get(a) ?? "").localeCompare(endOf.get(b) ?? "") || a.localeCompare(b);
  for (const k of Object.keys(ids) as RenewalView[]) ids[k].sort(byCase);
  return { ids, endOf, renewLead: st.renewLead, cm };
}

/** «طبّق على كل اللي في القائمة»: بنستبدل المحدد بكل قرارات القائمة (محسوبة على السيرفر) */
export async function expandAllMatching(f: FormData) {
  if (f.get("allMatching") !== "1") return;
  f.delete("allMatching");
  const view = String(f.get("f_view") ?? "soon") as RenewalView;
  const { ids, endOf } = await renewalLists(String(f.get("f_m") ?? currentMonth()));
  const end = view === "soon" ? String(f.get("f_end") ?? "") : ""; // «تنتهي خلال» متفلترة على شهر واحد
  f.delete("ids");
  for (const id of ids[view] ?? []) if (!end || endOf.get(id) === end) f.append("ids", id);
}
