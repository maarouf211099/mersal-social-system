// فحص للقراءة بس على قاعدة مرسال الأونلاين: القرارات «الاجتماعية» اللي مااتبعتتش لسيستم الخدمات (من غير سطور خدمات اجتماعية)
// مابيطبعش أسماء — أرقام القرارات والأكواد اللي اتسأل عنها بس.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { parseEnv } from "./env-file.mjs";

const dir = process.env.CASES_DIR || "D:\\apis\\case-system-app\\case-system-app";
const env = parseEnv(readFileSync(join(dir, ".env"), "utf8"));
const sql = createRequire(join(dir, "package.json"))("mssql");
const codes = String(process.env.CHECK_CODES || "").split(/[\s,،]+/).map((x) => x.replace(/\D/g, "")).filter(Boolean).slice(0, 20);
const pool = await new sql.ConnectionPool({
  server: env.SQL_SERVER || "VMI2181655\\SQLEXPRESS", database: env.SQL_DATABASE || "mersal-live", user: env.SQL_USER || "mersal_app", password: env.SQL_PASSWORD,
  options: { encrypt: false, trustServerCertificate: true, instanceName: "SQLEXPRESS", enableArithAbort: true, useUTC: false }, requestTimeout: 30000, connectionTimeout: 20000,
}).connect();
try {
  const q = async (s, p = {}) => { const r = pool.request(); for (const [k, v] of Object.entries(p)) r.input(k, v); return (await r.query(s)).recordset; };
  const has = (await q(`SELECT COUNT(*) n FROM sys.columns WHERE object_id = OBJECT_ID('dbo.AppMersalDecisions') AND name = 'SocialLines'`))[0].n;
  if (!has) { console.log("عمود SocialLines مش موجود في مرسال الأونلاين"); process.exit(0); }
  const stats = await q(`SELECT Source, COUNT(*) total,
      SUM(CASE WHEN SocialLines IS NOT NULL THEN 1 ELSE 0 END) withLines,
      SUM(CASE WHEN SocialLines IS NULL AND (ServiceType LIKE N'%اجتماعي%' OR GeneralStatus LIKE N'%تكفل%') THEN 1 ELSE 0 END) socialNoLines
    FROM dbo.AppMersalDecisions WITH (NOLOCK) WHERE Deleted = 0 AND DecisionDate >= DATEADD(day, -30, CAST(GETDATE() AS date)) GROUP BY Source`);
  console.log("قرارات آخر 30 يوم حسب المصدر (الكل · ليها سطور خدمات اجتماعية · «اجتماعية» من غير سطور):");
  for (const s of stats) console.log(`  ${s.Source || "—"}: ${s.total} · ${s.withLines} · ${s.socialNoLines}`);
  for (const c of codes) {
    const rows = await q(`SELECT Id, CONVERT(varchar(10), DecisionDate, 23) d, Source, ServiceType, GeneralStatus, CommitteeType, Deleted,
        SocialLines lines, CONVERT(varchar(23), COALESCE(UpdatedAt, CreatedAt), 126) ver, CONVERT(varchar(19), CreatedAt, 120) created
      FROM dbo.AppMersalDecisions WITH (NOLOCK) WHERE CaseCodeNum = @c AND DecisionDate >= DATEADD(day, -60, CAST(GETDATE() AS date)) ORDER BY Id DESC`, { c: Number(c) });
    console.log(`الكود ${c}: ${rows.length} قرار في آخر 60 يوم`);
    for (const r of rows) console.log(`  #${r.Id} · ${r.d} · المصدر ${r.Source} · الخدمة «${r.ServiceType ?? ""}» · الوضع «${r.GeneralStatus ?? ""}» · ${r.CommitteeType ?? ""} · ${(() => { if (r.lines == null) return "سطور اجتماعية: مفيش (NULL)"; try { const a = JSON.parse(r.lines); return `سطور اجتماعية (${Array.isArray(a) ? a.length : "?"}): ${Array.isArray(a) ? a.map((l) => `${l?.service ?? "?"}/${l?.action ?? "?"}/${l?.amount ?? ""}/${l?.months ?? ""}`).join(" ، ") : "شكل غريب"}`; } catch { return "سطور اجتماعية: JSON بايظ"; } })()}${r.Deleted ? " · محذوف" : ""} · اتسجل ${r.created} · الإصدار ${r.ver}`);
  }
} finally { await pool.close(); }
