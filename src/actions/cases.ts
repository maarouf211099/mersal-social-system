"use server";

import { redirect } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { fail, run, str, type State } from "@/lib/action";
import { AUTO_OPS } from "@/lib/constants";
import { applyCaseChanges, applyLineRecv, readCaseFields, readRecvFields } from "@/lib/case-changes";
import { logAudit, logOp } from "@/lib/ops";
import { dupText, findDuplicates } from "@/lib/duplicates";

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
    const n = await prisma.$transaction(async (tx) => {
      let n = await applyCaseChanges(tx, code, data, u.id, "تعديل بيانات");
      for (const id of lineIds) if (own.has(id)) n += await applyLineRecv(tx, id, readRecvFields(f, `r_${id}_`), u.id, "تعديل بيانات الاستلام");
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
