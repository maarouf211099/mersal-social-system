import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { secretOk } from "@/lib/link-auth";
import { daysSince, dueMonth, cleanLines } from "@/lib/committee";

export const dynamic = "force-dynamic";

/**
 * واجهة المراجعة: كل قرارات اللجنة المسحوبة بحقولها (committee_ref, source_version, pulled_at, confirmed_by, confirmed_at,
 * correction_requested, correction_reason, source_changed_at …) — للمراجعة الداخلية تقيس: اللي اتسحب وما اتأكدش وبقاله كام يوم،
 * واللي عليه طلب تصحيح، واللي اتعدّل في المصدر بعد التأكيد.
 * الدخول: جلسة مدير/مشرف، أو هيدر x-audit-token = AUDIT_API_TOKEN. فلاتر: status, updated_since (ISO), limit (≤ 5000)
 */
export async function GET(req: NextRequest) {
  const token = secretOk(req.headers.get("x-audit-token"), "AUDIT_API_TOKEN");
  if (!token) {
    const u = await auth().catch(() => null);
    if (!u || (u.role !== "admin" && u.role !== "supervisor")) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const sp = req.nextUrl.searchParams;
  const status = sp.get("status");
  const since = sp.get("updated_since");
  const limit = Math.min(5000, Math.max(1, Number(sp.get("limit")) || 1000));
  const rows = await prisma.committeeDecision.findMany({
    where: { ...(status ? { status: status as never } : {}), ...(since && !isNaN(Date.parse(since)) ? { updatedAt: { gte: new Date(since) } } : {}) },
    orderBy: { updatedAt: "desc" }, take: limit,
  });
  const ids = [...new Set(rows.flatMap((r) => [r.confirmedById, r.correctionById, r.responsibleId, r.changeHandledById]).filter(Boolean) as string[])];
  const names = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((u) => [u.id, u.name]));
  const nm = (id: string | null) => (id ? names.get(id) ?? id : null);
  const items = rows.map((r) => ({
    committee_ref: r.committeeRef, case_code: r.caseCode, decision_date: r.decisionDate?.toISOString().slice(0, 10) ?? null,
    committee_type: r.committeeType, status: r.status, lines: cleanLines(r.lines), deleted_in_source: r.deleted,
    source_version: r.sourceVersion, pulled_at: r.pulledAt, first_pulled_at: r.firstPulledAt,
    confirmed_by: nm(r.confirmedById), confirmed_at: r.confirmedAt, confirmed_version: r.confirmedVersion, decision_id: r.decisionId,
    responsible: nm(r.responsibleId),
    correction_requested: r.correctionRequested, correction_reason: r.correctionReason, correction_at: r.correctionAt, correction_by: nm(r.correctionById),
    source_changed_at: r.sourceChangedAt, change_handled_at: r.changeHandledAt, change_handled_by: nm(r.changeHandledById), change_note: r.changeNote,
    due_month: dueMonth(r.decisionDate), days_since_decision: daysSince(r.decisionDate),
    days_pending: r.status === "pending" || r.status === "correction" ? Math.floor((Date.now() - r.firstPulledAt.getTime()) / 864e5) : null,
  }));
  const count = (f: (x: (typeof items)[number]) => boolean) => items.filter(f).length;
  return NextResponse.json({
    ok: true, generated_at: new Date().toISOString(),
    summary: {
      pulled_not_confirmed: count((x) => x.status === "pending" || x.status === "correction"),
      correction_requested: count((x) => x.correction_requested),
      changed_after_confirm: count((x) => x.status === "source_changed"),
    },
    items,
  });
}
