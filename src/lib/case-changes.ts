import "server-only";
import type { Prisma } from "@prisma/client";
import { str, dateOf } from "./action";
import { CASE_FIELDS } from "./constants";
import { isoDate } from "./format";
import { pickRecv, RECV_KEYS, type Recv, type RecvKey } from "./recv";

// بيانات الاستلام مش هنا: بتتسجل على كل خدمة (readRecvFields / applyLineRecv)
const TEXT_FIELDS = ["name", "gender", "nationality", "governorate", "area", "address", "religion", "description", "phone", "phone2", "unhcr", "notes"] as const;

/** يقرأ حقول الحالة من الفورم (الحقول غير الموجودة في الفورم لا تُلمس) */
export function readCaseFields(f: FormData) {
  const out: Record<string, string | number | Date | null> = {};
  for (const k of TEXT_FIELDS) if (f.has(k)) out[k] = str(f, k);
  // تواريخ الكاليندر: لو الخانة فاضية والقيمة القديمة نص مش تاريخ (زي «لا يوجد») بتفضل زي ما هي
  if (f.has("birthDate")) out.birthDate = dateOf(str(f, "birthDate"));
  if (f.has("age")) { const n = Number(str(f, "age")); out.age = n > 0 && n < 120 ? Math.floor(n) : null; }
  if (f.has("familySize")) { const n = Number(str(f, "familySize")); out.familySize = n > 0 ? Math.floor(n) : null; }
  return out;
}

const show = (v: unknown) => (v instanceof Date ? isoDate(v) : v == null ? "" : String(v));

/** يحدّث بيانات الحالة ويحفظ القيمة القديمة والجديدة لكل حقل اتغير */
export async function applyCaseChanges(tx: Prisma.TransactionClient, code: string, patch: Record<string, unknown>, userId: string, source: string) {
  const c = await tx.case.findUniqueOrThrow({ where: { code } });
  const diffs = Object.entries(patch)
    .filter(([k, v]) => show((c as any)[k]) !== show(v))
    .map(([k, v]) => ({ field: k, label: CASE_FIELDS.find((x) => x[0] === k)?.[1] ?? k, old: show((c as any)[k]), new: show(v) }));
  if (!diffs.length) return 0;
  await tx.case.update({ where: { code }, data: { ...(Object.fromEntries(diffs.map((d) => [d.field, patch[d.field]])) as any), updatedById: userId } });
  await tx.caseChange.create({ data: { caseCode: code, userId, source, diffs } });
  return diffs.length;
}


// ───────── بيانات الاستلام لكل خدمة ─────────
const RECV_LABELS: Record<RecvKey, string> = Object.fromEntries(RECV_KEYS.map((k) => [k, CASE_FIELDS.find((x) => x[0] === k)?.[1] ?? k])) as Record<RecvKey, string>;

/** يقرأ بيانات الاستلام من الفورم (prefix لما الفورم فيه أكتر من خدمة) — الحقول غير الموجودة لا تُلمس */
export function readRecvFields(f: FormData, prefix = "") {
  const out: Partial<Recv> = {};
  for (const k of RECV_KEYS) if (f.has(prefix + k)) out[k] = str(f, prefix + k);
  for (const k of ["idExpiry", "residencyExpiry"] as const) if (f.has(prefix + k) && !out[k] && f.has(`${prefix}${k}__raw`)) out[k] = str(f, `${prefix}${k}__raw`);
  return out;
}

/** يحدّث بيانات استلام خدمة ويسجل القديم والجديد في سجل تعديلات الحالة (باسم الخدمة) */
export async function applyLineRecv(tx: Prisma.TransactionClient, lineId: string, patch: Partial<Recv>, userId: string, source: string) {
  const l = await tx.decisionLine.findUniqueOrThrow({ where: { id: lineId }, include: { service: { select: { name: true } } } });
  const diffs = (Object.entries(patch) as [RecvKey, string][])
    .filter(([k, v]) => String(l[k] ?? "") !== String(v ?? ""))
    .map(([k, v]) => ({ field: k, label: `${RECV_LABELS[k]} (${l.service.name}${l.beneficiary ? ` · ${l.beneficiary}` : ""})`, old: String(l[k] ?? ""), new: String(v ?? "") }));
  if (!diffs.length) return 0;
  await tx.decisionLine.update({ where: { id: lineId }, data: Object.fromEntries(diffs.map((d) => [d.field, patch[d.field as RecvKey]])) });
  await tx.caseChange.create({ data: { caseCode: l.caseCode, userId, source, diffs } });
  return diffs.length;
}

/** بيانات استلام خدمة جديدة: من آخر خدمة بنفس النوع للحالة، وإلا آخر خدمة، وإلا بيانات الحالة القديمة */
/** طرق استلام خاصة بالكروت — مابتتنقلش لخدمة مالية أو عينية */
const WALLET_ONLY_CARD = ["SMS"];
/**
 * بيانات الاستلام الافتراضية لخدمة جديدة في قرار:
 * 1) نفس الخدمة قبل كده للحالة ← كل البيانات
 * 2) خدمة من نفس النوع (مالي/كارت/عيني/خدمة) ← كل البيانات
 * 3) خدمة من نوع تاني: الكارت (SMS) مستلمه ورقمه خاصين بيه — فمن/إلى الكارت مابيتنقلش غير موقف الإقامة،
 *    وبين المالي والعيني والخدمات بيتنقل المستلم وبياناته من غير طريقة الاستلام والفرع ورقم الاستلام
 * 4) بيانات الحالة (من غير طريقة SMS لو الخدمة مش كارت)
 */
export async function recvDefaults(tx: Prisma.TransactionClient | typeof import("./prisma").prisma, caseCode: string, serviceId: string): Promise<Recv> {
  const has = { NOT: { recvName: "", recvMethod: "", residencyStatus: "" } };
  const order = [{ endMonth: "desc" as const }, { id: "desc" as const }];
  const same = await tx.decisionLine.findFirst({ where: { caseCode, serviceId, ...has }, orderBy: order });
  if (same) return pickRecv(same);
  const svc = await tx.service.findUnique({ where: { id: serviceId }, select: { kind: true } });
  const kind = svc?.kind;
  const base = pickRecv(await tx.case.findUnique({ where: { code: caseCode } }));
  if (kind !== "card" && WALLET_ONLY_CARD.includes(base.recvMethod)) { base.recvMethod = ""; base.recvPhone = ""; }
  if (!kind) return base;
  const sameKind = await tx.decisionLine.findFirst({ where: { caseCode, service: { kind }, ...has }, orderBy: order });
  if (sameKind) return pickRecv(sameKind);
  const other = await tx.decisionLine.findFirst({ where: { caseCode, service: { kind: kind === "card" ? { not: "card" } : { notIn: ["card", kind] } }, ...has }, orderBy: order });
  const crossCard = await tx.decisionLine.findFirst({ where: { caseCode, service: kind === "card" ? { kind: { not: "card" } } : { kind: "card" }, NOT: { residencyStatus: "" } }, orderBy: order });
  if (other && kind !== "card") {
    const r = pickRecv(other);
    return { ...r, recvMethod: base.recvMethod, recvBranch: base.recvBranch, recvPhone: base.recvPhone };
  }
  const src = other ?? crossCard;
  if (src && !base.residencyStatus) return { ...base, residencyStatus: src.residencyStatus, residencyExpiry: src.residencyExpiry };
  return base;
}
