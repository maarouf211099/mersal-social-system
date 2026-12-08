import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth";
import { can, canSee } from "@/lib/perms";
import { prisma } from "@/lib/prisma";
import { recvMissing } from "@/lib/recv";

export const dynamic = "force-dynamic";

/** بيانات الحالة المسجلة (للعرض التلقائي في فورم القرار) — قراءة فقط */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const u = await auth();
  if (!u || u.mustChangePassword) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!can(u, "decision") && !canSee(u, "cases")) return NextResponse.json({ error: "forbidden" }, { status: 403 });
  const code = decodeURIComponent((await params).code).trim();
  const c = await prisma.case.findUnique({ where: { code } });
  if (!c) return NextResponse.json({ found: false });
  // آخر بيانات استلام لكل خدمة (نوع خدمة + مستفيد)
  const lines = await prisma.decisionLine.findMany({ where: { caseCode: code }, include: { service: { select: { name: true, kind: true } } }, orderBy: [{ endMonth: "desc" }], take: 30 });
  const seen = new Set<string>();
  const recv = lines.filter((l) => { const k = `${l.serviceId}|${l.beneficiary}`; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 8).map((l) => ({
    service: l.service.name, beneficiary: l.beneficiary, recvName: l.recvName, recvIdNo: l.recvIdNo, recvMethod: l.recvMethod, recvPhone: l.recvPhone,
    residencyStatus: l.residencyStatus, residencyExpiry: l.residencyExpiry, missing: recvMissing({ phone: c.phone, ...l }, l.service.kind),
  }));
  return NextResponse.json({
    found: true, code: c.code, name: c.name, nationality: c.nationality, governorate: c.governorate, area: c.area, address: c.address,
    phone: c.phone, age: c.age, religion: c.religion, unhcr: c.unhcr, description: c.description,
    recv,
  }, { headers: { "Cache-Control": "no-store" } });
}
