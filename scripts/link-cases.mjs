// ربط سيستم الخدمات بمرسال الأونلاين (سيستم الحالات) على نفس السيرفر — بيتشغّل مرة واحدة (workflow «ربط مرسال الأونلاين»):
//   سيستم الخدمات (.env في DEPLOY_DIR):  CASES_API_URL + CASES_LINK_SECRET
//   مرسال الأونلاين (.env في CASES_DIR): SOCIAL_LINK_SECRET (نفس السر) + SOCIAL_API_URL
// السر: الموجود لو صالح (≥ 16) — وإلا واحد عشوائي جديد. مابيتطبعش في أي سجل. قبل أي تعديل نسخة احتياطية من الملفين.
// بعدها: pm2 reload لمرسال الأونلاين + فحص إن واجهة القرارات بترد بالسر. (إعادة تشغيل سيستم الخدمات = deploy.mjs بعده)
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseEnv } from "./env-file.mjs";

const die = (m) => { console.error(`\n✖ ${m}\n`); process.exit(1); };
const isWin = process.platform === "win32";
const socialDir = process.env.DEPLOY_DIR || die("DEPLOY_DIR مش متحدد");
const casesDir = process.env.CASES_DIR || "D:\\apis\\case-system-app\\case-system-app";
const socialEnv = path.join(socialDir, ".env"), casesEnv = path.join(casesDir, ".env");
for (const f of [socialEnv, casesEnv]) if (!existsSync(f)) die(`مش لاقي ${f}`);

const s = parseEnv(readFileSync(socialEnv, "utf8")), c = parseEnv(readFileSync(casesEnv, "utf8"));
const ok = (v) => typeof v === "string" && v.trim().length >= 16;
const casesPort = c.PORT || "4000", socialPort = s.PORT || "3011";
const secret = ok(c.SOCIAL_LINK_SECRET) ? c.SOCIAL_LINK_SECRET.trim() : ok(s.CASES_LINK_SECRET) ? s.CASES_LINK_SECRET.trim() : randomBytes(32).toString("hex");
const want = {
  social: { CASES_API_URL: s.CASES_API_URL || `http://127.0.0.1:${casesPort}`, CASES_LINK_SECRET: secret },
  cases: { SOCIAL_LINK_SECRET: secret, SOCIAL_API_URL: c.SOCIAL_API_URL || `http://127.0.0.1:${socialPort}` },
};

/** بيحدّث/يضيف مفاتيح في ملف .env ويسيب الباقي زي ما هو (الترتيب والتعليقات) */
function setKeys(file, keys) {
  const text = readFileSync(file, "utf8");
  const cur = parseEnv(text);
  const changed = Object.keys(keys).filter((k) => cur[k] !== keys[k]);
  if (!changed.length) return [];
  const bak = `${file}.bak-link-${new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14)}`;
  copyFileSync(file, bak);
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  let lines = text.split(/\r?\n/);
  for (const k of changed) {
    const i = lines.findIndex((l) => new RegExp(`^\\s*${k}\\s*=`).test(l));
    if (i >= 0) lines[i] = `${k}=${keys[k]}`; else { if (lines.length && lines[lines.length - 1] === "") lines.pop(); lines.push(`${k}=${keys[k]}`, ""); }
  }
  writeFileSync(file, lines.join(eol));
  console.log(`✔ ${file}: اتظبط ${changed.join("، ")} (نسخة احتياطية: ${path.basename(bak)})`);
  return changed;
}

const chS = setKeys(socialEnv, want.social);
const chC = setKeys(casesEnv, want.cases);
if (!chS.length && !chC.length) console.log("ℹ الإعدادات متظبطة في الملفين من قبل.");
console.log(`ℹ السر المشترك: ${ok(c.SOCIAL_LINK_SECRET) ? "الموجود في مرسال الأونلاين" : ok(s.CASES_LINK_SECRET) ? "الموجود في سيستم الخدمات" : "جديد عشوائي"} (${secret.length} حرف) · لينك مرسال الأونلاين: ${want.social.CASES_API_URL}`);

// مرسال الأونلاين بيقرا .env وقت التشغيل بس ← reload
if (chC.length) {
  const r = spawnSync("pm2", ["reload", "mersal-cases", "--update-env"], { stdio: "inherit", shell: isWin });
  if (r.status !== 0) console.warn("⚠ pm2 reload mersal-cases ماشتغلش من هنا — محتاج تشغيل نشر مرسال الأونلاين (workflow «نشر على سيرفر مرسال») عشان يقرا السر الجديد");
}

// فحص: واجهة القرارات بترد بالسر؟ (بيستنى لحد دقيقتين لو لسه بيقوم)
const url = `${want.social.CASES_API_URL.replace(/\/+$/, "")}/api/audit/committee-decisions?limit=1`;
let last = "";
for (let i = 0; i < 24; i++) {
  try {
    const r = await fetch(url, { headers: { "x-integration-secret": secret }, signal: AbortSignal.timeout(10_000) });
    const j = await r.json().catch(() => ({}));
    if (r.ok && j.ok) { console.log(`✔ مرسال الأونلاين رد على واجهة القرارات (${(j.items || []).length ? "فيه قرارات" : "مفيش قرارات بخدمات اجتماعية لسه"})`); process.exit(0); }
    last = `${r.status}: ${j.error || ""}`;
    if (r.status === 503) break; // جدول القرارات مش جاهز (sql/45) — مش هيتصلّح بالانتظار
  } catch (e) { last = e.message; }
  await new Promise((r) => setTimeout(r, 5000));
}
console.warn(`⚠ مرسال الأونلاين لسه مابيردش بالسر الجديد (${last}). لو 401: محتاج إعادة تشغيل (pm2 reload mersal-cases) — الملفات نفسها اتظبطت.`);
process.exit(chC.length ? 3 : 1);
