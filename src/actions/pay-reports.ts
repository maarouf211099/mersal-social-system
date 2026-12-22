"use server";
import { prisma } from "@/lib/prisma";
import { fail, run, str, type State } from "@/lib/action";
import { logAudit } from "@/lib/ops";
import { isMonth, fmtMonth } from "@/lib/months";
import { readXlsx } from "@/lib/xlsx-read";
import { PAY_KINDS, parseReport, readCsv, type PayKind } from "@/lib/pay-reports";

const kindLabel = (k: string) => PAY_KINDS.find(([x]) => x === k)?.[1] ?? k;

/** رفع تقرير صرف لشهر: بيتحفظ صفوفه زي ما هي، والربط مع المتابعة بيتعمل وقت العرض */
export async function uploadPayReport(_p: State, f: FormData): Promise<State> {
  return run("follow", async (u) => {
    const month = str(f, "month"), kind = str(f, "kind") as PayKind;
    if (!isMonth(month)) fail("اختاري الشهر.");
    if (!PAY_KINDS.some(([k]) => k === kind)) fail("اختاري نوع التقرير.");
    const file = f.get("file");
    if (!(file instanceof File) || !file.size) fail("اختاري ملف التقرير.");
    const fl = file as File;
    if (!/\.(xlsx|csv)$/i.test(fl.name)) fail("الملف لازم يكون Excel (.xlsx) أو CSV — لو .xls افتحيه واحفظيه تاني كـ.xlsx.");
    const buf = Buffer.from(await fl.arrayBuffer());
    let sheet;
    try { sheet = /\.csv$/i.test(fl.name) ? readCsv(buf) : readXlsx(buf); } catch (e) { fail(`الملف ماتقراش: ${(e as Error).message}`); }
    let p;
    try { p = parseReport(sheet!, kind); } catch (e) { fail((e as Error).message); }
    if (!p!.rows.length) fail(`مفيش صفوف فيها ${kind === "financial" ? "رقم قومي" : "كود"} تحت العناوين.`);
    const rows = p!.rows;
    const rep = await prisma.$transaction(async (tx) => {
      const r = await tx.payReport.create({ data: { month, kind, fileName: fl.name.slice(0, 200), rowsCount: rows.length, uploadedById: u.id } });
      for (let i = 0; i < rows.length; i += 1000)
        await tx.payReportRow.createMany({ data: rows.slice(i, i + 1000).map((x) => ({ ...x, reportId: r.id, month, kind })) });
      await logAudit(tx, u.id, "pay_report_upload", month, { kind, file: fl.name, rows: rows.length, paid: rows.filter((x) => x.result === "paid").length });
      return r;
    }, { timeout: 60_000 });
    const paid = rows.filter((x) => x.result === "paid").length, notpaid = rows.filter((x) => x.result === "notpaid").length;
    return `اترفع ${kindLabel(kind)} لشهر ${fmtMonth(month)}: ${rows.length} صف (تم الصرف ${paid} · لم يتم ${notpaid} · موقف تاني ${rows.length - paid - notpaid})`
      + `${p!.badId ? ` · ${p!.badId} رقم مش 14 رقم (غالبًا جواز سفر أو كارت مفوضية — بيتربط برضه لو نفس الرقم متسجل عندنا)` : ""}${p!.skipped ? ` · ${p!.skipped} صف من غير ${kind === "financial" ? "رقم قومي" : "كود"} اتخطى` : ""}.`
      + ` الأعمدة اللي اتقرت: ${p!.cols.join("، ")}. (${rep.id.slice(-6)})`;
  });
}

/** حذف تقرير (عشان يترفع تحديث من الشركة) — المتابعة بترجع زي ما كانت على طول */
export async function deletePayReport(_p: State, f: FormData): Promise<State> {
  return run("follow", async (u) => {
    const id = str(f, "id");
    const rep = await prisma.payReport.findUnique({ where: { id } });
    if (!rep) fail("التقرير مش موجود (يمكن اتمسح).");
    await prisma.$transaction(async (tx) => {
      await tx.payReport.delete({ where: { id } });
      await logAudit(tx, u.id, "pay_report_delete", rep!.month, { kind: rep!.kind, file: rep!.fileName, rows: rep!.rowsCount });
    });
    return `اتمسح ${kindLabel(rep!.kind)} «${rep!.fileName}» لشهر ${fmtMonth(rep!.month)}. تقدري ترفعي النسخة الجديدة.`;
  });
}
