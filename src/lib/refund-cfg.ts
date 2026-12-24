// إعدادات الاستردادات: الأسباب (راجع للموظف ولا لأ + الجزء اللي بيتأثر + الدرجات) والإجراءات وتكرار الاسترداد
// (من غير server-only: الأسماء بتتستخدم في الشاشات كمان — القراءة من القاعدة في refund-cfg-db.ts)

export type RefundReason = { key: string; label: string; staff: boolean; part: "" | "data" | "follow"; points: number };
/** compensate = تعويض الحالة في الشهر الجاري · none = بدون تعويض · stop = إيقاف الخدمة لحد مراجعة الحالة */
export type RefundAction = { key: string; label: string; kind: "compensate" | "none" | "stop" };
export type RefundCfg = {
  reasons: RefundReason[]; actions: RefundAction[];
  /** الكود يترشح للغلق لما يتسترد له نفس الخدمة في العدد ده من الشهور أو أكتر */
  repeatMonths: number;
  /** درجة كل جزء في تقييم الموظف الشهري (البيانات / المتابعة) قبل الخصم */
  base: number;
};
export const PART_LABELS: Record<string, string> = { data: "البيانات", follow: "المتابعة" };
export const ACTION_KIND_LABELS: Record<RefundAction["kind"], string> = { compensate: "تعويض في الشهر الجاري", none: "بدون تعويض", stop: "إيقاف الخدمة" };

export const DEFAULT_REFUND_CFG: RefundCfg = {
  reasons: [
    { key: "wrong_phone", label: "خطأ في البيانات — رقم الهاتف", staff: true, part: "data", points: 2 },
    { key: "wrong_nid", label: "خطأ في البيانات — الرقم القومي", staff: true, part: "data", points: 2 },
    { key: "wrong_name", label: "خطأ في البيانات — اسم المستلم", staff: true, part: "data", points: 2 },
    { key: "no_follow", label: "قلة متابعة", staff: true, part: "follow", points: 2 },
    { key: "travel", label: "المستفيد سافر", staff: false, part: "", points: 0 },
    { key: "death", label: "الحالة توفت", staff: false, part: "", points: 0 },
    { key: "transfer_side", label: "مشكلة من جهة التحويل", staff: false, part: "", points: 0 },
    { key: "no_pickup", label: "عدم الاستلام خلال المدة", staff: false, part: "", points: 0 },
    { key: "dup_transfer", label: "تحويل مكرر", staff: false, part: "", points: 0 },
    { key: "dec_stopped", label: "إيقاف القرار", staff: false, part: "", points: 0 },
  ],
  actions: [
    { key: "compensate", label: "تعويض الحالة", kind: "compensate" },
    { key: "none", label: "بدون تعويض", kind: "none" },
    { key: "stop", label: "إيقاف الخدمة", kind: "stop" },
  ],
  repeatMonths: 3,
  base: 100,
};

/** مطابقة النص المكتوب في الملف مع القايمة: أ/ا ى/ي ة/ه والمسافات والتشكيل مش فارقين */
export const normAr = (s: unknown) => String(s ?? "").replace(/[\u064B-\u0652\u0640]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
  .replace(/[—–\-_:،,()]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
export const findByLabel = <T extends { key: string; label: string }>(list: T[], v: unknown): T | undefined => {
  const n = normAr(v);
  if (!n) return undefined;
  return list.find((x) => normAr(x.label) === n || x.key === String(v).trim()) ?? list.find((x) => normAr(x.label).includes(n) && n.length >= 4);
};

export function cleanRefundCfg(v: unknown): RefundCfg {
  const o = (v ?? {}) as Partial<RefundCfg>;
  const reasons = Array.isArray(o.reasons) && o.reasons.length ? o.reasons.filter((r) => r?.key && r?.label).map((r) => ({
    key: String(r.key), label: String(r.label), staff: !!r.staff, part: r.staff && (r.part === "data" || r.part === "follow") ? r.part : "" as const,
    points: r.staff ? Math.max(0, Math.min(100, Math.round(Number(r.points) || 0))) : 0,
  })) : DEFAULT_REFUND_CFG.reasons;
  const actions = Array.isArray(o.actions) && o.actions.length ? o.actions.filter((a) => a?.key && a?.label).map((a) => ({
    key: String(a.key), label: String(a.label), kind: (["compensate", "none", "stop"].includes(a.kind as string) ? a.kind : "none") as RefundAction["kind"],
  })) : DEFAULT_REFUND_CFG.actions;
  const repeatMonths = Math.max(2, Math.min(12, Math.round(Number(o.repeatMonths) || DEFAULT_REFUND_CFG.repeatMonths)));
  const base = Math.max(1, Math.min(1000, Math.round(Number(o.base) || DEFAULT_REFUND_CFG.base)));
  return { reasons, actions, repeatMonths, base };
}

/** نموذج التقرير (العناوين) */
export const REFUND_TEMPLATE_HEADS = ["الكود", "المبلغ المسترد", "الخدمة المستردة", "سبب الاسترداد", "الإجراء المتخذ"];
