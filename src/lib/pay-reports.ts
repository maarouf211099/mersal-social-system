/** خلية Excel (نفس النوع اللي xlsx-read بيرجّعه) */
type RCell = string | number | null;

/**
 * تقارير الصرف اللي بتيجي من الشركة / كازيون:
 * - مالي: الرقم القومي (رقم البطاقة) + الاسم المحوّل بيه + موقف الصرف + تاريخه + الفرع ← بيتربط بالرقم القومي للمستلم في المتابعة
 * - كارت (كازيون): الكود + تاريخ الصرف + موقف الصرف ← بيتربط بالكود
 * الربط بيتعمل وقت العرض (مش بيتحفظ على الاستحقاق) فحذف التقرير وإعادة رفعه بيحدّث المتابعة على طول.
 */
export type PayKind = "financial" | "card";
export const PAY_KINDS: [PayKind, string][] = [["financial", "تقرير الصرف المالي"], ["card", "تقرير كارت كازيون"]];
export const PAY_RESULTS: Record<string, { label: string; tone: string }> = {
  paid: { label: "تم الصرف", tone: "ok" },
  notpaid: { label: "لم يتم الصرف", tone: "bad" },
  other: { label: "موقف تاني", tone: "warn" },
};

const fold = (s: string) => s.replace(/[ـً-ْ]/g, "").replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim().toLowerCase();
const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩", FA_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
const latin = (s: string) => s.replace(/[٠-٩۰-۹]/g, (d) => String(AR_DIGITS.includes(d) ? AR_DIGITS.indexOf(d) : FA_DIGITS.indexOf(d)));
const text = (v: RCell) => (v === null || v === undefined ? "" : typeof v === "number" ? (Number.isInteger(v) ? String(v) : String(v)) : String(v).trim());

/** الرقم القومي: أرقام بس (Excel ساعات بيقراه رقم، وساعات فيه مسافات أو أرقام عربي) */
export const normId = (v: unknown) => {
  if (typeof v === "number") return Number.isFinite(v) ? Math.round(v).toString() : "";
  // أرقام وحروف لاتيني بس (جواز السفر / كارت المفوضية ممكن يبقى فيه حروف)
  return latin(String(v ?? "")).toUpperCase().replace(/[^A-Z0-9]/g, "");
};
/** الكود: من غير مسافات، و«5004.0» ← «5004» */
export const normCode = (v: unknown) => {
  const t = latin(typeof v === "number" ? (Number.isInteger(v) ? String(v) : String(v)) : String(v ?? "")).trim().replace(/\s+/g, "");
  return /^\d+\.0+$/.test(t) ? t.replace(/\.0+$/, "") : t;
};

/** موقف الصرف ← تم / لم يتم / تاني */
export function classify(status: string): "paid" | "notpaid" | "other" {
  const s = fold(latin(status));
  if (!s) return "other";
  if (/قيد|جاري|جار |تحت |انتظار|جاهز|متاح|pending|processing|in progress|ready/.test(s)) return "other";
  if (/(^| )(لم|لا|غير|عدم|مش|ما)( |$)|مرفوض|رفض|فشل|ملغ|الغاء|مرتجع|ارتجاع|مرجع|معلق|موقوف|ايقاف|متوقف|not|fail|reject|cancel|return|hold/.test(s)) return "notpaid";
  if (/تم|صرف|مصروف|منصرف|استلم|اتصرف|نجح|ناجح|مكتمل|paid|success|done|complete|delivered|collected/.test(s)) return "paid";
  return "other";
}

/** تاريخ Excel (رقم مسلسل) ← يوم-شهر-سنة */
const fixDate = (v: RCell) => {
  if (typeof v === "number" && v > 20000 && v < 80000) {
    const d = new Date(Math.round((v - 25569) * 86400000));
    return `${String(d.getUTCDate()).padStart(2, "0")}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${d.getUTCFullYear()}`;
  }
  const t = latin(text(v));
  // «2026-12-09 00:00:00» / «2026/12/09» ← 09-12-2026
  const m = t.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  return m ? `${m[3].padStart(2, "0")}-${m[2].padStart(2, "0")}-${m[1]}` : t;
};

// أسماء الأعمدة المتوقعة (أول اسم يطابق بالكامل، وبعدين اللي العنوان فيه الكلمة)
const COLS: Record<string, string[]> = {
  idNo: ["الرقم القومي", "رقم البطاقة", "الرقم القومي للمستلم", "رقم القومي للمستلم", "رقم القومي", "رقم قومي", "رقم البطاقه القوميه", "بطاقة الرقم القومي", "national id", "nid", "id number"],
  code: ["الكود", "كود الحالة", "كود", "رقم الكود", "code", "case code"],
  name: ["الاسم المحول به", "الاسم المحول له", "اسم المحول له", "اسم المستفيد", "اسم المستلم", "الاسم", "name", "beneficiary"],
  status: ["موقف الصرف", "حالة الصرف", "موقف", "الحالة", "الموقف", "status"],
  payDate: ["تاريخ الصرف", "تاريخ الاستلام", "التاريخ", "تاريخ", "date"],
  branch: ["الفرع", "فرع الصرف", "اسم الفرع", "فرع", "branch"],
  area: ["منطقة الصرف", "المنطقة", "area"],
};
const LABEL: Record<string, string> = { idNo: "الرقم القومي / رقم البطاقة", code: "الكود", name: "الاسم", status: "موقف الصرف", payDate: "تاريخ الصرف", branch: "الفرع", area: "منطقة الصرف" };

export type ParsedRow = { rowNo: number; idNo: string; caseCode: string; name: string; status: string; result: string; payDate: string; branch: string };
export type Parsed = { rows: ParsedRow[]; cols: string[]; skipped: number; badId: number };

export function parseReport(sheet: RCell[][], kind: PayKind): Parsed {
  const key = kind === "financial" ? "idNo" : "code";
  const findCol = (head: string[], names: string[]) => {
    const fn = names.map(fold);
    let i = head.findIndex((h) => fn.includes(h));
    if (i < 0) i = head.findIndex((h) => h && fn.some((n) => n.length >= 3 && h.includes(n)));
    return i;
  };
  // صف العناوين = أول صف (في أول 30) فيه عمود الربط (الرقم القومي أو الكود)
  let hi = -1, idx: Record<string, number> = {};
  for (let r = 0; r < Math.min(sheet.length, 30); r++) {
    const head = (sheet[r] ?? []).map((c) => fold(text(c)));
    const k = findCol(head, COLS[key]);
    if (k < 0) continue;
    hi = r; idx = { [key]: k };
    for (const [c, names] of Object.entries(COLS)) if (c !== key && c !== (key === "idNo" ? "code" : "idNo")) { const i = findCol(head, names); if (i >= 0 && !Object.values(idx).includes(i)) idx[c] = i; }
    break;
  }
  if (hi < 0) throw new Error(kind === "financial"
    ? "مالقيناش عمود «الرقم القومي» أو «رقم البطاقة» في أول 30 صف من الشيت."
    : "مالقيناش عمود «الكود» في أول 30 صف من الشيت.");
  if (idx.status === undefined) throw new Error("مالقيناش عمود «موقف الصرف» (أو «حالة الصرف» / «الحالة») في الشيت.");
  const out: Parsed = { rows: [], cols: Object.keys(idx).map((k) => LABEL[k]), skipped: 0, badId: 0 };
  for (let r = hi + 1; r < sheet.length; r++) {
    const row = sheet[r] ?? [];
    const get = (k: string) => (idx[k] === undefined ? null : row[idx[k]] ?? null);
    const idNo = kind === "financial" ? normId(get("idNo")) : "";
    const caseCode = kind === "card" ? normCode(get("code")) : "";
    const status = text(get("status"));
    if (!(idNo || caseCode)) { if (row.some((c) => text(c))) out.skipped++; continue; }
    if (kind === "financial" && idNo.length !== 14) out.badId++;
    out.rows.push({ rowNo: r + 1, idNo, caseCode, name: text(get("name")), status, result: classify(status), payDate: fixDate(get("payDate")), branch: [text(get("branch")), text(get("area"))].filter(Boolean).join(" · ") });
  }
  return out;
}

/** CSV بسيط (فاصلة أو ; أو تاب) ← صفوف زي Excel */
export function readCsv(buf: Buffer): RCell[][] {
  let s = buf.toString("utf8").replace(/^\uFEFF/, "");
  const first = s.split(/\r?\n/, 1)[0] ?? "";
  const sep = [",", ";", "\t"].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: RCell[][] = [];
  let row: string[] = [], cur = "", q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) { if (ch === '"') { if (s[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; continue; }
    if (ch === '"') q = true;
    else if (ch === sep) { row.push(cur); cur = ""; }
    else if (ch === "\n" || ch === "\r") { if (ch === "\r" && s[i + 1] === "\n") i++; row.push(cur); rows.push(row); row = []; cur = ""; }
    else cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  s = "";
  return rows;
}

/** فهرس صفوف تقارير الشهر للربط مع المتابعة */
export type PayRowLite = { id: string; reportId: string; month: string; kind: string; idNo: string; caseCode: string; name: string; status: string; result: string; payDate: string; branch: string };
export function payIndex(rows: PayRowLite[]) {
  const byId = new Map<string, PayRowLite[]>(), byCode = new Map<string, PayRowLite[]>();
  for (const r of rows) {
    if (r.kind === "financial" && r.idNo) { const k = `${r.month}|${r.idNo}`; byId.set(k, [...(byId.get(k) ?? []), r]); }
    if (r.kind === "card" && r.caseCode) { const k = `${r.month}|${r.caseCode}`; byCode.set(k, [...(byCode.get(k) ?? []), r]); }
  }
  /** صفوف التقرير اللي تخص الاستحقاق ده (نفس الشهر): المالي بالرقم القومي للمستلم، والكارت بالكود */
  const of = (e: { month: string; caseCode: string; kind: string; case: { recvIdNo?: string | null } }) => {
    if (e.kind === "financial") { const id = normId(e.case.recvIdNo ?? ""); return id ? byId.get(`${e.month}|${id}`) ?? [] : []; }
    if (e.kind === "card") return byCode.get(`${e.month}|${normCode(e.caseCode)}`) ?? [];
    return [];
  };
  return { of };
}

/** أكتر من صف لنفس الشخص (مثلاً اتعاد): «تم الصرف» يكسب، وبعدين آخر صف */
export const bestRow = (rows: PayRowLite[]) => rows.find((r) => r.result === "paid") ?? rows[rows.length - 1] ?? null;
