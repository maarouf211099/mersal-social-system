/** إقامات ليها تاريخ انتهاء لازم يتسجل */
export const RESIDENCY_WITH_EXPIRY = ["لها إقامة", "فيزا"];

/** بيانات الاستلام — بتتسجل على كل خدمة لوحدها (DecisionLine)، لأن كل خدمة ممكن ليها مستلم وطريقة استلام وإقامة مختلفة */
export const RECV_KEYS = ["recvMethod", "recvName", "recvPhone", "recvIdNo", "recvBranch", "idExpiry", "residencyStatus", "residencyExpiry"] as const;
export type RecvKey = (typeof RECV_KEYS)[number];
export type Recv = Record<RecvKey, string>;

export const pickRecv = (x: Partial<Record<RecvKey, string | null>> | null | undefined): Recv =>
  Object.fromEntries(RECV_KEYS.map((k) => [k, String(x?.[k] ?? "")])) as Recv;

type RecvCase = { phone: string; recvName: string; recvIdNo: string; residencyStatus: string; residencyExpiry: string };

/**
 * بيانات الاستلام اللي بتتحدد في المكالمة ومطلوبة قبل الإرسال والمتابعة والاستلام:
 * رقم الهاتف (من الحالة)، واسم المستلم والرقم القومي وموقف الإقامة وتاريخ انتهائها (لو «لها إقامة» أو «فيزا») — من الخدمة.
 * البيانات الأولية (العنوان، المنطقة…) مش بتخلي الحالة ناقصة.
 */
export function recvMissing(c: RecvCase): string[] {
  const out: string[] = [];
  if (!c.phone.trim()) out.push("رقم الهاتف");
  if (!c.recvName.trim()) out.push("اسم المستلم");
  if (!c.recvIdNo.trim()) out.push("الرقم القومي");
  if (!c.residencyStatus.trim()) out.push("موقف الإقامة");
  else if (RESIDENCY_WITH_EXPIRY.includes(c.residencyStatus) && !c.residencyExpiry.trim()) out.push("تاريخ انتهاء الإقامة");
  return out;
}

/** شرط Prisma لخدمة بيانات استلامها ناقصة (من غير الهاتف — ده على الحالة) */
export const RECV_LINE_MISSING_WHERE = {
  OR: [
    { recvName: "" }, { recvIdNo: "" }, { residencyStatus: "" },
    { residencyStatus: { in: RESIDENCY_WITH_EXPIRY }, residencyExpiry: "" },
  ],
};
