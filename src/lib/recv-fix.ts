import "server-only";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { RECV_METHODS, RESIDENCY } from "./constants";
import { RECV_KEYS, type RecvKey } from "./recv";
import { logAudit, logOp } from "./ops";
import type { RCell } from "./xlsx-read";

/**
 * تصحيح بيانات الاستلام من شيت Excel: كل صف = كود + خدمة (+ رقم القرار / المستفيد لو موجودين)
 * ← بيانات الاستلام دي تتسجل على خدمة القرار نفسها (DecisionLine) — الحالة والخدمات التانية مابتتلمسش.
 * الخانة الفاضية في الشيت = سيبها زي ما هي. نفس شكل تصدير «دورة الصرف» شغال على طول.
 */
const fold = (s: string) => s.replace(/[ـً-ْ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/\s+/g, " ").trim();

const COLS: Record<string, string[]> = {
  code: ["الكود", "كود", "كود الحالة"],
  service: ["الخدمة", "اسم الخدمة"],
  decisionNo: ["رقم القرار"],
  beneficiary: ["المستفيد"],
  // نفس عناوين تصدير «دورة الصرف» و«الحالات والقرارات» (اللي فيها «(للخدمة)»)
  recvMethod: ["طريقة الاستلام", "طريقة الاستلام (للخدمة)"],
  recvName: ["اسم المستلم", "اسم المستلم (للخدمة)"],
  recvIdNo: ["الرقم القومي", "الرقم القومي للمستلم", "رقم قومي المستلم"],
  recvPhone: ["رقم الاستلام / المحفظة", "رقم الاستلام", "رقم المحفظة", "رقم الاستلام/المحفظة"],
  recvBranch: ["الفرع", "فرع الاستلام", "الفرع / مكتب البريد"],
  residencyStatus: ["موقف الإقامة", "موقف الإقامة (للخدمة)"],
  residencyExpiry: ["تاريخ انتهاء الإقامة", "انتهاء الإقامة"],
  idExpiry: ["تاريخ انتهاء البطاقة", "انتهاء الرقم القومي"],
};
export const RECV_FIX_LABELS: Record<RecvKey, string> = {
  recvMethod: "طريقة الاستلام", recvName: "اسم المستلم", recvPhone: "رقم الاستلام / المحفظة", recvIdNo: "الرقم القومي",
  recvBranch: "الفرع", idExpiry: "تاريخ انتهاء البطاقة", residencyStatus: "موقف الإقامة", residencyExpiry: "تاريخ انتهاء الإقامة",
};
const METHODS = new Map(RECV_METHODS.map((m) => [fold(m), m]));
/** موقف الإقامة لازم يبقى من قايمة السيستم — الكتابات المشهورة بتتوحّد («خارج الإقامة» ← «الخدمة خارج الإقامة»، «بدون» ← «بدون إقامة») */
const RES = new Map<string, string>([
  ...RESIDENCY.map((r) => [fold(r), r] as [string, string]),
  ["خارج الاقامه", "الخدمة خارج الإقامة"], ["خدمه خارج الاقامه", "الخدمة خارج الإقامة"], ["خارج الاقامة", "الخدمة خارج الإقامة"],
  ["بدون", "بدون إقامة"], ["بدون اقامه", "بدون إقامة"], ["لا يوجد اقامه", "بدون إقامة"], ["مفيش اقامه", "بدون إقامة"],
  ["لها اقامه", "لها إقامة"], ["له اقامه", "لها إقامة"], ["اقامه", "لها إقامة"], ["مصريه", "مصري"],
  ["استثناء", "استثناء من الإقامة"], ["فلسطينيه", "فلسطيني"], ["فوق 60", "فوق 60 عام"], ["فوق ستين", "فوق 60 عام"],
].map(([k, v]) => [fold(k), v]));
export const normResidency = (v: string) => RES.get(fold(v)) ?? null;

const text = (v: RCell) => (v === null || v === undefined ? "" : typeof v === "number" ? (Number.isInteger(v) ? String(v) : String(v)) : String(v).trim());
/** رقم تليفون اتقرا من Excel كرقم (الصفر اللي على الشمال بيضيع) */
export const fixPhone = (v: RCell) => { const t = text(v).replace(/\s+/g, ""); return /^1\d{9}$/.test(t) ? `0${t}` : t; };
/** تاريخ Excel (رقم مسلسل) ← يوم-شهر-سنة زي باقي السيستم */
const fixDate = (v: RCell) => {
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const d = new Date(Math.round((v - 25569) * 86400000));
    return `${String(d.getUTCDate()).padStart(2, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${d.getUTCFullYear()}`;
  }
  return text(v);
};

export const RECV_FIX_OP = "تصحيح بيانات الاستلام من Excel";

export type RecvFixResult = {
  rows: number; matchedRows: number; lines: number; changedLines: number; fields: number; cases: number;
  notFound: string[]; badMethod: string[]; badRes: string[]; skipped: number; masked: number; missingCols: string[];
};

export async function applyRecvFix(sheet: RCell[][], userId: string, apply: boolean): Promise<RecvFixResult> {
  const hi = sheet.findIndex((r) => r.some((c) => fold(text(c)) === fold("الكود")) && r.some((c) => fold(text(c)) === fold("الخدمة")));
  if (hi < 0) throw new Error("مالقيناش صف عناوين فيه «الكود» و«الخدمة».");
  const head = sheet[hi].map((c) => fold(text(c)));
  const idx: Partial<Record<string, number>> = {};
  for (const [k, names] of Object.entries(COLS)) {
    const i = head.findIndex((h) => names.some((n) => fold(n) === h));
    if (i >= 0) idx[k] = i;
  }
  const fieldsIn = RECV_KEYS.filter((k) => idx[k] !== undefined);
  if (!fieldsIn.length) throw new Error("الشيت مافيهوش ولا عمود من بيانات الاستلام (طريقة الاستلام / اسم المستلم / الرقم القومي / رقم الاستلام…).");

  type Row = { code: string; service: string; decisionNo: string; beneficiary: string; want: Partial<Record<RecvKey, string>>; n: number };
  const rows: Row[] = [];
  const res: RecvFixResult = { rows: 0, matchedRows: 0, lines: 0, changedLines: 0, fields: 0, cases: 0, notFound: [], badMethod: [], badRes: [], skipped: 0, masked: 0, missingCols: [] };
  for (let r = hi + 1; r < sheet.length; r++) {
    const row = sheet[r] ?? [];
    const get = (k: string) => (idx[k] === undefined ? null : row[idx[k]!] ?? null);
    const code = text(get("code")), service = text(get("service"));
    if (!code && !service) continue;
    res.rows++;
    if (!code || !service) { res.skipped++; continue; }
    const want: Partial<Record<RecvKey, string>> = {};
    for (const k of fieldsIn) {
      const raw = get(k);
      const v = k === "recvPhone" ? fixPhone(raw) : k === "residencyExpiry" || k === "idExpiry" ? fixDate(raw) : text(raw);
      if (v) want[k] = v;
    }
    if (want.recvMethod) {
      const m = METHODS.get(fold(want.recvMethod));
      if (!m) { res.badMethod.push(`${code} (${want.recvMethod})`); continue; }
      want.recvMethod = m;
    }
    if (want.residencyStatus) {
      const v = normResidency(want.residencyStatus);
      if (!v) { res.badRes.push(`${code} (${want.residencyStatus})`); continue; }
      want.residencyStatus = v;
    }
    if (!Object.keys(want).length) { res.skipped++; continue; }
    rows.push({ code, service, decisionNo: text(get("decisionNo")), beneficiary: text(get("beneficiary")), want, n: r + 1 });
  }

  const codes = [...new Set(rows.map((r) => r.code))];
  const lines = [];
  for (let i = 0; i < codes.length; i += 1000) {
    lines.push(...(await prisma.decisionLine.findMany({
      where: { caseCode: { in: codes.slice(i, i + 1000) } },
      select: { id: true, caseCode: true, beneficiary: true, startMonth: true, service: { select: { name: true } }, decision: { select: { no: true } }, ...Object.fromEntries(RECV_KEYS.map((k) => [k, true])) },
    })));
  }
  const byCase = new Map<string, typeof lines>();
  for (const l of lines) byCase.set(l.caseCode, [...(byCase.get(l.caseCode) ?? []), l]);

  // خدمة واحدة ممكن تيجي في أكتر من صف (شهور مختلفة) — آخر صف هو اللي بيكسب
  const plan = new Map<string, { line: (typeof lines)[number]; patch: Partial<Record<RecvKey, string>> }>();
  for (const r of rows) {
    const all = (byCase.get(r.code) ?? []).filter((l) => fold(l.service.name) === fold(r.service));
    let hit = r.decisionNo ? all.filter((l) => l.decision.no === r.decisionNo) : all;
    if (!hit.length) hit = all;
    if (r.beneficiary) { const b = hit.filter((l) => fold(l.beneficiary) === fold(r.beneficiary)); if (b.length) hit = b; }
    if (!hit.length) { res.notFound.push(`${r.code} · ${r.service}`); continue; }
    res.matchedRows++;
    for (const l of hit) {
      const cur = plan.get(l.id) ?? { line: l, patch: {} };
      Object.assign(cur.patch, r.want);
      plan.set(l.id, cur);
    }
  }
  res.lines = plan.size;

  const changes: { id: string; caseCode: string; data: Partial<Record<RecvKey, string>>; diffs: { field: string; label: string; old: string; new: string }[] }[] = [];
  for (const { line, patch } of plan.values()) {
    const data: Partial<Record<RecvKey, string>> = {};
    const diffs: { field: string; label: string; old: string; new: string }[] = [];
    for (const [k, v] of Object.entries(patch) as [RecvKey, string][]) {
      const old = String((line as unknown as Record<string, string | null>)[k] ?? "");
      if (old === v) continue;
      data[k] = v;
      diffs.push({ field: k, label: `${RECV_FIX_LABELS[k]} (${line.service.name}${line.beneficiary ? ` · ${line.beneficiary}` : ""} · ${line.decision.no})`, old, new: v });
    }
    if (diffs.length) changes.push({ id: line.id, caseCode: line.caseCode, data, diffs });
  }
  res.changedLines = changes.length;
  res.fields = changes.reduce((s, c) => s + c.diffs.length, 0);
  res.cases = new Set(changes.map((c) => c.caseCode)).size;
  // أشهر فيها «تعديل للشهر ده بس» على نفس الخانات — التعديل ده هو اللي هيفضل ظاهر في الشهر بتاعه
  if (changes.length) {
    const ents = await prisma.entitlement.findMany({ where: { lineId: { in: changes.map((c) => c.id) }, NOT: { override: { equals: Prisma.DbNull } } }, select: { lineId: true, override: true } });
    const keysOf = new Map(changes.map((c) => [c.id, Object.keys(c.data)]));
    res.masked = ents.filter((e) => e.override && keysOf.get(e.lineId)?.some((k) => k in (e.override as Record<string, unknown>))).length;
  }
  if (!apply || !changes.length) return res;

  // كله في عملية واحدة (يا يتحفظ كله يا مايتحفظش) ومتسجل «عملية» ← ينفع «تراجع كامل» عنه من صفحة العمليات
  const byCaseDiffs = new Map<string, typeof changes>();
  for (const c of changes) byCaseDiffs.set(c.caseCode, [...(byCaseDiffs.get(c.caseCode) ?? []), c]);
  await prisma.$transaction(async (tx) => {
    for (const [caseCode, cs] of byCaseDiffs) {
      for (const c of cs) await tx.decisionLine.update({ where: { id: c.id }, data: c.data });
      await tx.caseChange.create({ data: { caseCode, userId, source: "تصحيح بيانات الاستلام من شيت Excel", diffs: cs.flatMap((c) => c.diffs) } });
    }
    await logOp(tx, userId, RECV_FIX_OP, { result: `${res.changedLines} خدمة · ${res.fields} خانة · ${res.cases} حالة`, count: 1 });
  }, { timeout: 300000, maxWait: 20000 });
  await logAudit(prisma, userId, "recv_fix_sheet", "", { rows: res.rows, lines: res.changedLines, fields: res.fields, cases: res.cases, notFound: res.notFound.length, badMethod: res.badMethod.length, badRes: res.badRes.length });
  return res;
}
