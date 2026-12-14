import "server-only";
import type { Prisma, QaFinding } from "@prisma/client";
import { logAudit } from "../ops";
import { OPEN_FINDING, VERDICT_LABELS } from "./const";

type Tx = Prisma.TransactionClient;

/**
 * اعتماد عملية في العينة: الحكم النهائي = حكم المراجع لو حدده وإلا المقترح، وبعدها بس بتتعمل الملاحظات.
 * - «غير مطابق» ← ملاحظة بخطورة البند · «غير قابل للتحقق» ← قصور توثيق بسيطة
 * - ملاحظة مفتوحة على نفس الحالة والبند ← مفيش جديدة · مغلقة ← جديدة «متكررة»
 * الاعتماد مرة واحدة: لو العملية معتمدة قبل كده بيرجع من غير ما يعمل حاجة (ومفيش ملاحظة بتتكرر).
 */
export async function approveCase(tx: Tx, sampleCaseId: string, userId: string): Promise<{ already: boolean; findings: number; linked: number }> {
  const locked = await tx.qaSampleCase.updateMany({ where: { id: sampleCaseId, approvedAt: null }, data: { approvedAt: new Date(), approvedById: userId } });
  if (!locked.count) return { already: true, findings: 0, linked: 0 };
  const sc = await tx.qaSampleCase.findUniqueOrThrow({ where: { id: sampleCaseId }, include: { results: true } });
  const items = new Map((await tx.qaItem.findMany({ where: { id: { in: sc.results.map((r) => r.itemId) } } })).map((i) => [i.id, i]));
  let findings = 0, linked = 0;
  const now = new Date();
  for (const r of sc.results) {
    const verdict = r.verdict ?? r.proposed;
    if (r.verdict == null && r.proposed != null) await tx.qaResult.update({ where: { id: r.id }, data: { verdict: r.proposed, decidedById: userId, decidedAt: now } });
    if (verdict !== "fail" && verdict !== "nv") continue;
    const it = items.get(r.itemId)!;
    const already = await tx.qaFinding.findUnique({ where: { resultId: r.id } });
    if (already) continue;
    const open = await tx.qaFinding.findFirst({ where: { caseCode: sc.caseCode, itemCode: r.itemCode, status: { in: OPEN_FINDING }, voided: false } });
    if (open) { linked++; continue; }
    const closed = await tx.qaFinding.findFirst({ where: { caseCode: sc.caseCode, itemCode: r.itemCode, status: "closed", voided: false }, orderBy: { closedAt: "desc" } });
    const nv = verdict === "nv";
    const why = r.verdict && r.verdict !== r.proposed ? r.note || r.overrideReason : r.proposedReason;
    const f = await tx.qaFinding.create({ data: {
      caseCode: sc.caseCode, itemCode: r.itemCode, itemRef: [it.ref, it.version && `إصدار ${it.version}`].filter(Boolean).join(" · "),
      description: nv ? `قصور توثيق — ${it.question}: ${why || VERDICT_LABELS.nv}` : `${it.question}: ${why || VERDICT_LABELS.fail}`,
      severity: nv ? "minor" : it.severity, staffId: sc.staffId, lineId: sc.lineId, source: it.level === "execution" ? "match" : "quality",
      sampleId: sc.sampleId, resultId: r.id, repeatOfId: closed?.id ?? null, status: closed ? "recurring" : "new", createdById: userId,
    } });
    await logAudit(tx, userId, "qa_finding_new", sc.caseCode, { no: f.no, item: r.itemCode, severity: f.severity, recurring: !!closed, sample: sc.sampleId });
    findings++;
  }
  await logAudit(tx, userId, "qa_approve", sc.caseCode, { sampleCase: sc.id, sample: sc.sampleId, findings, linked });
  return { already: false, findings, linked };
}

/** الخانات اللي بتتعدل في الملاحظة (وبتتسجل قيمتها القديمة والجديدة) */
export const FINDING_FIELDS: [keyof QaFinding, string][] = [
  ["status", "الحالة"], ["rootCause", "السبب الجذري"], ["corrective", "الإجراء التصحيحي"], ["preventive", "الإجراء الوقائي"], ["ownerId", "المسؤول"],
  ["targetDate", "الموعد المستهدف"], ["rereviewResult", "نتيجة إعادة المراجعة"], ["effectiveness", "الفاعلية"], ["severity", "الخطورة"], ["description", "الوصف"],
];
