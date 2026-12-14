import { NextResponse, type NextRequest } from "next/server";
import type { Prisma, QaFindingStatus, QaSeverity } from "@prisma/client";
import { auth } from "@/lib/auth";
import { canSee } from "@/lib/perms";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { toXlsx, type Sheet } from "@/lib/xlsx";
import { addMonths, currentMonth, isMonth, todayISO } from "@/lib/months";
import { FINDING_STATUS_LABELS, OPEN_FINDING, SEVERITY_LABELS, SOURCE_LABELS } from "@/lib/qa/const";
import { compare, type MonthStats } from "@/lib/qa/report";

export const dynamic = "force-dynamic";

const pct = (x: number | null) => (x == null ? "" : Math.round(x * 1000) / 10);

/** تصدير Excel لتقارير مراجعة الجودة (كود الحالة والتواريخ والنتايج بس — مفيش بيانات شخصية) */
export async function GET(req: NextRequest) {
  const u = await auth();
  if (!u || u.mustChangePassword) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!canSee(u, "quality")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const p = req.nextUrl.searchParams;
  const users = new Map((await prisma.user.findMany({ select: { id: true, name: true } })).map((x) => [x.id, x.name]));
  const nm = (id: string | null | undefined) => (id ? users.get(id) ?? "" : "");
  let sheets: Sheet[] = [], name = "";
  if (p.get("kind") === "findings") {
    const st = p.get("status") || "open";
    const today = new Date(`${todayISO()}T00:00:00Z`);
    const where: Prisma.QaFindingWhereInput = {
      ...(st === "open" ? { status: { in: OPEN_FINDING } } : st === "all" ? {} : st === "late" ? { status: { in: OPEN_FINDING }, targetDate: { lt: today } } : st === "objection" ? { objection: { not: "" }, objectionDecision: "" } : { status: st as QaFindingStatus }),
      ...(p.get("sev") ? { severity: p.get("sev") as QaSeverity } : {}), ...(p.get("staff") ? { staffId: p.get("staff")! } : {}), ...(p.get("item") ? { itemCode: p.get("item")! } : {}),
    };
    const rows = await prisma.qaFinding.findMany({ where, orderBy: { no: "asc" } });
    name = `ملاحظات-الجودة-${todayISO()}`;
    sheets = [{ name: "الملاحظات", rows: [
      ["#", "كود الحالة", "البند", "المرجع", "الوصف", "الخطورة", "الحالة", "الموظف", "المصدر", "السبب الجذري", "الإجراء التصحيحي", "الإجراء الوقائي", "المسؤول", "الموعد المستهدف", "نتيجة إعادة المراجعة", "الفاعلية", "اعتراض", "قرار الاعتراض", "اتسجلت", "اتقفلت"],
      ...rows.map((f) => [f.no, f.caseCode, f.itemCode, f.itemRef, f.description, SEVERITY_LABELS[f.severity], f.voided ? "اعتراض مقبول" : FINDING_STATUS_LABELS[f.status], nm(f.staffId), SOURCE_LABELS[f.source] ?? f.source,
        f.rootCause, f.corrective, f.preventive, nm(f.ownerId), f.targetDate ? f.targetDate.toISOString().slice(0, 10) : "", f.rereviewResult, f.effectiveness, f.objection, f.objectionDecision === "accepted" ? "قبول" : f.objectionDecision === "rejected" ? "رفض" : "",
        todayISO(f.createdAt), f.closedAt ? todayISO(f.closedAt) : ""]),
    ] }];
  } else {
    const m = isMonth(p.get("m")) ? p.get("m")! : addMonths(currentMonth(), -1);
    const { cur, prev } = await compare(m);
    const tbl = (rows: MonthStats["byItem"], label: (k: string) => string, head: string) => [[head, "مطابق", "مطابق جزئيًا", "غير مطابق", "غير قابل للتحقق", "غير منطبق", "نسبة الالتزام %"], ...rows.map((r) => [label(r.key), r.ok, r.partial, r.fail, r.nv, r.na, pct(r.rate)])];
    name = `تحليل-الجودة-${m}`;
    sheets = [
      { name: "مقارنة الشهور", title: `مراجعة الجودة — ${m} مقارنة بـ${prev.month}`, rows: [
        ["المؤشر", m, prev.month],
        ["نسبة الالتزام %", pct(cur.rate), pct(prev.rate)], ["غير قابل للتحقق", cur.tally.nv, prev.tally.nv], ["حالات اتعتمدت", cur.cases, prev.cases],
        ["ملاحظات جديدة", cur.findings.created, prev.findings.created], ["اتقفلت", cur.findings.closed, prev.findings.closed], ["متكررة", cur.findings.recurring, prev.findings.recurring], ["متأخرة عن الإغلاق", cur.findings.overdue, prev.findings.overdue],
      ] },
      { name: "لكل موظف", rows: tbl(cur.byStaff, (k) => nm(k) || "—", "الموظف") },
      { name: "لكل خدمة", rows: tbl(cur.byService, (k) => k, "الخدمة") },
      { name: "لكل بند", rows: tbl([...cur.byItem].sort((a, b) => b.fail - a.fail), (k) => k, "البند") },
      { name: "الأسباب الجذرية", rows: [["السبب الجذري", "عدد الملاحظات"], ...cur.causes.map((c) => [c.cause, c.n])] },
    ];
  }
  await audit(u.id, "export", "quality", { kind: p.get("kind") || "report", m: p.get("m") || undefined });
  return new NextResponse(new Uint8Array(toXlsx(sheets)), { headers: {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}.xlsx`, "Cache-Control": "no-store" } });
}
