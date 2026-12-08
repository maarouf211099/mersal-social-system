/** إقامات ليها تاريخ انتهاء لازم يتسجل */
export const RESIDENCY_WITH_EXPIRY = ["لها إقامة", "فيزا"];

/** بيانات الاستلام — بتتسجل على كل خدمة لوحدها (DecisionLine)، لأن كل خدمة ممكن ليها مستلم وطريقة استلام وإقامة مختلفة */
export const RECV_KEYS = ["recvMethod", "recvName", "recvPhone", "recvIdNo", "recvBranch", "idExpiry", "residencyStatus", "residencyExpiry"] as const;
export type RecvKey = (typeof RECV_KEYS)[number];
export type Recv = Record<RecvKey, string>;

export const pickRecv = (x: Partial<Record<RecvKey, string | null>> | null | undefined): Recv =>
  Object.fromEntries(RECV_KEYS.map((k) => [k, String(x?.[k] ?? "")])) as Recv;

/** بيظهر في «الناقص» لما القرار يتسجل باختيار «تنزل استكمال البيانات» — بيتشال بعد مكالمة التأكيد */
export const CONFIRM_CALL = "مكالمة تأكيد البيانات";

type RecvCase = { phone: string; recvPhone?: string; confirmCall?: boolean; recvName: string; recvIdNo: string; residencyStatus: string; residencyExpiry: string };
export type RecvKind = "financial" | "card" | "in_kind" | "service";

/** البيانات الأساسية المطلوبة حسب نوع الخدمة (أي حاجة تانية اختيارية ومش بتخلي الخدمة ناقصة) */
export const RECV_REQUIRED: Record<RecvKind, string[]> = {
  financial: ["رقم الهاتف", "اسم المستلم", "الرقم القومي", "موقف الإقامة", "تاريخ انتهاء الإقامة (لو لها إقامة أو فيزا)"],
  card: ["رقم الهاتف"],
  in_kind: ["رقم الهاتف", "اسم المستلم"],
  service: ["رقم الهاتف", "اسم المستلم"],
};

/**
 * الناقص من البيانات الأساسية لخدمة — بيمنع الإرسال والمتابعة والاستلام لحد ما يكمل:
 * - كل الخدمات: رقم الهاتف (هاتف الحالة أو رقم الاستلام)
 * - المالي: + اسم المستلم والرقم القومي وموقف الإقامة وتاريخ انتهائها (لو «لها إقامة» أو «فيزا»)
 * - العيني (فوط، تبرعات…) والخدمات: + اسم المستلم
 * - الكروت: رقم الهاتف بس
 */
export function recvMissing(c: RecvCase, kind: RecvKind | string = "financial"): string[] {
  const out: string[] = [];
  if (c.confirmCall) out.push(CONFIRM_CALL);
  if (!c.phone.trim() && !(c.recvPhone ?? "").trim()) out.push("رقم الهاتف");
  if (kind === "card") return out;
  if (!c.recvName.trim()) out.push("اسم المستلم");
  if (kind !== "financial") return out;
  if (!c.recvIdNo.trim()) out.push("الرقم القومي");
  if (!c.residencyStatus.trim()) out.push("موقف الإقامة");
  else if (RESIDENCY_WITH_EXPIRY.includes(c.residencyStatus) && !c.residencyExpiry.trim()) out.push("تاريخ انتهاء الإقامة");
  return out;
}

/** شرط Prisma لخدمة ناقص فيها حاجة أساسية غير الهاتف (حسب نوع الخدمة) */
export const RECV_LINE_MISSING_WHERE = {
  OR: [
    { confirmCall: true },
    { service: { kind: "financial" as const }, OR: [{ recvName: "" }, { recvIdNo: "" }, { residencyStatus: "" }, { residencyStatus: { in: RESIDENCY_WITH_EXPIRY }, residencyExpiry: "" }] },
    { service: { kind: { in: ["in_kind" as const, "service" as const] } }, recvName: "" },
  ],
};
