// مراجعة الجودة — قوايم وأسماء (من غير server-only: بتتستخدم في الشاشات كمان)
import type { QaFindingStatus, QaSeverity, QaVerdict } from "@prisma/client";

export const VERDICTS: QaVerdict[] = ["ok", "partial", "fail", "na", "nv"];
export const VERDICT_LABELS: Record<QaVerdict, string> = {
  ok: "مطابق", partial: "مطابق جزئيًا", fail: "غير مطابق", na: "غير منطبق", nv: "غير قابل للتحقق",
};
export const VERDICT_TONE: Record<QaVerdict, string> = { ok: "ok", partial: "warn", fail: "bad", na: "", nv: "info" };

export const SEVERITIES: QaSeverity[] = ["critical", "major", "minor"];
export const SEVERITY_LABELS: Record<QaSeverity, string> = { critical: "حرجة", major: "متوسطة", minor: "بسيطة" };
export const SEV_TONE: Record<QaSeverity, string> = { critical: "bad", major: "warn", minor: "" };

export const FINDING_STATUSES: QaFindingStatus[] = ["new", "analysis", "action_required", "in_progress", "awaiting_rereview", "closed", "recurring"];
export const FINDING_STATUS_LABELS: Record<QaFindingStatus, string> = {
  new: "جديدة", analysis: "قيد التحليل", action_required: "إجراء تصحيحي مطلوب", in_progress: "قيد التنفيذ",
  awaiting_rereview: "في انتظار إعادة المراجعة", closed: "مغلقة", recurring: "متكررة",
};
export const OPEN_FINDING: QaFindingStatus[] = ["new", "analysis", "action_required", "in_progress", "awaiting_rereview", "recurring"];

export const LEVEL_LABELS: Record<string, string> = { execution: "تنفيذ", quality: "جودة الإجراء", handling: "التعامل مع الحالة" };
export const CHECK_LABELS: Record<string, string> = { auto: "آلي", human: "بشري", both: "آلي + بشري" };
export const SOURCE_LABELS: Record<string, string> = { match: "مطابقة", quality: "جودة", manual: "يدوي", refund: "استرداد" };
export const REASON_LABELS: Record<string, string> = {
  complaint: "عليها شكوى", high_risk: "عالية المخاطر", prior: "عليها ملاحظات سابقة", min_staff: "حد أدنى للموظف", random: "عشوائي",
};
export const GROUPS = ["كفالة", "كارت", "حفاضات", "عيني", "غذائي وموسمي"] as const;
/** بنود التنفيذ اللي بتدخل المراجعة (محتاجة حكم على الحالة) — الباقي (ت-01…ت-08) في المطابقة الآلية */
export const EXEC_JUDGMENT = ["ك-09", "ص-08", "ع-07", "ر-03"];

/** نسبة الالتزام = (مطابق + ½ جزئي) ÷ (مطابق + جزئي + غير مطابق) — غير منطبق وغير قابل للتحقق برا المقام */
export type Tally = { ok: number; partial: number; fail: number; na: number; nv: number; total: number };
export const emptyTally = (): Tally => ({ ok: 0, partial: 0, fail: 0, na: 0, nv: 0, total: 0 });
export function addTo(t: Tally, v: QaVerdict | null | undefined) { if (!v) return t; t[v]++; t.total++; return t; }
export function compliance(t: Pick<Tally, "ok" | "partial" | "fail">): number | null {
  const d = t.ok + t.partial + t.fail;
  return d ? (t.ok + t.partial / 2) / d : null;
}
export const pctOf = (x: number | null) => (x == null ? "—" : `${Math.round(x * 1000) / 10}%`);
