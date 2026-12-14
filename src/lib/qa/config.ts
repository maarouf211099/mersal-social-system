import "server-only";
import { prisma } from "../prisma";
import { addMonths } from "../months";

/** إعدادات مراجعة الجودة (المدير بس) — Setting «qa_cfg» */
export type QaConfig = {
  effectiveDate: string; // تاريخ سريان الإجراء
  procVersion: string; // إصدار الإجراء الحالي
  cycleStartDay: number; // بداية دورة القرارات (19)
  permitDay: number; // يوم إذن الصرف (20)
  batchDay: number; // يوم إرسال الدفعة (22)
  /** إذن الصرف والدفعة بتوع شهر الاستحقاق بيتعملوا في الشهر اللي قبله (-1) ولا نفس الشهر (0) */
  batchMonthOffset: number;
  responseDays: number; // مدة الرد على الشكوى (أيام عمل)
  weekend: number[]; // أيام الإجازة (0=الأحد … 5=الجمعة 6=السبت)
  sampleSize: number;
  minPerStaff: number;
  highRiskPct: number; // ~30%
  priorPct: number; // ~20%
};
export const DEFAULT_QA: QaConfig = {
  effectiveDate: "2026-10-01", procVersion: "1", cycleStartDay: 19, permitDay: 20, batchDay: 22, batchMonthOffset: -1,
  responseDays: 2, weekend: [5, 6], sampleSize: 30, minPerStaff: 2, highRiskPct: 30, priorPct: 20,
};
export const WEEK_DAYS = ["الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"];

export async function getQaConfig(): Promise<QaConfig> {
  const r = await prisma.setting.findUnique({ where: { key: "qa_cfg" } });
  const v = (r?.value ?? {}) as Partial<QaConfig>;
  return { ...DEFAULT_QA, ...v, weekend: Array.isArray(v.weekend) ? v.weekend : DEFAULT_QA.weekend };
}

/**
 * تقويم الشهر (اللي مالوش مصدر آلي لسه): تاريخ إيميل إذن الصرف لكل خدمة، و«التأخير من الحسابات».
 * لما Microsoft 365 يتربط، التاريخ بييجي من الإيميل نفسه بدل ما يتكتب.
 */
export type QaMonth = { permit: Record<string, string>; accountsDelay: boolean; note: string };
export async function getQaMonth(m: string): Promise<QaMonth> {
  const r = await prisma.setting.findUnique({ where: { key: `qa_month:${m}` } });
  const v = (r?.value ?? {}) as Partial<QaMonth>;
  return { permit: v.permit ?? {}, accountsDelay: !!v.accountsDelay, note: v.note ?? "" };
}

/** مصادر لسه مش مربوطة — البنود اللي محتاجاها بتظهر للمراجع من غير حكم مقترح (مش «غير قابل للتحقق» على الموظف) */
export const integrations = () => ({
  odoo: !!(process.env.ODOO_URL && process.env.ODOO_API_KEY),
  m365: !!(process.env.M365_TENANT_ID && process.env.M365_CLIENT_ID && process.env.M365_CLIENT_SECRET),
});

/** الشهر اللي فيه إذن الصرف/الدفعة بتوع شهر استحقاق */
export const opsMonthOf = (cfg: QaConfig, dueMonth: string) => addMonths(dueMonth, cfg.batchMonthOffset);

/** أيام العمل بين تاريخين (من غير يوم البداية) */
export function workingDaysBetween(a: Date, b: Date, weekend: number[]) {
  let n = 0;
  const d = new Date(Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate()));
  const end = Date.UTC(b.getUTCFullYear(), b.getUTCMonth(), b.getUTCDate());
  while (d.getTime() < end) { d.setUTCDate(d.getUTCDate() + 1); if (!weekend.includes(d.getUTCDay())) n++; }
  return n;
}
