// تجهيز النظام: الخدمات وأنواع العمليات والإعدادات (لو مش موجودة) وحساب المدير الأول (لو مفيش مستخدمين)
// آمن يتشغل أكتر من مرة — مابيعدّلش أي حاجة موجودة
import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

const SERVICES = [
  { name: "كفالة شهرية", kind: "financial", cycle: "monthly", needsFollow: true },
  { name: "بدل حفاضات", kind: "financial", cycle: "monthly", needsFollow: true },
  { name: "كارت كازيون (الكارت الغذائي)", kind: "card", cycle: "monthly", needsFollow: true },
  { name: "مساعدة عينية", kind: "in_kind", cycle: "once", needsFollow: true },
  { name: "أثاث", kind: "in_kind", cycle: "once", needsFollow: true },
  { name: "أجهزة كهربائية", kind: "in_kind", cycle: "once", needsFollow: true },
  { name: "مساعدات غذائية", kind: "in_kind", cycle: "once", needsFollow: true },
  { name: "تبرعات عينية", kind: "in_kind", cycle: "once", needsFollow: true },
  { name: "معرض الملابس", kind: "in_kind", cycle: "once", needsFollow: true },
  { name: "مساعدة موسمية", kind: "in_kind", cycle: "once", needsFollow: true },
  { name: "حفاضات (عيني)", kind: "in_kind", cycle: "monthly", needsFollow: true },
  { name: "فوط صحية", kind: "in_kind", cycle: "monthly", needsFollow: true },
  { name: "سكن / دار رعاية", kind: "service", cycle: "coverage", needsFollow: true },
  { name: "التكفل بالعلاج الدوائي والفحوصات", kind: "service", cycle: "coverage", needsFollow: true },
  { name: "متابعة / إعادة بحث / مناقشة", kind: "service", cycle: "once", needsFollow: true },
];

// كتالوج العمليات من النظام السابق (الاسم، الفريق، الوزن، النطاق) + العمليات التلقائية
const OP_TYPES = [{"name": "سحب القرارات الإدارية وتسكينها", "team": "ملف الحفاضات", "weight": 1.0, "scope": "case", "auto": false}, {"name": "التنسيق مع فريق التواصل لتوزيع مهام إبلاغ الحالات بالقرارات", "team": "ملف الحفاضات", "weight": 2.0, "scope": "general", "auto": false}, {"name": "متابعة دورية لشيت القرارات", "team": "ملف الحفاضات", "weight": 1.0, "scope": "case", "auto": false}, {"name": "استلام حالات تحتاج الي خدمة حفاضات من المتابعة", "team": "ملف الحفاضات", "weight": 1.0, "scope": "case", "auto": false}, {"name": "تسجيل الحالات المنتهي قراراتها في شيت اعادة بحث او مناقشة", "team": "ملف الحفاضات", "weight": 1.0, "scope": "case", "auto": false}, {"name": "تنسيق مع إدارة PR", "team": "ملف العيني", "weight": 2.0, "scope": "general", "auto": false}, {"name": "استلام تحويلات اودو", "team": "ملف العيني", "weight": 1.0, "scope": "general", "auto": false}, {"name": "متابعة طلبات صرف", "team": "ملف العيني", "weight": 2.0, "scope": "general", "auto": false}, {"name": "متابعة طلبات شراء", "team": "ملف العيني", "weight": 2.0, "scope": "general", "auto": false}, {"name": "تجهيز حالات شراء", "team": "ملف العيني", "weight": 1.0, "scope": "case", "auto": false}, {"name": "عمل طلب شراء", "team": "ملف العيني", "weight": 1.0, "scope": "case", "auto": false}, {"name": "تجهيز طلب تشغيل", "team": "ملف العيني", "weight": 1.0, "scope": "case", "auto": false}, {"name": "عمل طلب صرف", "team": "ملف العيني", "weight": 1.0, "scope": "case", "auto": false}, {"name": "تنسيق مع ادارة الحركة عينية", "team": "ملف العيني", "weight": 1.0, "scope": "general", "auto": false}, {"name": "تنسيق مع ادارة المشتريات", "team": "ملف العيني", "weight": 1.0, "scope": "general", "auto": false}, {"name": "تسليم كروت كازيون", "team": "ملف العيني", "weight": 0.2, "scope": "case", "auto": false}, {"name": "تسليم اثاث", "team": "ملف العيني", "weight": 1.0, "scope": "case", "auto": false}, {"name": "تسليم مساعدات غذائية", "team": "ملف العيني", "weight": 1.0, "scope": "case", "auto": false}, {"name": "مراجعة تسليمات كروت وتوثيقها بالشيت", "team": "ملف العيني", "weight": 0.2, "scope": "case", "auto": false}, {"name": "مراجعة تسليمات اثاث وتوثيقها بالشيت", "team": "ملف العيني", "weight": 1.0, "scope": "case", "auto": false}, {"name": "مراجعة تسليمات مساعدات غذائية وتوثيقها بالشيت", "team": "ملف العيني", "weight": 0.2, "scope": "case", "auto": false}, {"name": "مراجعة استردادات كروت", "team": "ملف العيني", "weight": 1.0, "scope": "case", "auto": false}, {"name": "تنسيق مع ادارة المخزن", "team": "ملف العيني", "weight": 1.0, "scope": "general", "auto": false}, {"name": "تسليم مساعدة عينية", "team": "ملف العيني", "weight": 1.0, "scope": "case", "auto": false}, {"name": "مراجعة تسليمات مساعدات عينية وتوثيقها بالشيت", "team": "ملف العيني", "weight": 0.2, "scope": "case", "auto": false}, {"name": "متابعة جروب التبرعات", "team": "ملف العيني", "weight": 1.0, "scope": "general", "auto": false}, {"name": "طباعة ايصالات اودو", "team": "ملف العيني", "weight": 2.0, "scope": "general", "auto": false}, {"name": "اضافة اسعار منتجات عينية بالشيت", "team": "ملف العيني", "weight": 1.0, "scope": "general", "auto": false}, {"name": "استلام تبرع عيني من الحركة وادراجه للادارة", "team": "ملف العيني", "weight": 1.0, "scope": "general", "auto": false}, {"name": "استلام طلب شراء من الحركة وادراجه للادارة", "team": "ملف العيني", "weight": 1.0, "scope": "general", "auto": false}, {"name": "مراجعة دورية لشيت الكروت الغذائية", "team": "ملف العيني", "weight": 0.1, "scope": "general", "auto": false}, {"name": "مراجعة حالات المالي", "team": "ملف المالي", "weight": 0.2, "scope": "case", "auto": false}, {"name": "تسليم مساعدات مالية", "team": "ملف المالي", "weight": 0.2, "scope": "case", "auto": false}, {"name": "تنفيذ قرار مالي طارئ", "team": "ملف المالي", "weight": 2.0, "scope": "case", "auto": false}, {"name": "التنسيق مع ادارة الحسابات", "team": "ملف المالي", "weight": 2.0, "scope": "general", "auto": false}, {"name": "تجهيز ايصالات المندوب", "team": "ملف المالي", "weight": 1.0, "scope": "general", "auto": false}, {"name": "تجهيز طلب تشغيل بحالات المندوب", "team": "ملف المالي", "weight": 1.0, "scope": "general", "auto": false}, {"name": "مراجعة استردادات مالية", "team": "ملف المالي", "weight": 2.0, "scope": "general", "auto": false}, {"name": "تنسيق مع ادارة الحركة مالية", "team": "ملف المالي", "weight": 2.0, "scope": "general", "auto": false}, {"name": "عمل اذن صرف", "team": "ملف المالي", "weight": 1.0, "scope": "general", "auto": false}, {"name": "مراجعة قبل ارسال طلب التشغيل", "team": "عام", "weight": 2.0, "scope": "general", "auto": false}, {"name": "مراجعة قبل انشاء طلب الشراء", "team": "عام", "weight": 2.0, "scope": "general", "auto": false}, {"name": "تجهيز الشيت الشهري للمتابعات الشهرية", "team": "عام", "weight": 2.0, "scope": "general", "auto": false}, {"name": "مكالمات معرض الملابس", "team": "ملف التواصل", "weight": 1.0, "scope": "case", "auto": false}, {"name": "ارسال الحالة للمناقشة او البحث لخدمة جديدة", "team": "ملف التواصل", "weight": 1.0, "scope": "case", "auto": false}, {"name": "استلام والرد علي استفسارات السيكوانس", "team": "ملف التواصل", "weight": 1.0, "scope": "case", "auto": false}, {"name": "مكالمة متابعة صرف", "team": "ملف التواصل", "weight": 1.0, "scope": "case", "auto": false}, {"name": "مكالمة تاكيد بيانات", "team": "ملف التواصل", "weight": 2.0, "scope": "case", "auto": false}, {"name": "مكالمة متابعة استرداد", "team": "ملف التواصل", "weight": 2.0, "scope": "case", "auto": false}, {"name": "استقبال حالة استفسار + تسليم فوط صحية", "team": "ملف التواصل", "weight": 2.0, "scope": "case", "auto": false}, {"name": "استقبال حالة استفسار", "team": "ملف التواصل", "weight": 2.0, "scope": "case", "auto": false}, {"name": "استقبال حالة استلام فوط", "team": "ملف التواصل", "weight": 2.0, "scope": "case", "auto": false}, {"name": "تعليقات سيستم", "team": "ملف التواصل", "weight": 0.5, "scope": "case", "auto": false}, {"name": "اضافة وتجهيز تعليقات", "team": "ملف التواصل", "weight": 5.0, "scope": "general", "auto": false}, {"name": "رد علي ايميل", "team": "ملف التواصل", "weight": 1.0, "scope": "case", "auto": false}, {"name": "ارسال ايميل", "team": "ملف التواصل", "weight": 1.0, "scope": "case", "auto": false}, {"name": "الرد على الشكاوى عبر نظام أودو", "team": "ملف التواصل", "weight": 2.0, "scope": "case", "auto": false}, {"name": "رد علي ايميل + مكالمة", "team": "ملف التواصل", "weight": 2.0, "scope": "case", "auto": false}, {"name": "تسجيل بفورم المتابعة", "team": "ملف التواصل", "weight": 1.0, "scope": "general", "auto": false}, {"name": "تسجيل بفورم غلق", "team": "ملف التواصل", "weight": 1.0, "scope": "case", "auto": false}, {"name": "استلام بيانات الحالات", "team": "ملف التواصل", "weight": 0.5, "scope": "general", "auto": false}, {"name": "مكالمات متابعة خدمة اثاث", "team": "ملف التواصل", "weight": 1.0, "scope": "case", "auto": false}, {"name": "ارسال رسائل نصية للحالات", "team": "ملف التواصل", "weight": 0.2, "scope": "case", "auto": false}, {"name": "التواصل مع ادارة it", "team": "ملف التواصل", "weight": 2.0, "scope": "general", "auto": false}, {"name": "التواصل مع ادارة اللجنة", "team": "ملف التواصل", "weight": 2.0, "scope": "general", "auto": false}, {"name": "تقارير", "team": "ملف التواصل", "weight": 2.0, "scope": "general", "auto": false}, {"name": "تسليمات معرض الملابس", "team": "ملف التواصل", "weight": 1.0, "scope": "case", "auto": false}, {"name": "التواصل مع الجودة", "team": "ملف التواصل", "weight": 2.0, "scope": "general", "auto": false}, {"name": "التواصل مع ادارة المتابعة", "team": "ملف التواصل", "weight": 2.0, "scope": "general", "auto": false}, {"name": "التنسيق مع الفروع للتسليمات", "team": "ملف التواصل", "weight": 2.0, "scope": "general", "auto": false}, {"name": "مكالمات استلام الكاش المعادي", "team": "ملف التواصل", "weight": 1.0, "scope": "case", "auto": false}, {"name": "إرسال ضمن دفعة الصرف", "team": "ملف المالي", "weight": 0.2, "scope": "case", "auto": true}, {"name": "تسجيل تحويل مالي", "team": "ملف المالي", "weight": 0.2, "scope": "case", "auto": true}, {"name": "تسجيل استرداد", "team": "ملف المالي", "weight": 1.0, "scope": "case", "auto": true}, {"name": "تسجيل قرار", "team": "ملف الحفاضات", "weight": 1.0, "scope": "case", "auto": true}, {"name": "تحديث بيانات حالة", "team": "عام", "weight": 0.5, "scope": "case", "auto": true}, {"name": "معالجة عدم صرف", "team": "ملف المالي", "weight": 1.0, "scope": "case", "auto": true}, {"name": "توليد استحقاقات الشهر", "team": "عام", "weight": 1.0, "scope": "general", "auto": true}, {"name": "إغلاق قرار", "team": "عام", "weight": 0.2, "scope": "case", "auto": true}, {"name": "مهمة يدوية", "team": "عام", "weight": 1, "scope": "general", "auto": true}];

OP_TYPES.push(
  { name: "تنفيذ خدمة", team: "عام", weight: 1, scope: "case", auto: true },
  { name: "إعادة إرسال كارت", team: "ملف العيني", weight: 0.2, scope: "case", auto: true },
  { name: "تصحيح بيانات مالية", team: "ملف المالي", weight: 0.5, scope: "case", auto: true },
  { name: "تأجيل صرف للشهر القادم", team: "عام", weight: 0.2, scope: "case", auto: true },
  { name: "عدم تسليم هذا الشهر", team: "عام", weight: 0.2, scope: "case", auto: true },
  // العيني (مستقل عن دورة الصرف)
  { name: "تسجيل طلب عيني", team: "ملف العيني", weight: 1, scope: "general", auto: false },
  { name: "تخصيص تبرع عيني", team: "ملف العيني", weight: 1, scope: "case", auto: true },
  { name: "توجيه تبرع عيني للحالة مع الحركة", team: "ملف العيني", weight: 1, scope: "case", auto: true },
  { name: "تأكيد استلام خدمة عينية", team: "ملف العيني", weight: 0.5, scope: "case", auto: true },
  { name: "استلام طلب شراء وإرساله للحركة", team: "ملف العيني", weight: 1, scope: "case", auto: true },
);

let i = 0;
for (const s of SERVICES) await prisma.service.upsert({ where: { name: s.name }, create: { ...s, sort: (i += 10) }, update: {} });
i = 0;
// العمليات اليدوية «عامة» ما عدا اللي فيها «تسليم»
for (const o of OP_TYPES) {
  const scope = o.auto ? o.scope : o.name.includes("تسليم") ? "case" : "general";
  await prisma.opType.upsert({ where: { name: o.name }, create: { ...o, scope, sort: (i += 10) }, update: {} });
}
await prisma.setting.upsert({ where: { key: "main" }, create: { key: "main", value: {} }, update: {} });
console.log(`✓ الخدمات: ${SERVICES.length} · أنواع العمليات: ${OP_TYPES.length}`);

if ((await prisma.user.count()) === 0) {
  const email = (process.env.DEFAULT_ADMIN_EMAIL || "").trim().toLowerCase();
  const pw = process.env.DEFAULT_ADMIN_PASSWORD || "";
  if (!email || pw.length < 10) {
    console.error("✗ حط DEFAULT_ADMIN_EMAIL و DEFAULT_ADMIN_PASSWORD (10 حروف على الأقل) في .env");
    process.exit(1);
  }
  const u = await prisma.user.create({
    data: { email, name: process.env.DEFAULT_ADMIN_NAME || "مدير الإدارة الاجتماعية", passwordHash: await bcrypt.hash(pw, 12), role: "admin", mustChangePassword: true },
  });
  console.log(`✓ حساب المدير: ${u.email} (هيطلب تغيير كلمة المرور أول دخول)`);
}
await prisma.$disconnect();
