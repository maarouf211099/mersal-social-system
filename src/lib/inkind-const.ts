// العيني: المراحل والمسميات (مشتركة بين الصفحات والتقارير والتصدير)

export type InKindSrc = "donation" | "purchase";
export type InKindStat = "open" | "received" | "cancelled";

export const DON_STAGES = ["pending", "allocated", "dispatched", "received"] as const;
export const PUR_STAGES = ["pending", "ordered", "dispatched", "received"] as const;
export type DonStage = (typeof DON_STAGES)[number];
export type PurStage = (typeof PUR_STAGES)[number];

export const DON_LABELS: Record<DonStage, string> = {
  pending: "بانتظار تخصيص التبرع",
  allocated: "تم تخصيص التبرع",
  dispatched: "استلام التبرع من المتبرع وتوجيهه للحالة مع الحركة",
  received: "تم استلام الخدمة",
};
export const PUR_LABELS: Record<PurStage, string> = {
  pending: "بانتظار طلب الشراء",
  ordered: "تم عمل طلب شراء",
  dispatched: "تم استلام الطلب وإرساله إلى الحركة",
  received: "تم تأكيد الاستلام للحالة",
};
/** اسم قصير للمرحلة (للجداول والفلاتر) */
export const DON_SHORT: Record<DonStage, string> = { pending: "بانتظار التخصيص", allocated: "تم التخصيص", dispatched: "مع الحركة", received: "تم الاستلام" };
export const PUR_SHORT: Record<PurStage, string> = { pending: "بانتظار طلب الشراء", ordered: "تم طلب الشراء", dispatched: "مع الحركة", received: "تم الاستلام" };

export const SOURCE_LABELS: Record<InKindSrc, string> = { donation: "تبرع", purchase: "شراء" };
export const STATUS_LABELS: Record<InKindStat, string> = { open: "جاري التنفيذ", received: "تم الاستلام", cancelled: "ملغي" };

/** الحركات (سجل البند) */
export const ACTION_LABELS: Record<string, string> = {
  create: "تسجيل البند",
  allocate: "تخصيص التبرع",
  don_dispatch: "استلام التبرع وتوجيهه للحالة مع الحركة",
  receive: "تم استلام الخدمة",
  to_purchase: "تحويل إلى دورة الشراء",
  auto_purchase: "تحويل تلقائي للشراء (انتهت مدة التخصيص)",
  order: "عمل طلب شراء",
  pur_dispatch: "استلام الطلب وإرساله إلى الحركة",
  to_donation: "إرجاع إلى دورة تخصيص التبرع",
  edit: "تعديل البند",
  cost: "تسجيل التكلفة",
  cancel: "إلغاء البند",
  reopen: "إعادة فتح البند",
  back: "رجوع خطوة",
};

/** المرحلة الحالية للبند (حسب الدورة اللي هو فيها) */
export function stageLabel(it: { source: InKindSrc; donStage: string; purStage: string; status: InKindStat }, short = false) {
  if (it.status === "cancelled") return "ملغي";
  if (it.status === "received") return short ? "تم الاستلام" : it.source === "purchase" ? PUR_LABELS.received : DON_LABELS.received;
  return it.source === "purchase"
    ? (short ? PUR_SHORT : PUR_LABELS)[it.purStage as PurStage] ?? it.purStage
    : (short ? DON_SHORT : DON_LABELS)[it.donStage as DonStage] ?? it.donStage;
}

/** البند «متوفر»: التبرع اتسلم من المتبرع أو الشراء اتسلم من المورد (أو الحالة استلمت) */
export const isAvailable = (it: { status: InKindStat; source: InKindSrc; donStage: string; purStage: string }) =>
  it.status === "received" || (it.status === "open" && (it.source === "purchase" ? it.purStage === "dispatched" : it.donStage === "dispatched"));

/** اسم العملية اليدوية اللي بتسجل طلب عيني بدون قرار */
export const INKIND_REQUEST_OP = "تسجيل طلب عيني";

/** العمليات التلقائية لمراحل العيني (بتتحسب في إنتاجية الموظف) */
export const INKIND_OPS = {
  allocate: "تخصيص تبرع عيني",
  don_dispatch: "توجيه تبرع عيني للحالة مع الحركة",
  receive: "تأكيد استلام خدمة عينية",
  order: "عمل طلب شراء",
  pur_dispatch: "استلام طلب شراء وإرساله للحركة",
} as const;
