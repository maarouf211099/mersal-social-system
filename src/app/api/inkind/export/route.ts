import { NextResponse, type NextRequest } from "next/server";
import type { Prisma } from "@prisma/client";
import { auth } from "@/lib/auth";
import { canSee } from "@/lib/perms";
import { audit } from "@/lib/audit";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/lib/settings";
import { inkindReport, itemInclude, itemWhere, decisionState, REPORT_HEADS, reportCells, type ItemRow } from "@/lib/inkind";
import { ACTION_LABELS, SOURCE_LABELS, STATUS_LABELS, stageLabel, DON_LABELS, PUR_LABELS } from "@/lib/inkind-const";
import { userNames } from "@/lib/users";
import { toXlsx, type Sheet } from "@/lib/xlsx";
import { fmtMonth } from "@/lib/months";

export const dynamic = "force-dynamic";

const d = (x: Date | null | undefined) => (x ? x.toISOString().slice(0, 10) : "");
const ITEM_HEADS = ["رقم البند", "الكود", "الاسم", "كود مسجل", "المصدر", "نوع الخدمة", "الصنف", "التفاصيل", "الكمية", "رقم القرار", "نص القرار", "بداية القرار", "نهاية القرار", "موقف القرار",
  "الدورة الحالية", "المرحلة الحالية", "حالة التنفيذ", "بداية مدة التخصيص", "تاريخ التخصيص", "المتبرع", "استلام التبرع وتوجيهه للحركة", "تحويل للشراء", "تحويل تلقائي",
  "طلب الشراء", "رقم طلب الشراء", "استلام الطلب وإرساله للحركة", "تاريخ الاستلام", "التكلفة", "سبب الإلغاء", "تاريخ التسجيل"];

function itemRows(items: (ItemRow & { decision: ItemRow["decision"] & { inKind?: { status: "open" | "received" | "cancelled" }[] } | null })[], known: Set<string>) {
  return items.map((i) => [i.no, i.caseCode, i.caseName, known.has(i.caseCode) ? "نعم" : "لا", i.noDecision ? "طلب بدون قرار" : "قرار", i.category, i.item, i.details, i.qty,
    i.decision?.no ?? "", i.decision?.text ?? "", i.line ? fmtMonth(i.line.startMonth) : "", i.line ? fmtMonth(i.line.endMonth) : "", i.decision?.inKind ? decisionState(i.decision.inKind) : "",
    SOURCE_LABELS[i.source], stageLabel(i), STATUS_LABELS[i.status], d(i.startedAt), d(i.allocAt), i.donor, d(i.donDispAt), d(i.toPurchaseAt), i.autoPurchase ? "نعم" : "",
    d(i.orderAt), i.purchaseRef, d(i.purDispAt), d(i.receivedAt), Number(i.cost) || "", i.cancelReason, d(i.createdAt)]);
}

/** تصدير العيني (Excel): الماستر / قوائم التبرعات والشراء / التقرير التفصيلي (كل الجداول + كل البنود + السجل) */
export async function GET(req: NextRequest) {
  const u = await auth();
  if (!u || u.mustChangePassword) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!canSee(u, "inkind")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const p = Object.fromEntries(req.nextUrl.searchParams.entries());
  const view = p.view || "master";
  const st = await getSettings();
  const T = "مؤسسة مرسال · الإدارة الاجتماعية — العيني";
  const sheets: Sheet[] = [];
  const inc = { ...itemInclude, decision: { select: { no: true, text: true, issueDate: true, status: true, inKind: { select: { status: true } } } } } satisfies Prisma.InKindItemInclude;
  let name = "العيني";
  if (view === "report") {
    const R = await inkindReport({ cat: p.cat, src: p.src, dec: p.dec, st: p.st, from: p.from, to: p.to, q: p.q });
    const full = await prisma.inKindItem.findMany({ where: { id: { in: R.items.map((i) => i.id) } }, include: inc, orderBy: [{ caseCode: "asc" }, { no: "asc" }] });
    const known = new Set((await prisma.case.findMany({ where: { code: { in: [...new Set(full.map((i) => i.caseCode))] } }, select: { code: true } })).map((c) => c.code));
    const names = await userNames();
    const events = await prisma.inKindEvent.findMany({ where: { itemId: { in: full.map((i) => i.id) } }, orderBy: { createdAt: "asc" } });
    const noOf = new Map(full.map((i) => [i.id, i]));
    const period = p.from || p.to ? ` · ${p.from || "…"} ← ${p.to || "…"}` : "";
    sheets.push({ name: "الملخص", title: `${T} · ملخص${period}`, rows: [["البيان", "القيمة"],
      ["إجمالي المخطط (كمية)", R.T.qty], ["عدد البنود", R.T.items], ["المتوفر", R.T.available], ["اتسلم بالتبرع", R.T.byDonation], ["اتسلم بالشراء", R.T.byPurchase],
      ["إجمالي المسلّم", R.T.received], ["في تخصيص التبرعات", R.T.inDonation], ["في الشراء", R.T.inPurchase], ["المتبقي", R.T.remaining], ["ملغي", R.T.cancelled],
      ["حالات بقرارات عينية", R.decCases], ["طلبات بدون قرار", R.manual], ["اتحول للشراء تلقائي", R.autoMoved], ["إجمالي التكلفة", Math.round(R.T.cost * 100) / 100]] });
    sheets.push({ name: "حسب نوع الخدمة", title: `${T} · حسب نوع الخدمة${period}`, rows: [["نوع الخدمة", ...REPORT_HEADS], ...R.byCat.map((r) => [r.label, ...reportCells(r)])] });
    sheets.push({ name: "حسب الصنف", title: `${T} · حسب الصنف (كل خدمة وتكلفتها)${period}`, rows: [["الصنف", "نوع الخدمة", ...REPORT_HEADS], ...R.byItem.map((r) => [r.label, r.sub ?? "", ...reportCells(r)])] });
    sheets.push({ name: "حسب الحالة", title: `${T} · المتبقي لكل حالة${period}`, rows: [["الكود", "الاسم", ...REPORT_HEADS], ...R.byCase.map((r) => [r.label, r.sub ?? "", ...reportCells(r)])] });
    sheets.push({ name: "المسلم حسب الشهر", title: `${T} · المسلّم حسب شهر الاستلام`, rows: [["الشهر", "بنود", "الكمية", "بالتبرع", "بالشراء", "التكلفة", "متوسط أيام التنفيذ"], ...R.byMonth.map((r) => [fmtMonth(r.key), r.items, r.received, r.byDonation, r.byPurchase, Math.round(r.cost * 100) / 100, r.days ?? ""])] });
    sheets.push({ name: "كل البنود", title: `${T} · كل البنود${period} · ${full.length}`, rows: [ITEM_HEADS, ...itemRows(full, known)] });
    sheets.push({ name: "سجل الحركات", title: `${T} · سجل الحركات`, rows: [["رقم البند", "الكود", "الصنف", "التاريخ", "الحركة", "الدورة", "المرحلة بعدها", "التفاصيل", "بيانات", "بواسطة", "وقت التسجيل"],
      ...events.map((e) => { const i = noOf.get(e.itemId)!; return [i.no, i.caseCode, i.item, d(e.date), ACTION_LABELS[e.action] ?? e.action, SOURCE_LABELS[e.source], ((e.source === "purchase" ? PUR_LABELS : DON_LABELS) as Record<string, string>)[e.stage] ?? e.stage, e.note, e.data ? JSON.stringify(e.data) : "", e.userId ? names.name(e.userId) : "تلقائي", e.createdAt.toISOString().replace("T", " ").slice(0, 16)]; })] });
    name = "تقرير-العيني";
  } else {
    const src = view === "donation" || view === "purchase" ? view : undefined;
    const stage = p.stage;
    const where: Prisma.InKindItemWhereInput = { AND: [itemWhere({ q: p.q, cat: p.cat, dec: p.dec, late: p.late, src: src ?? p.src, st: src ? undefined : p.st }, st.inkindDays),
      ...(src && stage ? [stage === "received" ? { status: "received" as const } : { status: "open" as const, [src === "donation" ? "donStage" : "purStage"]: stage }] : [])] };
    const items = await prisma.inKindItem.findMany({ where, include: inc, orderBy: [{ caseCode: "asc" }, { no: "asc" }] });
    const known = new Set((await prisma.case.findMany({ where: { code: { in: [...new Set(items.map((i) => i.caseCode))] } }, select: { code: true } })).map((c) => c.code));
    const label = src ? (src === "donation" ? "تخصيص التبرعات" : "الشراء") + (stage ? ` · ${stageLabel({ source: src, donStage: stage, purStage: stage, status: stage === "received" ? "received" : "open" }, true)}` : "") : "الماستر";
    sheets.push({ name: label.slice(0, 31), title: `${T} · ${label} · ${items.length} بند`, rows: [ITEM_HEADS, ...itemRows(items, known)] });
    name = `العيني-${label.replace(/\s*·\s*/g, "-").replace(/\s+/g, "-")}`;
  }
  await audit(u.id, "export", "inkind", { view, rows: sheets.reduce((a, s) => a + s.rows.length - 1, 0), format: "xlsx" });
  return new NextResponse(new Uint8Array(toXlsx(sheets)), { headers: {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}.xlsx`, "Cache-Control": "no-store" } });
}
