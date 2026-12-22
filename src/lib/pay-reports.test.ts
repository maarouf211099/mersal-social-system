import { test } from "node:test";
import assert from "node:assert/strict";
import { classify, normCode, normId, parseReport, payIndex, bestRow, readCsv } from "./pay-reports.ts";

test("موقف الصرف", () => {
  for (const s of ["تم الصرف", "تم صرفها", "تم", "مصروف", "صرفت", "Paid", "تم الاستلام"]) assert.equal(classify(s), "paid", s);
  for (const s of ["لم يتم الصرف", "مرتجع", "مرفوض", "غير مصروف", "ملغي", "فشل التحويل", "not paid"]) assert.equal(classify(s), "notpaid", s);
  for (const s of ["", "قيد الصرف", "جاري التحويل", "في انتظار", "جاهزة للصرف"]) assert.equal(classify(s), "other", s);
});

test("الرقم القومي والكود", () => {
  assert.equal(normId(29801011234567), "29801011234567");
  assert.equal(normId("٢٩٨٠١٠١١٢٣٤٥٦٧"), "29801011234567");
  assert.equal(normId(" 2980101 1234567 "), "29801011234567");
  assert.equal(normId("a-1234567"), "A1234567");
  assert.equal(normCode(5004), "5004");
  assert.equal(normCode("5004.0"), "5004");
  assert.equal(normCode(" ٥٠٠٤ "), "5004");
});

test("قراءة التقرير المالي (العناوين مش في أول صف)", () => {
  const sheet = [["تقرير الصرف - ديسمبر"], [], ["م", "رقم البطاقة", "الاسم المحول به", "موقف الصرف", "تاريخ الصرف", "الفرع"],
    [1, 29801011234567, "أحمد", "تم الصرف", 46375, "فرع المعادي"], [2, "29901011234567", "منى", "لم يتم الصرف", "", "فرع الهرم"], [3, null, null, null, null, null], ["إجمالي", null, null, null, null, null]];
  const p = parseReport(sheet, "financial");
  assert.equal(p.rows.length, 2);
  assert.deepEqual([p.rows[0].idNo, p.rows[0].result, p.rows[0].branch, p.rows[0].payDate], ["29801011234567", "paid", "فرع المعادي", "19-12-2026"]);
  assert.equal(p.rows[1].result, "notpaid");
  assert.equal(p.skipped, 2); // صف فيه رقم مسلسل بس + صف الإجمالي
});

test("شكل تقرير الشركة (رقم القومي للمستلم / اسم الفرع الي تم الصرف منه / منطقة الصرف)", () => {
  const p = parseReport([["تاريخ الارسال", "رقم القومي للمستلم", "اسم المستلم", "اسم الفرع الي تم الصرف منه", "منطقة الصرف", null, "حالة الصرف", "تاريخ الصرف"],
    ["2026-12-08 11:51:47", "29801011234567", "س", "سوهاج", "طهطا", 500, "تم صرفها", 46365], ["2026-12-08 11:51:47", "29801011234568", "ص", "", "", 500, "جاهزة للصرف", "2026-12-09 00:00:00"]], "financial");
  assert.deepEqual(p.rows.map((r) => [r.result, r.branch, r.payDate]), [["paid", "سوهاج · طهطا", "09-12-2026"], ["other", "", "09-12-2026"]]);
});

test("قراءة تقرير الكارت + الربط", () => {
  const p = parseReport([["الكود", "تاريخ الصرف", "موقف الصرف"], [5004, "10-12-2026", "تم الصرف"], ["6001", "", "مرتجع"]], "card");
  assert.equal(p.rows.length, 2);
  const rows = p.rows.map((r, i) => ({ ...r, id: String(i), reportId: "r", month: "2026-12", kind: "card" }));
  const idx = payIndex(rows);
  assert.equal(bestRow(idx.of({ month: "2026-12", caseCode: "5004", kind: "card", case: {} }))?.result, "paid");
  assert.equal(idx.of({ month: "2027-01", caseCode: "5004", kind: "card", case: {} }).length, 0);
  assert.throws(() => parseReport([["الكود", "الاسم"], [1, "x"]], "card"), /موقف الصرف/);
});

test("CSV", () => {
  const r = readCsv(Buffer.from('\uFEFFالكود;موقف الصرف\n5004;"تم ""الصرف"""\n'));
  assert.deepEqual(r[1], ["5004", 'تم "الصرف"']);
});
