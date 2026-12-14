import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { secretOk } from "@/lib/link-auth";

export const dynamic = "force-dynamic";

/** قايمة خدمات الإدارة الاجتماعية لفورم قرارات اللجنة في مرسال الأونلاين (السر المشترك CASES_LINK_SECRET) — من غير بيانات مستفيدين */
export async function GET(req: NextRequest) {
  if (!secretOk(req.headers.get("x-integration-secret"), "CASES_LINK_SECRET")) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const services = await prisma.service.findMany({ where: { isActive: true }, orderBy: [{ sort: "asc" }, { name: "asc" }], select: { name: true, kind: true, cycle: true } });
  return NextResponse.json({ ok: true, services });
}
