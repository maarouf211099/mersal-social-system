// ⚠️ أداة لمرة واحدة: مسح كل بيانات التشغيل قبل رفع شيت القرارات الجديد — بتتشال من الريبو بعد الاستخدام
//   node scripts/wipe-data.mjs --dir D:\apis\mersal-social --confirm امسح-كل-البيانات
// - بتاخد نسخة احتياطية JSON كاملة (مضغوطة) في backups قبل أي مسح، ولو فشلت مابتمسحش حاجة
// - بتمسح: الحالات، القرارات، الاستحقاقات، الدفعات، التحويلات، الاستردادات، المحاولات، المهام، العمليات، المرفقات، سجل تعديل الحالات
// - بتسيب: المستخدمين والصلاحيات، الإعدادات، الخدمات، أنواع العمليات، سجل التدقيق (وبتسجل فيه المسح)
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { parseEnv } from "./env-file.mjs";

const args = Object.fromEntries(process.argv.slice(2).reduce((a, x, i, all) => (x.startsWith("--") ? [...a, [x.slice(2), all[i + 1]]] : a), []));
const dir = path.resolve(args.dir || process.env.DEPLOY_DIR || "");
const die = (m) => { console.error(`✖ ${m}`); process.exit(1); };
if (args.confirm !== "امسح-كل-البيانات") die("لازم --confirm امسح-كل-البيانات");
if (!existsSync(path.join(dir, ".env"))) die("حدد فولدر النشر: --dir D:\\apis\\mersal-social");
const env = parseEnv(readFileSync(path.join(dir, ".env"), "utf8"));
const schema = new URL(env.DATABASE_URL).searchParams.get("schema") || "social";
const prisma = new PrismaClient({ datasourceUrl: env.DATABASE_URL });

// بالترتيب: الأبناء قبل الآباء (للنسخة الاحتياطية بس — المسح بـ TRUNCATE مرة واحدة)
const MODELS = [
  ["caseChange", "CaseChange"], ["attachment", "Attachment"], ["contactAttempt", "ContactAttempt"], ["refund", "Refund"],
  ["transfer", "Transfer"], ["task", "Task"], ["operation", "Operation"], ["entitlement", "Entitlement"],
  ["paymentBatch", "PaymentBatch"], ["decisionLine", "DecisionLine"], ["decision", "Decision"], ["case", "Case"],
];

try {
  // 1) نسخة احتياطية كاملة
  const backup = { takenAt: new Date().toISOString(), schema, tables: {} };
  const counts = {};
  for (const [m, table] of MODELS) {
    const rows = await prisma[m].findMany();
    backup.tables[table] = rows;
    counts[table] = rows.length;
  }
  const out = path.join(dir, "backups");
  mkdirSync(out, { recursive: true });
  const file = path.join(out, `before-wipe_${new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12)}.json.gz`);
  writeFileSync(file, gzipSync(Buffer.from(JSON.stringify(backup), "utf8")));
  if (!existsSync(file) || statSync(file).size === 0) die("فشلت النسخة الاحتياطية — ماتمسحش حاجة");
  console.log(`✔ نسخة احتياطية: ${file} (${Math.round(statSync(file).size / 1024)} ك.ب)`);
  console.log("  اللي فيها:", JSON.stringify(counts));

  // 2) المسح (TRUNCATE مش بيشغّل حماية الحذف صف بصف) + تسجيل في سجل التدقيق — في عملية واحدة
  const list = MODELS.map(([, t]) => `"${schema}"."${t}"`).join(", ");
  await prisma.$transaction([
    prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} CASCADE`),
    prisma.auditLog.create({ data: { userId: null, action: "data_wipe", target: "كل بيانات التشغيل", meta: { before: counts, backup: path.basename(file), reason: "رفع شيت القرارات الجديد" } } }),
  ]);
  const left = await prisma.case.count() + await prisma.decision.count() + await prisma.entitlement.count();
  if (left !== 0) die(`المسح ما اكتملش (${left} صف لسه موجود)`);
  console.log("✔ اتمسحت كل بيانات التشغيل. المستخدمين والإعدادات والخدمات وسجل التدقيق زي ما هم.");
  console.log("  الخطوة الجاية: «استيراد البيانات» ← ارفع decisions-import.json");
} finally {
  await prisma.$disconnect();
}
