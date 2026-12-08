"use server";

import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { fail, run, str, type State } from "@/lib/action";
import { AUTO_OPS } from "@/lib/constants";
import { applyCaseChanges, applyLineRecv, readCaseFields, readRecvFields } from "@/lib/case-changes";
import { logAudit, logOp } from "@/lib/ops";
import { dupText, findDuplicates } from "@/lib/duplicates";
import { applyLineDates, checkLineDates, readLineDates } from "@/lib/line-dates";
import { can } from "@/lib/perms";

export async function createCase(_p: State, f: FormData): Promise<State> {
  let code = "";
  const r = await run("case", async (u) => {
    code = str(f, "code");
    const data = await readCaseFields(f);
    if (!code) fail("اكتب كود الحالة.");
    if (!data.name) fail("اكتب اسم الحالة.");
    if (await prisma.case.findUnique({ where: { code } })) fail(`الكود ${code} مسجل من قبل. افتح ملف الحالة وعدّل بياناتها.`);
    await prisma.$transaction(async (tx) => {
      await tx.case.create({ data: { code, ...(data as any), createdById: u.id, updatedById: u.id } });
      await logAudit(tx, u.id, "case_created", code, { name: data.name });
    });
    return `تم تسجيل الحالة.${dupText(await findDuplicates(code))}`;
  });
  if (r?.ok) redirect(`/cases/${encodeURIComponent(code)}`);
  return r;
}

export async function updateCase(_p: State, f: FormData): Promise<State> {
  const code = str(f, "code");
  const r = await run("case", async (u) => {
    const data = await readCaseFields(f);
    if (!data.name) fail("اسم الحالة مطلوب.");
    const lineIds = f.getAll("recvLines").map(String).filter(Boolean);
    const own = new Set((await prisma.decisionLine.findMany({ where: { id: { in: lineIds }, caseCode: code }, select: { id: true } })).map((l) => l.id));
    // مدة الخدمة (البداية / النهاية / المدة) — لصلاحية «تسجيل قرار»، بسبب، ومن غير ما تمس الشهور اللي اتصرفت
    const dates: { d: NonNullable<ReturnType<typeof readLineDates>>; l: NonNullable<Awaited<ReturnType<typeof checkLineDates>>> }[] = [];
    for (const id of lineIds) {
      const d = own.has(id) ? readLineDates(f, id) : null;
      const l = d && (await checkLineDates(d));
      if (d && l) {
        if (!can(u, "decision")) fail("تعديل مدة القرار محتاج صلاحية «تسجيل القرارات».");
        dates.push({ d, l });
      }
    }
    const n = await prisma.$transaction(async (tx) => {
      let n = await applyCaseChanges(tx, code, data, u.id, "تعديل بيانات");
      for (const id of lineIds) if (own.has(id)) n += await applyLineRecv(tx, id, readRecvFields(f, `r_${id}_`), u.id, "تعديل بيانات الاستلام");
      for (const { d, l } of dates) n += await applyLineDates(tx, l, d, u.id);
      if (n) {
        await logOp(tx, u.id, AUTO_OPS.caseUpdate, { caseCode: code, result: `${n} حقل` });
        await logAudit(tx, u.id, "case_updated", code, { fields: n });
      }
      return n;
    });
    return (n ? `تم حفظ ${n} تعديل في سجل التعديلات.` : "لا توجد تعديلات.") + dupText(await findDuplicates(code));
  });
  if (r?.ok) redirect(`/cases/${encodeURIComponent(code)}?saved=1`);
  return r;
}
