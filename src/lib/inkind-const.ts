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
  split: "تقسيم البند لأصناف",
  rest_purchase: "تحويل باقي الأصناف للشراء",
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

const NUM_WORDS: Record<string, number> = { "واحد": 1, "واحدة": 1, "اتنين": 2, "اثنين": 2, "إثنين": 2, "تلاتة": 3, "ثلاثة": 3, "تلات": 3, "ثلاث": 3, "اربعة": 4, "أربعة": 4, "خمسة": 5 };
const toLatin = (s: string) => s.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));

/** تقسيم نص الأصناف لأصناف منفصلة بكمياتها: «3 سرير 120 + 3 مرتبة 120 + مروحة» / «سرير ومرتبة» / «واحد سرير و مرتبة و وعدد 1 بطانية» */
export function splitParts(text: string): { item: string; qty: number }[] {
  const raw = toLatin(text.replace(/^\s*تفصيل\s+(ال)?عيني\s*[:：-]?\s*/, "")).replace(/^[\s"'(]+|[\s"')]+$/g, "");
  const parts = raw.split(/\s*(?:\+|،|,|؛|;|\n)\s*|\s+و\s*(?=\S)/).map((s) => s.trim()).filter(Boolean);
  const out = parts.map((p) => {
    let s = p.replace(/^و\s*(?=عدد)/, "").replace(/^عدد\s*/, "").trim();
    let qty = 1;
    const m = s.match(/^(\d{1,3})\s+(.+)$/);
    const w = s.split(/\s+/);
    if (m) { qty = Number(m[1]) || 1; s = m[2]; }
    else if (w.length > 1 && NUM_WORDS[w[0]]) { qty = NUM_WORDS[w[0]]; s = w.slice(1).join(" "); }
    return { item: s.replace(/^[\s"'(]+|[\s"')]+$/g, "").trim(), qty: Math.min(Math.max(qty, 1), 1000) };
  }).filter((x) => x.item.length > 1);
  return out.length ? out : [{ item: raw.trim() || text.trim(), qty: 1 }];
}
