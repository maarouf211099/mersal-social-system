import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { canSee } from "@/lib/perms";
import { audit } from "@/lib/audit";
import { exportRows, toCSV } from "@/lib/reports";
import { toXlsx } from "@/lib/xlsx";
import { currentMonth, isMonth } from "@/lib/months";

export const dynamic = "force-dynamic";

/** تصدير CSV أو Excel للقراءة فقط — لا يغيّر أي بيانات */
export async function GET(req: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const u = await auth();
  if (!u || u.mustChangePassword) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { kind } = await params;
  const page = ({ cycle: "cycle", cases: "cases", data: "data", closing: "closing", renewal: "renewal", "refund-template": "refunds", "refund-rejected": "refunds", refunds: "refunds", month: "reports", staff: "reports", ops: "reports", compare: "reports" } as Record<string, string>)[kind];
  if (page && !canSee(u, page)) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const p = req.nextUrl.searchParams;
  const m = isMonth(p.get("m")) ? p.get("m")! : currentMonth();
  const f = { staff: p.get("staff") || undefined, svc: p.get("svc") || undefined, dec: p.get("dec") || undefined, gov: p.get("gov") || undefined, nat: p.get("nat") || undefined };
  try {
    const r = await exportRows(kind, m, f, Object.fromEntries(p.entries()));
    const { name, rows, title } = r;
    const sheets = r.sheets ?? [{ name: name.slice(0, 31), rows, title }];
    const xlsx = p.get("format") === "xlsx";
    await audit(u.id, "export", kind, { m, rows: rows.length - 1, format: xlsx ? "xlsx" : "csv", batch: p.get("batch") || undefined });
    if (xlsx) {
      return new NextResponse(new Uint8Array(toXlsx(sheets)), { headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}.xlsx`, "Cache-Control": "no-store" } });
    }
    return new NextResponse(toCSV(rows), { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}.csv` } });
  } catch (e) {
    const msg = (e as Error).message;
    if (msg === "نوع تصدير غير معروف") return NextResponse.json({ error: msg }, { status: 400 });
    console.error("export failed", e);   // تفاصيل القاعدة في اللوج بس — مش للمستخدم
    return NextResponse.json({ error: "التصدير فشل — جرّب تاني أو بلّغ الدعم الفني" }, { status: 500 });
  }
}
