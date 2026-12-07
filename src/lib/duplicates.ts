import "server-only";
import { prisma } from "./prisma";

/** حالات تانية عندها نفس الهاتف / المفوضية / الرقم القومي / المحفظة — تنبيه بس، مش منع (الرقم القومي والمحفظة على الخدمات) */
export async function findDuplicates(code: string) {
  const c = await prisma.case.findUnique({ where: { code }, select: { phone: true, unhcr: true } });
  if (!c) return [];
  const lines = await prisma.decisionLine.findMany({ where: { caseCode: code }, select: { recvIdNo: true, recvPhone: true } });
  const vals = (a: string[]) => [...new Set(a.map((v) => v.trim()).filter((v) => v.length >= 5))];
  const out: { field: string; codes: string[] }[] = [];
  const push = (field: string, codes: string[]) => { const u = [...new Set(codes)].slice(0, 5); if (u.length) out.push({ field, codes: u }); };
  for (const [k, label] of [["phone", "الهاتف"], ["unhcr", "رقم المفوضية"]] as const) {
    const v = vals([c[k]]);
    if (v.length) push(label, (await prisma.case.findMany({ where: { code: { not: code }, [k]: v[0] }, select: { code: true }, take: 5 })).map((o) => o.code));
  }
  for (const [k, label] of [["recvIdNo", "الرقم القومي"], ["recvPhone", "رقم الاستلام / المحفظة"]] as const) {
    const v = vals(lines.map((l) => l[k]));
    if (v.length) push(label, (await prisma.decisionLine.findMany({ where: { caseCode: { not: code }, [k]: { in: v } }, select: { caseCode: true }, distinct: ["caseCode"], take: 5 })).map((o) => o.caseCode));
  }
  return out;
}
export const dupText = (d: { field: string; codes: string[] }[]) => d.length ? ` تنبيه تكرار: ${d.map((x) => `${x.field} مسجل للحالة ${x.codes.join("، ")}`).join(" · ")}.` : "";
