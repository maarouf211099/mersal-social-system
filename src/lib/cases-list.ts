import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { currentMonth, fmtMonth, isMonth } from "./months";
import { pickRecv, recvMissing, RECV_LINE_MISSING_WHERE } from "./recv";
import { resExpRange } from "./residency";
import { age, fmtDate } from "./format";
import { DEC_STATUS_LABELS, RENEWAL_LABELS } from "./constants";
import { vals } from "./multi";

/** قيمة «غير مسجل» في فلاتر الإقامة وطريقة الاستلام */
export const NONE = "_none";

export type CaseFilter = {
  q: string; gov: string; nat: string; data: string; status: string; svc: string; donation: string;
  start: string; end: string; res: string; recv: string; from: string; to: string; resexp: string;
};
export const CASE_FILTER_KEYS = ["q", "gov", "nat", "data", "status", "svc", "donation", "start", "end", "res", "recv", "from", "to", "resexp"] as const;

export function readCaseFilter(get: (k: string) => string): CaseFilter {
  const f = Object.fromEntries(CASE_FILTER_KEYS.map((k) => [k, (get(k) ?? "").trim()])) as CaseFilter;
  if (!isMonth(f.start)) f.start = "";
  if (!isMonth(f.end)) f.end = "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.from)) f.from = "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.to)) f.to = "";
  return f;
}

/** شروط البحث: على الحالة نفسها، وعلى خدمات القرارات (اللي بتتعرض كمان) */
export function caseWhere(f: CaseFilter) {
  const cm = currentMonth();
  // ☑️ اختيار متعدد («a|b» = أي واحدة منهم)
  const none = (a: string[]) => a.map((x) => (x === NONE ? "" : x));
  const statusOne = (st: string): Prisma.DecisionLineWhereInput => st === "active" ? { status: "active" as const, decision: { status: "active" as const }, endMonth: { gte: cm } }
    : st === "ended" ? { OR: [{ status: "ended" as const }, { decision: { status: "ended" as const } }, { status: "active" as const, decision: { status: "active" as const }, endMonth: { lt: cm } }] }
    : { OR: [{ status: st as any }, { decision: { status: st as any } }] };
  const sts = vals(f.status);
  const lineWhere: Prisma.DecisionLineWhereInput = {
    AND: [
      ...(f.svc ? [{ serviceId: { in: vals(f.svc) } }] : []),
      ...(f.start ? [{ startMonth: f.start }] : []),
      ...(f.end ? [{ endMonth: f.end }] : []),
      // حالة الخدمة نفسها، أو حالة قرارها
      ...(sts.length ? [sts.length === 1 ? statusOne(sts[0]) : { OR: sts.map(statusOne) }] : []),
      ...(f.donation === "1" ? [{ decision: { needsDonation: true } }] : []),
      // تاريخ القرار (من / إلى)
      ...(f.from || f.to ? [{ decision: { issueDate: { ...(f.from ? { gte: new Date(`${f.from}T00:00:00Z`) } : {}), ...(f.to ? { lte: new Date(`${f.to}T00:00:00Z`) } : {}) } } }] : []),
      // بيانات الاستلام على الخدمة
      ...(f.res ? [{ residencyStatus: { in: none(vals(f.res)) } }] : []),
      ...(f.recv ? [{ recvMethod: { in: none(vals(f.recv)) } }] : []),
      ...(resExpRange(f.resexp) ? [{ residencyExpiry: resExpRange(f.resexp)! }] : []),
    ],
  };
  const hasLineFilter = !!(f.svc || f.status || f.donation || f.start || f.end || f.from || f.to || f.res || f.recv || f.resexp);
  // خدمة شغالة بياناتها ناقصة
  const liveLine = { status: "active" as const, stoppedAt: null, endMonth: { gte: cm }, decision: { status: "active" as const } };
  // ناقص حاجة أساسية حسب نوع الخدمة، أو مفيش أي رقم هاتف (لا للحالة ولا رقم استلام)
  const missingCase = { OR: [{ phone: "", decisions: { some: { lines: { some: { ...liveLine, recvPhone: "" } } } } }, { decisions: { some: { lines: { some: { ...liveLine, ...RECV_LINE_MISSING_WHERE } } } } }] };
  const q = f.q;
  const where: Prisma.CaseWhereInput = {
    AND: [
      q ? { OR: [{ code: { contains: q } }, { name: { contains: q, mode: "insensitive" } }, { phone: { contains: q } }, { decisions: { some: { lines: { some: { OR: [{ recvPhone: { contains: q } }, { recvIdNo: { contains: q } }, { recvName: { contains: q, mode: "insensitive" } }] } } } } }, { unhcr: { contains: q } }, { decisions: { some: { no: { contains: q } } } }] } : {},
      f.gov ? { governorate: { in: vals(f.gov) } } : {},
      f.nat ? { nationality: { in: vals(f.nat) } } : {},
      f.data === "missing" ? missingCase : f.data === "ok" ? { NOT: missingCase } : {},
      hasLineFilter ? { decisions: { some: { lines: { some: lineWhere } } } } : {},
    ],
  };
  return { where, lineWhere, hasLineFilter, cm };
}

export const caseInclude = (lineWhere: Prisma.DecisionLineWhereInput | undefined) => ({
  decisions: {
    include: { lines: { where: lineWhere, include: { service: { select: { name: true, kind: true } } }, orderBy: { endMonth: "desc" as const } } },
    // القرارات جوه الحالة: الأقدم الأول (بتاريخ القرار، وبعدين بترتيب التسجيل)
    orderBy: [{ issueDate: "asc" as const }, { createdAt: "asc" as const }],
  },
}) satisfies Prisma.CaseInclude;

/** ترتيب الحالات بتاريخ القرار من الأقدم للأحدث: الحالة مكانها بآخر قرار اتسجل لها (اللي بيطابق الفلاتر)،
 *  ونفس التاريخ ← اللي اتسجل الأول يظهر الأول. الحالات اللي مالهاش قرارات في الآخر */
export async function orderedCaseCodes(where: Prisma.CaseWhereInput, lineWhere?: Prisma.DecisionLineWhereInput, newestFirst = false) {
  const rows = await prisma.case.findMany({
    where,
    select: { code: true, decisions: { where: lineWhere ? { lines: { some: lineWhere } } : undefined, select: { issueDate: true, createdAt: true }, orderBy: newestFirst ? [{ createdAt: "desc" }] : [{ issueDate: "desc" }, { createdAt: "desc" }], take: 1 } },
  });
  // «الأحدث الأول»: بآخر قرار اتسجل للحالة (وقت التسجيل) — عشان القرار اللي لسه متسجل (زي تأكيد قرار لجنة) يبان فوق
  const key = (r: (typeof rows)[number]) => !r.decisions[0] ? [Infinity, Infinity]
    : newestFirst ? [-r.decisions[0].createdAt.getTime(), -r.decisions[0].issueDate.getTime()] : [r.decisions[0].issueDate.getTime(), r.decisions[0].createdAt.getTime()];
  return rows
    .map((r) => ({ code: r.code, k: key(r) }))
    .sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.code.localeCompare(b.code, "en", { numeric: true }))
    .map((r) => r.code);
}

/** الحالات بنفس ترتيب الأكواد */
export const inOrder = <T extends { code: string }>(codes: string[], rows: T[]) => {
  const at = new Map(codes.map((c, i) => [c, i]));
  return rows.sort((a, b) => at.get(a.code)! - at.get(b.code)!);
};

/** ملخص الصرف لكل حالة ولكل خدمة */
export async function paySummary(codes: string[]) {
  const byCase = new Map<string, { n: number; last: string | null; tr: number }>();
  const byLine = new Map<string, { n: number; last: string | null }>();
  for (let i = 0; i < codes.length; i += 2000) {
    const chunk = codes.slice(i, i + 2000);
    const sentWhere = { caseCode: { in: chunk }, OR: [{ sentAt: { not: null } }, { legacySent: true }] };
    const [sc, sl, tr] = await Promise.all([
      prisma.entitlement.groupBy({ by: ["caseCode"], where: sentWhere, _count: { _all: true }, _max: { month: true } }),
      prisma.entitlement.groupBy({ by: ["lineId"], where: sentWhere, _count: { _all: true }, _max: { month: true } }),
      prisma.transfer.findMany({ where: { entitlement: { caseCode: { in: chunk } } }, select: { amount: true, entitlement: { select: { caseCode: true } } } }),
    ]);
    sc.forEach((s) => byCase.set(s.caseCode, { n: s._count._all, last: s._max.month, tr: 0 }));
    sl.forEach((s) => byLine.set(s.lineId, { n: s._count._all, last: s._max.month }));
    tr.forEach((t) => {
      const c = byCase.get(t.entitlement.caseCode) ?? { n: 0, last: null, tr: 0 };
      c.tr += Number(t.amount);
      byCase.set(t.entitlement.caseCode, c);
    });
  }
  return { byCase, byLine };
}

export const lineStatus = (status: keyof typeof DEC_STATUS_LABELS, end: string, cm: string) => (status === "active" && end < cm ? "ended" : status);

/** شيت Excel شامل: صف لكل خدمة في كل قرار، ومعاه كل بيانات الحالة (حتى اللي مش ظاهرة في الشاشة) */
export async function casesSheet(f: CaseFilter) {
  const { where, lineWhere, hasLineFilter, cm } = caseWhere(f);
  const codes = await orderedCaseCodes(where, hasLineFilter ? lineWhere : undefined);
  const cases = inOrder(codes, await prisma.case.findMany({ where: { code: { in: codes } }, include: caseInclude(hasLineFilter ? lineWhere : undefined) }));
  const { byCase, byLine } = await paySummary(cases.map((c) => c.code));
  const heads = [
    "الكود", "الاسم", "النوع", "تاريخ الميلاد", "السن", "الجنسية", "الديانة", "عدد الأفراد", "المحافظة", "المنطقة", "العنوان", "الهاتف", "هاتف بديل", "رقم المفوضية", "وصف الحالة", "ملاحظات الحالة",
    "اسم المستلم (للخدمة)", "الرقم القومي", "انتهاء الرقم القومي", "طريقة الاستلام (للخدمة)", "رقم الاستلام / المحفظة", "الفرع / مكتب البريد", "موقف الإقامة (للخدمة)", "تاريخ انتهاء الإقامة", "بيانات الاستلام", "بيانات مؤكدة",
    "رقم القرار", "تاريخ القرار", "المتبرع", "نص القرار", "حالة القرار", "سبب الإيقاف", "تحتاج لتبرع", "موقف التجديد",
    "الخدمة", "المستفيد", "التصنيف", "القيمة", "المدة (شهر)", "بداية القرار", "نهاية القرار", "مُدد (شهر)", "مرات صرف الخدمة", "آخر صرف للخدمة",
    "مرات الصرف للحالة", "آخر صرف للحالة", "إجمالي المحوّل للحالة",
  ];
  const rows: (string | number)[][] = [];
  for (const c of cases) {
    const pc = byCase.get(c.code);
    // بيانات الاستلام بتاعة كل خدمة (الصف = خدمة)
    const caseCols = (r: ReturnType<typeof pickRecv> | null, kind = "") => {
      const miss = r ? recvMissing({ phone: c.phone, ...r }, kind) : [];
      return [
        c.code, c.name, c.gender, c.birthDate ? fmtDate(c.birthDate) : "", c.birthDate ? age(c.birthDate) ?? "" : c.age ?? "", c.nationality, c.religion, c.familySize ?? "",
        c.governorate, c.area, c.address, c.phone, c.phone2, c.unhcr, c.description, c.notes,
        r?.recvName ?? "", r?.recvIdNo ?? "", r?.idExpiry ?? "", r?.recvMethod ?? "", r?.recvPhone ?? "", r?.recvBranch ?? "", r?.residencyStatus ?? "", r?.residencyExpiry ?? "",
        r ? (miss.length ? `ناقصة: ${miss.join("، ")}` : "مكتملة") : "", c.dataConfirmed ? "نعم" : "لا",
      ];
    };
    const tail = [pc?.n ?? 0, pc?.last ? fmtMonth(pc.last) : "", pc?.tr ?? 0];
    const lines = c.decisions.flatMap((d) => d.lines.map((l) => ({ d, l })));
    if (!lines.length) { rows.push([...caseCols(null), ...Array(18).fill(""), ...tail]); continue; }
    for (const { d, l } of lines) {
      const pl = byLine.get(l.id);
      rows.push([
        ...caseCols(pickRecv(l), l.service.kind),
        d.no, fmtDate(d.issueDate), d.donor, d.text, DEC_STATUS_LABELS[l.status !== "active" ? l.status : lineStatus(d.status, l.endMonth, cm)], l.stopReason || d.stopReason, d.needsDonation ? "نعم" : "", RENEWAL_LABELS[d.renewalStatus],
        l.service.name, l.beneficiary, l.category, Number(l.amount), l.months, fmtMonth(l.startMonth), fmtMonth(l.endMonth), l.extendedBy || "",
        pl?.n ?? 0, pl?.last ? fmtMonth(pl.last) : "",
        ...tail,
      ]);
    }
  }
  return { rows: [heads, ...rows], cases: cases.length };
}
