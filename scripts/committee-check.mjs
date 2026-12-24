// فحص للقراءة بس: قرارات اللجنة اللي اتسحبت واتأكدت — اتسجلت في «الحالات والقرارات» ولا لأ؟
// مابيطبعش أسماء ولا أكواد حالات (لوج الـActions ممكن يبقى عام) — أرقام وأرقام قرارات مرسال بس.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "./env-file.mjs";

const dir = process.env.DEPLOY_DIR || "D:\\apis\\mersal-social";
process.env.DATABASE_URL = parseEnv(readFileSync(join(dir, ".env"), "utf8")).DATABASE_URL;
const { PrismaClient } = await import("@prisma/client");
const db = new PrismaClient();
const say = (...a) => console.log(...a);
try {
  const st = await db.setting.findUnique({ where: { key: "committee_sync" } }).catch(() => null);
  const s = st?.value ?? {};
  say(`آخر سحب: ${s.lastRunAt ?? "—"} · آخر سحب ناجح: ${s.lastOkAt ?? "—"} · الخطأ: ${s.lastError || "مفيش"}`);
  const by = await db.committeeDecision.groupBy({ by: ["status"], _count: true });
  say("قرارات اللجنة حسب الوضع:", by.map((b) => `${b.status}=${b._count}`).join(" · ") || "مفيش");
  const services = new Set((await db.service.findMany({ select: { name: true } })).map((x) => x.name));
  const all = await db.committeeDecision.findMany({ select: { committeeRef: true, status: true, caseCode: true, decisionId: true, lines: true, confirmedAt: true } });
  const lines = (r) => (Array.isArray(r.lines) ? r.lines : []);
  const openNoLines = all.filter((r) => (r.status === "pending" || r.status === "correction") && !lines(r).length);
  say(`مستنية ومن غير خدمات من اللجنة («ناقص الخدمات»): ${openNoLines.length} · نسخة «من غير سطور» من: ${s.noLinesFrom || "لسه ماتسحبتش"}`);
  // خدمات بأسماء مش موجودة في السيستم (بتمنع التأكيد)
  const unknown = new Map();
  for (const r of all.filter((r) => r.status === "pending" || r.status === "correction"))
    for (const l of lines(r)) if (l?.service && !services.has(l.service)) unknown.set(l.service, (unknown.get(l.service) ?? 0) + 1);
  say("خدمات في القرارات المستنية مش موجودة في السيستم بنفس الاسم:", [...unknown].map(([k, n]) => `«${k}» (${n})`).join(" · ") || "مفيش");
  const conf = all.filter((r) => r.status === "confirmed");
  const noDec = conf.filter((r) => !r.decisionId);
  const exclOnly = noDec.filter((r) => lines(r).length && lines(r).every((l) => l?.action === "exclude"));
  say(`اتأكدت: ${conf.length} · من غير قرار في السيستم: ${noDec.length} (منهم استبعاد بس: ${exclOnly.length})`);
  if (noDec.length - exclOnly.length) say("  أرقام مرسال اللي اتأكدت من غير قرار ومش استبعاد:", noDec.filter((r) => !exclOnly.includes(r)).map((r) => "#" + r.committeeRef).join(" "));
  const decIds = conf.map((r) => r.decisionId).filter(Boolean);
  const decs = await db.decision.findMany({ where: { id: { in: decIds } }, select: { id: true, status: true, caseCode: true, _count: { select: { lines: true } } } });
  const decOf = new Map(decs.map((d) => [d.id, d]));
  const missing = conf.filter((r) => r.decisionId && !decOf.has(r.decisionId));
  say(`القرارات المتسجلة من التأكيد: ${decs.length} · مش لاقيها: ${missing.length}${missing.length ? " ← " + missing.map((r) => "#" + r.committeeRef).join(" ") : ""}`);
  say("  وضعها:", Object.entries(decs.reduce((a, d) => ((a[d.status] = (a[d.status] ?? 0) + 1), a), {})).map(([k, n]) => `${k}=${n}`).join(" · ") || "—",
    `· من غير خدمات: ${decs.filter((d) => !d._count.lines).length} · كود مختلف عن قرار اللجنة: ${conf.filter((r) => decOf.get(r.decisionId) && decOf.get(r.decisionId).caseCode !== r.caseCode).length}`);
  const cases = new Set((await db.case.findMany({ where: { code: { in: conf.map((r) => r.caseCode) } }, select: { code: true } })).map((c) => c.code));
  say(`حالات القرارات اللي اتأكدت موجودة في الحالات: ${conf.filter((r) => cases.has(r.caseCode)).length}/${conf.length}`);
  // مكانهم في صفحة «الحالات والقرارات» (الترتيب: آخر قرار للحالة — الأقدم الأول، 50 في الصفحة)
  const rows = await db.case.findMany({ select: { code: true, decisions: { select: { issueDate: true, createdAt: true }, orderBy: [{ issueDate: "desc" }, { createdAt: "desc" }], take: 1 } } });
  const key = (r) => (r.decisions[0] ? [r.decisions[0].issueDate.getTime(), r.decisions[0].createdAt.getTime()] : [Infinity, Infinity]);
  const order = rows.map((r) => ({ code: r.code, k: key(r) })).sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.code.localeCompare(b.code, "en", { numeric: true })).map((r) => r.code);
  const pages = Math.ceil(order.length / 50);
  const pg = conf.filter((r) => cases.has(r.caseCode)).map((r) => Math.floor(order.indexOf(r.caseCode) / 50) + 1);
  say(`صفحة «الحالات والقرارات»: ${order.length} حالة في ${pages} صفحة · الحالات اللي اتأكدت في الصفحات:`, [...new Set(pg)].sort((a, b) => a - b).join("، ") || "—");
  for (const c of String(process.env.CHECK_CODES || "").split(/[\s,،]+/).map((x) => x.replace(/\D/g, "")).filter(Boolean).slice(0, 20)) {
    const rs = all.filter((r) => r.caseCode === c);
    say(`الكود ${c} في سيستم الخدمات: ${rs.length ? rs.map((r) => `#${r.committeeRef} ${r.status} (${lines(r).length} خدمة)`).join(" · ") : "مفيش قرار لجنة متسحب"}`);
    const cs = await db.case.findUnique({ where: { code: c }, select: { code: true, createdAt: true } });
    say(`  الحالة في سيستم الخدمات: ${cs ? "موجودة" : "مش موجودة"}`);
    for (const r of rs) say(`  #${r.committeeRef} خدماته:`, lines(r).map((l) => `${l?.action}:${l?.service}${services.has(l?.service) ? "" : "(اسم مش موجود)"}×${l?.months ?? "?"}`).join(" · ") || "—");
    const ds = await db.decision.findMany({ where: { caseCode: c }, select: { no: true, status: true, renewalStatus: true, issueDate: true, lines: { select: { status: true, startMonth: true, endMonth: true, stoppedAt: true, beneficiary: true, service: { select: { name: true } } } } }, orderBy: { issueDate: "asc" } }).catch((e) => (say("  القرارات:", e.message.split("\n").slice(-1)[0]), []));
    for (const d of ds) say(`  قرار ${d.no} ${d.status}/${d.renewalStatus ?? "-"} ${d.issueDate.toISOString().slice(0, 10)}:`, d.lines.map((l) => `${l.service.name}${l.beneficiary ? "(مستفيد)" : ""} ${l.startMonth}←${l.endMonth} ${l.status}${l.stoppedAt ? " موقوف" : ""}`).join(" · ") || "من غير خدمات");
    const logs = await db.auditLog.findMany({ where: { target: c, action: { startsWith: "committee_" } }, select: { action: true, createdAt: true }, orderBy: { createdAt: "asc" } });
    if (logs.length) say("  السجل:", logs.map((l) => `${l.action} ${l.createdAt.toISOString().slice(0, 16)}`).join(" · "));
  }
  const audits = await db.auditLog.groupBy({ by: ["action"], where: { action: { startsWith: "committee_" } }, _count: true }).catch((e) => (say("السجل:", e.message), []));
  say("السجل:", audits.map((a) => `${a.action}=${a._count}`).join(" · ") || "—");
} catch (e) { console.log("فشل:", String(e?.message ?? e).split("\n").filter(Boolean).slice(-2).join(" ")); process.exitCode = 1; } finally { await db.$disconnect(); }
