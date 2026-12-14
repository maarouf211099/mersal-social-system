import "server-only";
import type { QaItem, QaSeverity } from "@prisma/client";
import { prisma } from "../prisma";
import { EXEC_JUDGMENT } from "./const";
import { getQaConfig } from "./config";

/**
 * مصفوفة المراجعة: البنود اللي بتبدأ بيها المصفوفة لو فاضية (المدير بيعدّل الصياغة والمرجع والخطورة من «المصفوفة»).
 * الصياغة هنا ملخّص قاعدة الفحص — نص البند الرسمي ورقمه في الإجراء بيتكتبوا من الشاشة.
 */
type Seed = { code: string; service: string; question: string; level: "execution" | "quality" | "handling"; check: "auto" | "human" | "both"; severity: QaSeverity; role: string; evidence: string };
const S = (code: string, service: string, question: string, level: Seed["level"], check: Seed["check"], severity: QaSeverity, role: string, evidence: string): Seed =>
  ({ code, service, question, level, check, severity, role, evidence });
export const SEED_ITEMS: Seed[] = [
  S("ك-02", "كفالة", "في أول شهر من القرار: الحالة ردت أو اتعملها 3 محاولات تواصل على الأقل", "quality", "auto", "major", "مسؤول التواصل", "محاولات الاتصال في أول شهر"),
  S("ك-03", "كفالة", "لو أول شهر «لا رد»: فيه تواصل في الشهر التاني (6 محاولات إجمالي)", "quality", "auto", "major", "مسؤول التواصل", "محاولات الاتصال في أول شهرين"),
  S("ك-04", "كفالة", "6 محاولات من غير رد ← الحالة اتحالت لإدارة الأبحاث", "handling", "auto", "critical", "مسؤول التواصل", "المحاولات + الإرسال للتجديد/البحث"),
  S("ك-05", "كفالة", "أسلوب التواصل مع الحالة وتوثيق المكالمة (تقييم المراجع)", "handling", "human", "major", "مسؤول التواصل", "ملاحظات المكالمات"),
  S("ك-06", "كفالة", "أول مكالمة في الشهر قبل إرسال الصرف", "quality", "auto", "major", "مسؤول التواصل", "تاريخ أول محاولة مقابل تاريخ الإرسال"),
  S("ك-08", "كفالة", "التعامل مع طلبات واستفسارات الحالة (تقييم المراجع)", "handling", "human", "minor", "مسؤول الملف", "العمليات والمهام على الحالة"),
  S("ك-09", "كفالة", "شهر نتيجته «لا رد» ما اتصرفش فيه من غير تأكيد موثق", "execution", "auto", "critical", "مسؤول الملف", "نتيجة المكالمات + التحويل + التأكيد"),
  S("ص-01", "كفالة", "إيميل إذن الصرف وصل يوم 20 أو قبله", "quality", "auto", "major", "مسؤول الملف المالي", "إيميل إذن الصرف"),
  S("ص-02", "كفالة", "إيميل إذن الصرف للحسابات يوم 20 أو قبله", "quality", "auto", "major", "مسؤول الملف المالي", "إيميل إذن الصرف"),
  S("ص-08", "كفالة", "الصرف مطابق للقرار (القيمة والشهر والمستفيد) — حكم المراجع", "execution", "both", "critical", "مسؤول الملف المالي", "القرار + الاستحقاق + التحويل"),
  S("ص-11", "كفالة", "شهر صرفه ما تمش ← السبب متسجل", "quality", "auto", "major", "مسؤول الملف المالي", "نتيجة المتابعة/التعثر/الإيقاف وسببها"),
  S("ص-12", "كفالة", "إرسال الدفعة يوم 22", "quality", "auto", "major", "مسؤول الملف المالي", "تاريخ دفعة الصرف"),
  S("ر-03", "كفالة", "سبب التعويض من القائمة المسموحة", "execution", "auto", "major", "مسؤول الملف المالي", "سبب الاسترداد/التسوية"),
  S("ر-04", "كفالة", "عدد شهور التعويض مطابق للقاعدة", "quality", "auto", "major", "مسؤول الملف المالي", "التسويات + مدة التمديد"),
  S("ر-05", "كفالة", "مفيش تعويض لقرار منتهي من أكتر من شهرين", "quality", "auto", "critical", "مسؤول الملف المالي", "تاريخ التسوية مقابل نهاية القرار"),
  S("ش-01", "كفالة", "ملف الحالة مستوفي المستندات المطلوبة (تقييم المراجع)", "handling", "human", "major", "مسؤول الملف", "المرفقات"),
  S("ش-02", "", "بند بشري — اربطه بالخدمة المناسبة من المصفوفة", "handling", "human", "minor", "", ""),
  S("ز-03", "كارت", "أول مكالمة في الشهر قبل تسليم/إرسال الكارت", "quality", "auto", "major", "مسؤول التواصل", "تاريخ أول محاولة مقابل تاريخ الإرسال"),
  S("ز-05", "كارت", "شهر صرفه ما تمش ← السبب متسجل", "quality", "auto", "major", "مسؤول ملف الكروت", "نتيجة المتابعة وسببها"),
  S("ح-02", "حفاضات", "إيميل إذن الصرف وصل يوم 20 أو قبله", "quality", "auto", "major", "مسؤول ملف الحفاضات", "إيميل إذن الصرف"),
  S("ع-02", "عيني", "المعاملة اتحولت للشراء المباشر خلال 40 يوم من الإدراج", "quality", "auto", "major", "مسؤول ملف العيني", "تاريخ الإدراج والتحويل للشراء"),
  S("ع-03", "عيني", "طلب Odoo موجود بكود الحالة", "quality", "auto", "major", "مسؤول ملف العيني", "طلب الشراء في Odoo"),
  S("ع-04", "عيني", "الصنف والكمية في Odoo مطابقين للقرار", "quality", "auto", "major", "مسؤول ملف العيني", "طلب الشراء في Odoo"),
  S("ع-05", "عيني", "طلب الصرف في Odoo قبل التسليم", "quality", "auto", "major", "مسؤول ملف العيني", "طلب الصرف في Odoo"),
  S("ع-06", "عيني", "مناسبة الصنف لاحتياج الحالة (تقييم المراجع)", "handling", "human", "minor", "مسؤول ملف العيني", "القرار + البند"),
  S("ع-07", "عيني", "إيصال استلام موقّع ومعاه مرجع الإيصال", "execution", "auto", "critical", "مسؤول ملف العيني", "إيصال الاستلام"),
  S("ع-08", "عيني", "التواصل مع الحالة وقت التسليم (تقييم المراجع)", "handling", "human", "minor", "مسؤول ملف العيني", "العمليات"),
  S("م-02", "عيني،غذائي وموسمي", "طلب الصرف من المخزن في Odoo بكود الحالة", "quality", "auto", "major", "مسؤول المخزن", "Odoo"),
  S("م-03", "عيني،غذائي وموسمي", "الكمية المنصرفة من المخزن مطابقة للقرار", "quality", "auto", "major", "مسؤول المخزن", "Odoo"),
  S("س-01", "غذائي وموسمي", "طلب Odoo بكود الحالة والصنف والكمية مطابقين", "quality", "auto", "major", "مسؤول الملف", "Odoo"),
  S("س ع-01", "الكل", "احترام الحالة والسرية في التعامل (تقييم المراجع)", "handling", "human", "major", "كل الفريق", "الملاحظات والشكاوى"),
  S("س ع-02", "الكل", "شرح الخدمة والمواعيد للحالة بوضوح (تقييم المراجع)", "handling", "human", "minor", "كل الفريق", "المكالمات"),
  S("ب-02", "الكل", "الرد على الشكوى خلال يومين عمل من تسجيلها على Odoo", "handling", "auto", "major", "مسؤول الشكاوى", "سجل الشكاوى"),
  S("ب-04", "الكل", "أي إيميل اتصنف شكوى ليه تسجيل على Odoo بنفس الكود", "handling", "auto", "major", "مسؤول الشكاوى", "الإيميلات + Odoo"),
];

/** لو المصفوفة فاضية: يحط البنود الأساسية ساريّة من تاريخ سريان الإجراء */
export async function ensureMatrix() {
  if (await prisma.qaItem.count()) return;
  const cfg = await getQaConfig();
  const from = new Date(`${cfg.effectiveDate}T00:00:00Z`);
  await prisma.qaItem.createMany({ data: SEED_ITEMS.map((s, i) => ({ ...s, version: cfg.procVersion, validFrom: from, sort: i })), skipDuplicates: true });
}

export const servicesOf = (it: Pick<QaItem, "service">) => it.service.split(/[،,]/).map((s) => s.trim()).filter(Boolean);

/** البنود اللي بتنطبق على عملية: خدمتها + «الكل»، وساريّة يوم التنفيذ، ومن التنفيذ بس بنود الحكم على الحالة */
export function applicable(items: QaItem[], group: string, executedAt: Date) {
  const t = executedAt.getTime();
  return items.filter((it) => {
    const svc = servicesOf(it);
    if (!svc.includes(group) && !svc.includes("الكل")) return false;
    if (it.level === "execution" && !EXEC_JUDGMENT.includes(it.code)) return false;
    if (it.validFrom.getTime() > t) return false;
    if (it.validTo && it.validTo.getTime() + 864e5 <= t) return false;
    return true;
  }).sort((a, b) => a.sort - b.sort || a.code.localeCompare(b.code));
}
