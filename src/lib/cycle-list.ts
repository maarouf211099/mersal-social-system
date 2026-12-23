import "server-only";
import { inVals, vals } from "./multi";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { loadEnts, type Ent, type PrevEnt } from "./entitlements";
import { loadLight, type LightEnt } from "./ent-light";
import { getSettings } from "./settings";
import { STAGES, type Stage } from "./stage";
import { addMonths, fmtMonth } from "./months";
import { resExpMatcher } from "./residency";
import { fmtTs } from "./format";

/** خدمة شغالة: القرار والخدمة «مستمرة» — غير كده (متوقفة/تمت/استبعاد/غلق) للحصر بس ومش بتدخل الصرف ولا استكمال البيانات */
export const ACTIVE_SERVICE = { line: { status: "active" as const, stoppedAt: null, decision: { status: "active" as const } } };

/**
 * استحقاقات الشهر (كلها — الموقوف بيظهر «موقوف») + المؤجل: أي شهر سابق (لحد 3 شهور) ما اتبعتش ولا اتوقف — بيظهر في دفعة الشهر الجديد ويتشغّل عليه عادي.
 * اللي اتبعت فعلاً بيفضل ظاهر حتى لو القرار اتغيرت حالته بعدين (عشان المتابعة والتاريخ).
 */
export function monthWithDeferred(m: string): Prisma.EntitlementWhereInput {
  return {
    OR: [
      // استحقاق الشهر جوه مدة القرار بيفضل ظاهر في دورته حتى لو القرار / الخدمة اتوقفت بعدين — بيظهر «موقوف» بسببه ومابيتبعتش
      { month: m },
      { month: { lt: m, gte: addMonths(m, -3) }, sentAt: null, legacySent: false, stoppedAt: null, ...ACTIVE_SERVICE },
    ],
  };
}

export type CycleFilter = { m: string; kind: string; svc?: string; stage?: string; q?: string; batch?: string; data?: string; deferred?: string; res?: string; recv?: string; resexp?: string; prev?: string };

/** موقف الشهر اللي فات لنفس الخدمة — بيترتب عليه الإرسال الشهر ده */
export const PREV_OPTIONS: [string, string][] = [
  ["ok", "اتصرف / اتسلم"], ["open", "اتبعت ولسه ما اتأكدش (أو ما اتصرفش)"], ["unsent", "ما اتبعتش"], ["stop", "موقوف / ما اتسلمش"], ["none", "مفيش (أول شهر)"],
];
export function prevGroup(p: PrevEnt | null | undefined): string {
  if (!p) return "none";
  if (p.stage === "recv" || p.stage === "deliv") return "ok";
  if (p.stage === "stop") return "stop";
  if (["missing", "needconf", "conf", "due", "hold"].includes(p.stage)) return "unsent";
  return "open";
}

/** نفس القائمة في شاشة دورة الصرف وفي شيت الإكسيل */
export async function cycleList(f: CycleFilter) {
  const st = await getSettings();
  const where: Prisma.EntitlementWhereInput = f.batch
    ? { batchId: { in: vals(f.batch) } } // دفعة أو أكتر («a|b» — ملف واحد للحسابات)
    : { AND: [monthWithDeferred(f.m), { line: { service: { kind: f.kind as any, ...(f.svc ? { id: { in: vals(f.svc) } } : {}) } } }] };
  const loaded = await loadLight(where, st.followDays);
  // اللي اتأجل من الشهر ده بيطلع من دفعته (ويظهر في الشهر اللي بعده «مؤجل») — إلا لو طالبين نشوفه
  const isDeferredOut = (e: LightEnt) => !f.batch && e.month === f.m && !!e.deferredAt && !e.sentAt && !e.stoppedAt;
  const deferredOut = loaded.filter(isDeferredOut);
  const all = f.deferred === "1" ? deferredOut : loaded.filter((e) => !isDeferredOut(e));
  // الشهر اللي فات لنفس الخدمة (اتحمّل مع الاستحقاقات)
  const prevOf = new Map(all.map((e) => [e.id, e.prev]));
  const q = (f.q ?? "").trim();
  const resOk = resExpMatcher(f.resexp ?? "");
  const list = all.filter((e) =>
    inVals(f.prev, prevGroup(prevOf.get(e.id))) &&
    (!f.stage || e.stage === f.stage)
    && (!f.data || (f.data === "missing" ? e.missing.length > 0 : e.missing.length === 0))
    && inVals(f.res, e.case.residencyStatus || "_none")
    && inVals(f.recv, e.case.recvMethod || "_none")
    && resOk(e.case.residencyExpiry)
    && (!q || e.caseCode.includes(q) || e.case.name.includes(q) || e.case.phone.includes(q) || e.case.recvIdNo.includes(q)));
  return { all, list, deferredOut: deferredOut.length, prevOf, followDays: st.followDays };
}

/** التفاصيل الكاملة لجزء من القائمة (الصفحة المعروضة أو الإكسيل) — بنفس الترتيب */
export async function fullOf(light: LightEnt[], followDays: number): Promise<Ent[]> {
  if (!light.length) return [];
  const out: Ent[] = [];
  for (let i = 0; i < light.length; i += 3000) out.push(...(await loadEnts({ id: { in: light.slice(i, i + 3000).map((e) => e.id) } }, followDays)));
  const byId = new Map(out.map((e) => [e.id, e]));
  return light.map((e) => byId.get(e.id)!).filter(Boolean);
}

export const CYCLE_HEADS = ["شهر الاستحقاق", "الكود", "الاسم", "رقم الهاتف", "اسم المستلم", "الرقم القومي", "موقف الإقامة", "تاريخ انتهاء الإقامة", "الخدمة", "التكلفة", "القرار", "تاريخ بداية القرار", "تاريخ نهاية القرار",
  "المستفيد", "طريقة الاستلام", "رقم الاستلام / المحفظة", "رقم القرار", "حالة البيانات", "الموقف", "الدفعة", "تاريخ الإرسال", "موقف الشهر السابق"];

export function cycleRow(e: Ent, batchCode = "", prev?: PrevEnt | null): (string | number)[] {
  return [
    fmtMonth(e.month), e.caseCode, e.case.name, e.case.phone, e.case.recvName, e.case.recvIdNo, e.case.residencyStatus, e.case.residencyExpiry,
    e.serviceName, e.amountN, e.line.decision.text, fmtMonth(e.line.startMonth), fmtMonth(e.line.endMonth),
    e.line.beneficiary, e.case.recvMethod, e.case.recvPhone, e.line.decision.no,
    e.missing.length ? `ناقصة: ${e.missing.join("، ")}` : "مكتملة", STAGES[e.stage as Stage].label, batchCode, e.sentAt ? fmtTs(e.sentAt) : "",
    prev ? `${fmtMonth(prev.month)}: ${STAGES[prev.stage as Stage].label}` : "مفيش (أول شهر)",
  ];
}

export async function batchCodes(ids: (string | null)[]) {
  const list = [...new Set(ids.filter(Boolean))] as string[];
  if (!list.length) return new Map<string, string>();
  const bs = await prisma.paymentBatch.findMany({ where: { id: { in: list } }, select: { id: true, code: true } });
  return new Map(bs.map((b) => [b.id, b.code]));
}
