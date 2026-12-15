import { test } from "node:test";
import assert from "node:assert/strict";
import { sortOpenTasks } from "./task-order.ts";

const t = (id: string, code: string | null, due: string, created = "2026-12-01T08:00:00Z") => ({ id, caseCode: code, dueAt: new Date(due), createdAt: new Date(created) });

test("المهام المفتوحة: يوم الموعد ← الكود تصاعدي (رقمياً) ← الإنشاء", () => {
  const rows = [
    t("a", "37612", "2026-12-18T10:00:03Z"),
    t("b", "100094", "2026-12-18T09:00:01Z"),
    t("c", "13950", "2026-12-18T11:59:00Z"),
    t("d", null, "2026-12-18T08:00:00Z"),
    t("e", "99999", "2026-12-17T12:00:00Z"),
    t("f", "13950", "2026-12-18T07:00:00Z", "2026-11-30T08:00:00Z"),
  ];
  assert.deepEqual(sortOpenTasks(rows).map((r) => r.id), ["e", "f", "c", "a", "b", "d"]);
});

test("اليوم بتوقيت القاهرة (11:30 بالليل UTC = نفس يوم الصبح عندنا ← الكود يحسم)", () => {
  const rows = [t("late", "2", "2026-12-17T23:30:00Z"), t("early", "1", "2026-12-18T05:00:00Z")];
  assert.deepEqual(sortOpenTasks(rows).map((r) => r.id), ["early", "late"]);
});
