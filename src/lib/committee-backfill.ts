import { prisma } from "./prisma";
import { logAudit } from "./ops";
import { nextDecisionNo } from "./decision-no";
import { renewCandidates } from "./renew";

const KEY = "committee_exclude_backfill_v1";

/**
 * مرة واحدة: قرارات اللجنة اللي اتأكدت قبل كده وفيها «استبعاد» — الاستبعاد اتطبّق بس ماكانش بيتسجل كقرار في السيستم
 * (قرار استبعاد بس = الحالة من غير أي قرار في ملفها، وقرار صرف + استبعاد = الصرف بس اللي بيبان).
 * دلوقتي كل استبعاد بيبقى سطر «استبعاد» في القرار (من غير استحقاقات): بيتضاف لقرار السيستم لو موجود، أو بيتعمل قرار استبعاد.
 */
export async function backfillCommitteeExclusions() {
  if (await prisma.setting.findUnique({ where: { key: KEY } })) return;
  const exs = await prisma.serviceExclusion.findMany({ where: { committeeRef: { gt: 0 } }, orderBy: { createdAt: "asc" } });
  const byRef = new Map<number, typeof exs>();
  for (const x of exs) byRef.set(x.committeeRef!, [...(byRef.get(x.committeeRef!) ?? []), x]);
  let created = 0, added = 0;
  for (const [ref, list] of byRef) {
    const cd = await prisma.committeeDecision.findUnique({ where: { committeeRef: ref } });
    if (!cd || !cd.decisionDate) continue;
    const why = `استبعاد بقرار لجنة #${ref}`;
    const line = (x: (typeof list)[number]) => ({
      caseCode: x.caseCode, serviceId: x.serviceId, amount: 0, months: 0, startMonth: x.fromMonth, endMonth: x.fromMonth,
      note: x.reason, mismatchNote: `استبعاد من ${x.fromMonth}`, status: "withdrawn" as const, stoppedAt: x.createdAt, stoppedById: x.createdById, stopReason: [why, x.reason].filter(Boolean).join(" — "),
    });
    await prisma.$transaction(async (tx) => {
      const d = cd.decisionId ? await tx.decision.findUnique({ where: { id: cd.decisionId }, include: { lines: { select: { serviceId: true, status: true } } } }) : null;
      if (d) {
        const miss = list.filter((x) => !d.lines.some((l) => l.serviceId === x.serviceId && l.status === "withdrawn"));
        for (const x of miss) await tx.decisionLine.create({ data: { ...line(x), decisionId: d.id } });
        if (miss.length) { added += miss.length; await logAudit(tx, null, "committee_exclude_backfill", cd.caseCode, { ref, decision: d.no, lines: miss.length }); }
        return;
      }
      const no = await nextDecisionNo();
      const nd = await tx.decision.create({ data: {
        no, caseCode: cd.caseCode, issueDate: cd.decisionDate!, text: cd.decisionText, createdById: cd.confirmedById ?? list[0].createdById,
        status: "withdrawn", stopReason: why, stoppedAt: cd.confirmedAt ?? new Date(), stoppedById: cd.confirmedById,
        lines: { create: list.map(line) },
      } });
      await tx.committeeDecision.update({ where: { id: cd.id }, data: { decisionId: nd.id } });
      created++;
      await logAudit(tx, null, "committee_exclude_backfill", cd.caseCode, { ref, decision: no, lines: list.length });
    });
  }
  await prisma.setting.create({ data: { key: KEY, value: { created, added, at: new Date().toISOString() } } });
  console.log(`[committee-backfill] قرارات استبعاد اتسجلت: ${created} جديد · ${added} سطر اتضاف`);
}

const RENEW_KEY = "committee_renew_backfill_v1";
/** مرة واحدة: قرارات لجنة اتأكدت وهي تجديد لقرار قديم بنفس الخدمة (اتبعت للتجديد / خلص) — ماكانتش بتتربط بيه
 *  فالقديم كان بيفضل في «التجديد» مستني. دلوقتي بيتربط ويبقى «تم التجديد» (زي التأكيد الجديد بالظبط). */
export async function backfillCommitteeRenewals() {
  if (await prisma.setting.findUnique({ where: { key: RENEW_KEY } })) return;
  const cds = await prisma.committeeDecision.findMany({ where: { status: "confirmed", decisionId: { not: null } }, select: { committeeRef: true, caseCode: true, decisionId: true, confirmedById: true } });
  let linked = 0;
  for (const cd of cds) {
    const d = await prisma.decision.findUnique({ where: { id: cd.decisionId! }, include: { lines: { where: { status: { not: "withdrawn" } }, select: { serviceId: true, startMonth: true } } } });
    if (!d || d.renewOfId || !d.lines.length) continue;
    const start = d.lines.map((l) => l.startMonth).sort()[0];
    const hit = (await renewCandidates(prisma, d.caseCode, [...new Set(d.lines.map((l) => l.serviceId))], start, d.id))[0];
    if (!hit) continue;
    await prisma.$transaction(async (tx) => {
      await tx.decision.update({ where: { id: d.id }, data: { renewOfId: hit.decision.id } });
      const done = await tx.decision.updateMany({ where: { id: hit.decision.id, renewalStatus: { in: ["none", "sent"] } }, data: { renewalStatus: "renewed", renewalAt: new Date(), renewalById: cd.confirmedById, renewalNote: `قرار لجنة #${cd.committeeRef} · ${d.no}` } });
      if (done.count) await logAudit(tx, null, "decision_renewed", d.caseCode, { no: d.no, old: hit.decision.no, via: `قرار لجنة #${cd.committeeRef} (ربط بأثر رجعي)` });
    });
    linked++;
  }
  await prisma.setting.create({ data: { key: RENEW_KEY, value: { linked, at: new Date().toISOString() } } });
  console.log(`[committee-backfill] قرارات لجنة اتربطت بالقرار اللي جددته: ${linked}`);
}
