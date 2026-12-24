// اختبار الدورة الكاملة في متصفح حقيقي على قاعدة اختبار فاضية
//   BASE_URL=http://localhost:3011 ADMIN_EMAIL=... ADMIN_PASSWORD=... node tests/e2e.mjs
// ⚠️ لا يُشغَّل على قاعدة الإنتاج — بيضيف حالات وقرارات تجريبية
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright"); // npm i -D playwright

const BASE = process.env.BASE_URL || "http://localhost:3011";
const EMAIL = process.env.ADMIN_EMAIL || "admin@mersal-ngo.org";
const PW = process.env.ADMIN_PASSWORD || "Admin12345!";
const NEW_PW = process.env.ADMIN_NEW_PASSWORD || "Admin-Strong-2026";
const SHOTS = process.env.SHOTS || "";
let failures = 0;
const ok = (cond, msg) => { console.log(`${cond ? "✔" : "✖"} ${msg}`); if (!cond) failures++; };

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: "ar-EG", timezoneId: "Africa/Cairo" });
const p = await ctx.newPage();
const errors = [];
p.on("pageerror", (e) => { errors.push(`${e.message.slice(0, process.env.FULLERR ? 900 : 60)} @ ${p.url().replace(BASE, "")}`); if (process.env.FULLERR) console.log("‼ PAGEERR", e.message.slice(0, 300), "@", p.url().replace(BASE, ""), (e.stack || "").slice(0, 400)); });
if (process.env.FULLERR) p.on("console", (m) => { if (m.type() === "error") console.log("CONSOLE:", m.text().slice(0, 1500)); });
const go = async (path) => { await p.waitForLoadState("networkidle").catch(() => {}); return p.goto(BASE + path, { waitUntil: "networkidle" }); };
const alertText = async () => { await p.waitForSelector(".alert.ok, .alert.bad", { timeout: 15000 }); return (await p.locator(".alert.ok, .alert.bad").last().innerText()).trim(); };
const fb = () => p.evaluate(() => [...document.querySelectorAll(".alert.ok, .alert.bad")].map((x) => x.textContent).join("|"));
/** يضغط الزرار ويستنى رسالة جديدة (مش الرسالة القديمة اللي كانت ظاهرة) */
const submit = async (text) => {
  const before = await fb();
  await p.getByRole("button", { name: text, exact: true }).first().click();
  await p.waitForFunction((b) => { const t = [...document.querySelectorAll(".alert.ok, .alert.bad")].map((x) => x.textContent).join("|"); return t && t !== b; }, before, { timeout: 20000 }).catch(() => {});
  await p.waitForLoadState("networkidle"); // ما نسيبش الصفحة وتحديثها لسه شغال (يمنع أخطاء hydration وهمية)
  return alertText();
};
const month = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);
const addM = (m, n) => { const [y, mo] = m.split("-").map(Number); const i = y * 12 + mo - 1 + n; return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`; };
const prevDay5 = `${addM(month, -1)}-05`; // قرار بتاريخ 5 الشهر اللي فات → يبدأ الشهر الحالي

// ── الدخول وتغيير كلمة المرور المؤقتة
await go("/login");
await p.getByLabel("الإيميل").fill(EMAIL);
await p.getByLabel("كلمة المرور").fill(PW);
await p.getByRole("button", { name: "دخول" }).click();
await p.waitForURL((u) => !u.pathname.startsWith("/login"));
await p.waitForLoadState("networkidle");
if (p.url().includes("/account")) {
  await p.getByLabel("كلمة المرور الحالية").fill(PW);
  await p.getByLabel("الجديدة (10 حروف على الأقل)").fill(NEW_PW);
  await p.getByLabel("تأكيد الجديدة").fill(NEW_PW);
  await p.getByRole("button", { name: "حفظ" }).click();
  await p.waitForURL(BASE + "/");
}
ok(p.url() === BASE + "/", "الدخول وتغيير كلمة المرور المؤقتة");

// ── قرار جديد بكود جديد → يسجل الحالة والقرار
await go("/decisions/new");
await p.getByLabel("كود الحالة *").fill("5001");
await p.locator('input[name="name"]').fill("حالة اختبار أولى");
await p.getByLabel("تاريخ القرار").fill(prevDay5);
await p.locator('input[name="amount"]').fill("1000");
await p.locator('input[name="months"]').fill("3");
await p.getByRole("button", { name: "حفظ القرار" }).click();
await p.waitForURL(/\/cases\/5001/);
ok(p.url().includes("/cases/5001"), "قرار جديد بكود جديد سجّل الحالة وفتح ملفها");

// ── قرار متعارض لنفس الخدمة → مرفوض
await go("/decisions/new?code=5001");
await p.getByLabel("تاريخ القرار").fill(prevDay5);
await p.locator('input[name="amount"]').fill("800");
ok((await submit("حفظ القرار")).includes("سارية للحالة"), "منع قرار متعارض لنفس الخدمة");

// ── توليد الشهر → الحالة الجديدة تحتاج تأكيد ولا تُرسل
await go(`/cycle?m=${month}`);
await p.getByRole("button", { name: /^توليد استحقاقات/ }).click();
ok((await alertText()).includes("تم توليد 1"), "توليد استحقاقات الشهر");
await go(`/cycle?m=${month}`);
ok(await p.locator("text=بيانات استلام ناقصة").count() > 0, "الحالة الجديدة: بيانات استلام ناقصة");
ok(await p.getByRole("button", { name: "إرسال المحدد ضمن دفعة" }).isDisabled(), "الإرسال والبيانات ناقصة غير متاح");
await go(`/data?m=${month}`);
ok(await p.locator("td", { hasText: "5001" }).count() > 0, "الحالة نزلت «استكمال البيانات»");

// ── مكالمة التأكيد: بدون طريقة استلام مرفوضة، ثم كاملة
await p.locator("a[href^='/cycle/c']").first().click();
await p.waitForURL(/\/cycle\/c/); await p.waitForLoadState("networkidle");
const entUrl = p.url();
await p.getByLabel("نتيجة المكالمة *").selectOption("updated");
await p.getByLabel("هاتف", { exact: true }).fill("01012345678");
ok((await submit("حفظ النتيجة")).includes("لسه ناقص"), "استكمال جزئي: بيتحفظ والحالة تفضل ناقصة");
await p.goto(entUrl, { waitUntil: "networkidle" });
await p.getByLabel("نتيجة المكالمة *").selectOption("updated");
await p.getByLabel("اسم المستلم").fill("مستلم اختبار");
await p.getByLabel("الرقم القومي / إثبات الشخصية").fill("29001011234567");
await p.getByLabel("موقف الإقامة").selectOption("مصري");
ok((await submit("حفظ النتيجة")).includes("طريقة الاستلام"), "المالي: طريقة الاستلام مطلوبة قبل الإرسال");
await p.getByLabel("طريقة الاستلام").selectOption("محفظة إلكترونية");
await p.getByLabel("رقم الاستلام / المحفظة").fill("01112345678");
await p.locator('input[name="scope"][value="all"]').check(); // للشهر ده واللي بعده (الحالة والقرار)
ok((await submit("حفظ النتيجة")).includes("اكتملت بيانات الاستلام"), "اكتمال البيانات وتحديث MASTER");
// ── تعديل للشهر ده بس: الحالة والقرار مابيتغيروش
await p.goto(entUrl, { waitUntil: "networkidle" });
ok(await p.locator(".month-ov").count() === 0, "التعديل الدائم ماسابش «معدّل للشهر»");
await p.locator("summary", { hasText: "تعديل بيانات الشهر ده بس" }).click();
await p.locator('details input[name="recvName"]').fill("مستلم شهر واحد");
await p.locator('details input[name="amount"]').fill("900");
ok((await submit("حفظ للشهر ده بس")).includes("بس"), "تعديل بيانات ومبلغ الشهر ده بس");
await p.goto(entUrl, { waitUntil: "networkidle" });
const ovTxt = await p.locator("main").innerText();
ok(ovTxt.includes("مستلم شهر واحد") && ovTxt.includes("900") && await p.locator(".month-ov").count() === 1, "الاستحقاق بيعرض بيانات الشهر والقيمة الأصلية");
await go("/cases/5001");
const caseTxt = await p.locator("main").innerText();
ok(!caseTxt.includes("مستلم شهر واحد") && caseTxt.includes("مستلم اختبار"), "ملف الحالة مااتغيرش من تعديل الشهر");
await p.goto(entUrl, { waitUntil: "networkidle" });
ok((await submit("رجوع لبيانات الحالة والقرار")).includes("رجع"), "رجوع الشهر لبيانات الحالة والقرار");
await p.goto(entUrl, { waitUntil: "networkidle" });
ok(await p.locator(".month-ov").count() === 0 && (await p.locator("main").innerText()).includes("1,000"), "الشهر رجع بقيمة القرار");
await go(`/cycle?m=${month}`);
await p.locator("a", { hasText: "تعديل للشهر ده بس" }).first().click(); await p.waitForURL(/edit=1/); await p.waitForLoadState("networkidle");
ok(await p.locator("details#month-edit[open]").count() === 1, "زرار «تعديل للشهر ده بس» من دورة الصرف بيفتح فورم الشهر");

// ── الإرسال في دفعة ثم التحويل
await go(`/cycle?m=${month}`);
await p.locator('input[name="ids"]').first().check();
ok((await submit("إرسال المحدد ضمن دفعة")).includes("أُرسلت 1"), "الإرسال ضمن دفعة");
await go(`/cycle?m=${month}`);
await p.locator("summary", { hasText: "تسجيل التحويل للمحدد" }).click();
await p.locator('input[name="ids"]').first().check();
ok((await submit("حفظ التحويل")).includes("إلزامية"), "التحويل بدون طريقة/مرجع مرفوض");
await p.goto(entUrl, { waitUntil: "networkidle" });
await p.getByLabel("طريقة التحويل *").selectOption("محفظة إلكترونية");
await p.getByLabel("رقم المرجع *").fill("TRX-777");
ok((await submit("حفظ التحويل")).includes("لا يعني الاستلام"), "تسجيل التحويل (لا يعني الاستلام)");

// ── المتابعة: 3 محاولات بدون رد
for (let i = 1; i <= 3; i++) {
  await p.goto(entUrl, { waitUntil: "networkidle" });
  const msg = await submit("لم يرد");
  ok(i < 3 ? msg.includes(`المحاولة ${i}`) : msg.includes("مسؤولية الموظف مستوفاة"), `محاولة متابعة ${i}`);
}

// ── استرداد كامل
await p.goto(entUrl, { waitUntil: "networkidle" });
await p.locator("summary", { hasText: "تسجيل استرداد" }).click();
await p.locator("details[open] select[name=reason]").selectOption("عدم الاستلام خلال المدة");
ok((await submit("حفظ الاسترداد")).includes("كلي"), "الاسترداد الكلي");

// ── الشهر التالي: مش متعلّق على السابق، وبيتشغّل عليه عادي
const next = addM(month, 1);
await go(`/cycle?m=${next}`);
await p.getByRole("button", { name: /^توليد استحقاقات/ }).click(); await p.waitForSelector(".alert.ok"); await p.waitForLoadState("networkidle");
await go(`/cycle?m=${next}`);
ok(await p.locator("text=معلّق على الشهر السابق").count() === 0 && await p.locator("text=مستحق للصرف").count() > 0, "الشهر التالي جاهز للإرسال (مفيش تعليق)");

// ── لا استحقاق بعد نهاية القرار
await go(`/cycle?m=${addM(month, 3)}`);
await p.getByRole("button", { name: /^توليد استحقاقات/ }).click();
ok((await alertText()).includes("لا يُنشأ استحقاق بعد"), "لا استحقاقات بعد نهاية القرار");

// ── التجديد قبل الانتهاء بشهرين
await go(`/renewal?m=${month}`);
ok(await p.locator("text=5001").count() > 0, "القرار يظهر في قائمة التجديد قبل نهايته بشهرين");
await p.locator('input[name="ids"]').first().check();
ok((await submit("إرسال المحدد للتجديد")).includes("أُرسلت 1"), "الإرسال للتجديد");

// ── عملية يدوية بالمنفذ ووقت التسجيل
await go(`/ops?code=5001`);
await p.locator('input[name="typeName"]').fill("مكالمات معرض الملابس");
await p.getByLabel("النتيجة").fill("تم الحجز");
ok((await submit("حفظ العملية")).includes("باسمك"), "تسجيل عملية يدوية");
await go(`/ops`);
ok(await p.locator("td", { hasText: "مكالمات معرض الملابس" }).count() > 0, "العملية ظاهرة في السجل باسم المنفذ ووقت التسجيل");

// ── تعديل بيانات الحالة يحفظ القديم والجديد
await go("/cases/5001/edit");
await p.getByLabel("المحافظة").selectOption("الجيزة");
await p.getByRole("button", { name: "حفظ التعديلات" }).click();
await p.waitForURL(/\/cases\/5001\?saved/);
ok((await p.locator(".chg").first().innerText()).includes("الجيزة"), "سجل تعديل البيانات بالقيمة الجديدة");

// ── التقارير والتصدير والتدقيق
for (const v of ["month", "staff", "ops", "compare"]) { await go(`/reports?view=${v}&m=${month}`); ok(await p.locator(".page-head h1").innerText() === "التقارير", `تقرير: ${v}`); }
const csv = await p.request.get(`${BASE}/api/export/month?m=${month}`);
ok(csv.status() === 200 && (await csv.text()).includes("5001"), "تصدير CSV");
await go("/audit"); ok(await p.locator("td", { hasText: "تسجيل تحويل" }).count() > 0, "سجل التدقيق");
if (SHOTS) { await go(`/?m=${month}`); await p.screenshot({ path: `${SHOTS}/dashboard.png`, fullPage: true }); await go(`/cycle?m=${next}`); await p.screenshot({ path: `${SHOTS}/cycle.png` }); }

// ── الإضافات: عدم الرد لشهرين، تصحيح التحويل، المرفقات، الخدمات غير الشهرية، إعادة إرسال الكارت
const nextEnt = await (async () => { await go(`/cycle?m=${next}`); return p.locator("td.stage-cell a[href^='/cycle/c']").first().getAttribute("href"); })();
await p.locator('input[name="ids"]').first().check();
await submit("إرسال المحدد ضمن دفعة");
await go(nextEnt);
await p.getByLabel("طريقة التحويل *").selectOption("محفظة إلكترونية"); await p.getByLabel("رقم المرجع *").fill("TRX-778");
await submit("حفظ التحويل");
for (let i = 1; i <= 3; i++) { await go(nextEnt); await submit("لم يرد"); }
await go("/renewal?view=noreply");
ok(await p.locator("td", { hasText: "5001" }).count() > 0, "قائمة عدم الرد لشهرين متتاليين");
// ── قائمة الغلق: شهرين ورا بعض بدون رد → غلق الخدمة بسبب + شيت للإيميل
await go("/closing");
ok(await p.locator("td", { hasText: "5001" }).count() > 0, "الخدمة نزلت «قائمة الغلق»");
const clx = await p.request.get(BASE + "/api/export/closing?format=xlsx");
ok(clx.status() === 200 && (await clx.body())[0] === 0x50, "شيت المرشحة للغلق Excel");
await p.locator('input[name="ids"]').first().check();
ok((await submit("غلق الخدمة للمحدد")).includes("اتقفلت 1"), "غلق الخدمة بسبب");
await go(`/closing?view=closed&m=${month}`);
ok(await p.locator("td", { hasText: "5001" }).count() > 0, "الخدمة ظاهرة في «اتقفلت» للإثبات");
await p.goto(entUrl, { waitUntil: "networkidle" });
await p.locator("summary", { hasText: "تصحيح بيانات التحويل" }).click();
await p.locator('details[open] input[name="ref"]').fill("TRX-777-A");
await p.locator('details[open] input[name="reason"]').fill("خطأ في رقم المرجع");
ok((await submit("حفظ التصحيح")).includes("تم تصحيح التحويل"), "تصحيح التحويل (مشرف) مع حفظ القديم");
await go("/cases/5001#files");
const pdf = { name: "receipt.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4\n%test\n") };
await p.locator('input[type="file"][name="file"]').setInputFiles(pdf);
await p.locator('input[name="note"]').last().fill("إيصال استلام");
ok((await submit("رفع")).includes("تم رفع المرفق"), "رفع مرفق على ملف الحالة");
const href = await p.locator("a[href^='/api/files/']").first().getAttribute("href");
ok((await p.request.get(BASE + href)).status() === 200, "فتح المرفق");
ok((await (await ctx.browser().newContext()).request.get(BASE + href)).status() === 401, "المرفق لا يفتح بدون دخول");
// خدمة سكن (تغطية) + كارت لنفس الحالة المؤكدة
await go("/decisions/new?code=5001");
await p.getByLabel("تاريخ القرار").fill(prevDay5);
ok(await p.locator('input[name="confirmCall"][value="1"]').isChecked(), "قرار لحالة مسجلة: اختيار «تنزل استكمال البيانات» ظاهر");
await p.locator('input[name="confirmCall"][value="0"]').check(); // البيانات مؤكدة
const svcVal = async (name) => p.locator('select[name="svc"] option', { hasText: name }).first().getAttribute("value");
await p.locator('select[name="svc"]').selectOption(await svcVal("سكن / دار رعاية"));
await p.locator('input[name="amount"]').fill("2500"); await p.locator('input[name="months"]').fill("3");
await p.getByRole("button", { name: "+ إضافة خدمة" }).click();
await p.locator('select[name="svc"]').nth(1).selectOption(await svcVal("كارت كازيون"));
await p.locator('input[name="amount"]').nth(1).fill("600"); await p.locator('input[name="months"]').nth(1).fill("3");
await p.getByRole("button", { name: "حفظ القرار" }).click(); await p.waitForURL(/cases\/5001\?saved/);
await go(`/cycle?m=${month}`);
await p.getByRole("button", { name: /^توليد استحقاقات/ }).click(); await p.waitForSelector(".alert.ok"); await p.waitForLoadState("networkidle");
await go(`/cycle?m=${next}&kind=service`);
ok(await p.locator("text=مؤجل من").count() > 0, "الشهر اللي ما اتبعتش بيظهر مؤجل في دفعة الشهر اللي بعده");
await go(`/cycle?m=${month}&kind=service`);
await p.locator('input[name="ids"]').first().check();
ok((await submit("تم التنفيذ للمحدد")).includes("نزلت المتابعة"), "تنفيذ خدمة (سكن) ونزولها المتابعة");
await go(`/follow?m=${month}`);
ok(await p.locator("td", { hasText: "سكن" }).count() > 0, "أي خدمة اتبعتت ظاهرة في المتابعة");
await go(`/cycle?m=${month}&kind=card`);
await p.locator('input[name="ids"]').first().check();
await submit("تم إرسال الكارت للمحدد");
await go(`/cycle?m=${month}&kind=card`);
await p.locator("td.stage-cell a[href^='/cycle/c']").first().click(); await p.waitForURL(/\/cycle\/c/); await p.waitForLoadState("networkidle");
await p.locator("summary", { hasText: "إعادة إرسال الكارت" }).click();
await p.locator('details[open] input[name="reason"]').fill("الكارت لم يُشحن");
ok((await submit("إعادة الإرسال")).includes("تمت إعادة إرسال الكارت"), "إعادة إرسال الكارت");


// ── موظف بدور «موظف» لا يقدر يسجل تحويل ولا يفتح الإدارة
await go("/admin/users");
await p.getByLabel("الاسم").fill("موظف اختبار");
await p.locator('input[name="email"]').fill("staff.test@mersal-ngo.org");
await p.getByRole("button", { name: "إضافة" }).click();
await p.waitForSelector(".secret code");
const tmp = (await p.locator(".secret code").innerText()).trim();
const ctx2 = await browser.newContext({ viewport: { width: 400, height: 860 } });
// صلاحيات مخصصة: نقفل «التقارير» عن الموظف ده
await go("/admin/users");
await p.locator("tr", { hasText: "staff.test@mersal-ngo.org" }).getByRole("link", { name: /الصلاحيات/ }).click();
await p.waitForURL(/\/admin\/users\/c/); await p.waitForLoadState("networkidle");
await p.locator('input[name="page"][value="reports"]').uncheck();
ok((await submit("حفظ الصلاحيات")).includes("اتحفظت صلاحيات"), "حفظ صلاحيات مخصصة لموظف");
const s = await ctx2.newPage();
await s.goto(BASE + "/login"); await s.getByLabel("الإيميل").fill("staff.test@mersal-ngo.org"); await s.getByLabel("كلمة المرور").fill(tmp);
await s.getByRole("button", { name: "دخول" }).click(); await s.waitForURL(/account/); await s.waitForLoadState("networkidle");
await s.getByLabel("كلمة المرور الحالية").fill(tmp); await s.getByLabel("الجديدة (10 حروف على الأقل)").fill("Staff-Strong-2026"); await s.getByLabel("تأكيد الجديدة").fill("Staff-Strong-2026");
await s.getByRole("button", { name: "حفظ" }).click(); await s.waitForURL(BASE + "/");
ok(await s.locator(".side nav a", { hasText: "التقارير" }).count() === 0, "الصفحة المقفولة مش ظاهرة في قائمة الموظف");
await s.goto(BASE + "/reports"); await s.waitForURL(/denied/, { timeout: 8000 }).catch(() => {}); ok(s.url().includes("denied"), "الموظف مايقدرش يفتح صفحة مقفولة عنه");
await s.goto(BASE + "/admin/users"); await s.waitForURL(/denied/, { timeout: 8000 }).catch(() => {}); ok(s.url().includes("denied") && await s.locator("text=المستخدمون").locator("xpath=ancestor::table").count() === 0, "الموظف لا يفتح إدارة المستخدمين");
await s.goto(BASE + `/cycle?m=${month}`, { waitUntil: "networkidle" });
ok(await s.locator("summary", { hasText: "تسجيل التحويل" }).count() === 0, "الموظف لا يرى تسجيل التحويل");
ok(await s.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "عرض الموبايل بدون تمرير أفقي");

// ── الحالات والقرارات (بند واحد) + أعمدة الدفعة + Excel
await go("/cases?q=5001");
ok(await p.locator("table.grouped th", { hasText: "البداية" }).count() === 1 && await p.locator("table.grouped th", { hasText: "نص القرار" }).count() === 1, "الحالات: البداية والنهاية ونص القرار ظاهرين");
ok(await p.locator(".tabs a", { hasText: "القرارات" }).count() === 1, "الحالات والقرارات بتابين");
for (const fl of ["start", "end", "res", "recv"]) ok(await p.locator(`form.filters :is(select,input)[name="${fl}"]`).count() === 1, `فلتر الحالات: ${fl}`);
await go(`/cases?end=${addM(month, 2)}`);
ok(await p.locator("table.grouped tbody").count() > 0, "فلتر نهاية القرار بيرجع الحالة");
const cx = await p.request.get(BASE + "/api/export/cases?format=xlsx");
const cxb = await cx.body();
ok(cx.status() === 200 && cxb[0] === 0x50 && cxb[1] === 0x4b, "تصدير Excel للحالات والقرارات بكل البيانات");
await go(`/renewal?view=ending&m=${addM(month, 2)}`);
ok(await p.locator("td", { hasText: "5001" }).count() > 0 && await p.getByRole("button", { name: "إغلاق المحدد كمنتهي" }).count() === 1, "قائمة القرارات اللي بتنتهي في الشهر");
await go(`/cycle?m=${month}`);
const heads = await p.locator(".card table th").allInnerTexts();
ok(["الكود", "الاسم", "رقم الهاتف", "اسم المستلم", "الرقم القومي", "موقف الإقامة", "انتهاء الإقامة", "الخدمة", "التكلفة", "القرار", "بداية القرار", "نهاية القرار"].every((h) => heads.some((x) => x.trim() === h)), "دورة الصرف: كل الأعمدة المطلوبة");
const xl = await p.request.get(BASE + `/api/export/cycle?m=${month}&kind=financial&format=xlsx`);
const xb = await xl.body();
ok(xl.status() === 200 && xb[0] === 0x50 && xb[1] === 0x4b && (xl.headers()["content-type"] || "").includes("spreadsheetml"), "تصدير Excel للدفعة");
// تصحيح بيانات الاستلام من شيت: تصدير دورة الصرف نفسه يترفع زي ما هو ← مفيش أي تعديل
{
  const fs = await import("node:fs"); const os = await import("node:os"); const path = await import("node:path");
  const fx = path.join(os.tmpdir(), `cycle-fix-${Date.now()}.xlsx`); fs.writeFileSync(fx, xb);
  await go("/admin/import");
  const card = p.locator("#recv-fix");
  await card.locator("input[type=file]").setInputFiles(fx);
  await card.getByRole("button", { name: "مراجعة بس" }).click();
  const t = await p.waitForSelector(".toaster .alert, .alert.bad", { timeout: 60000 }).then((x) => x.innerText()).catch(() => "");
  ok(/مراجعة \(لسه ماتحفظش حاجة\)/.test(t) && /0 خدمة هتتعدل/.test(t) && /اتطابق مع خدمة/.test(t), `تصحيح بيانات الاستلام: تصدير دورة الصرف يترفع زي ما هو من غير تعديل (${t.slice(0, 120)})`);
  fs.unlinkSync(fx);
  await go(`/cycle?m=${month}`);
}
const bHref = await p.locator("a", { hasText: "Excel الدفعة" }).first().getAttribute("href").catch(() => null);
ok(!!bHref && (await p.request.get(BASE + bHref)).status() === 200, "تنزيل شيت دفعة مرسلة");
{
  const nB = await p.locator('input[aria-label^="تحديد دفعة"]').count();
  await p.getByLabel("تحديد كل الدفعات").check();
  const mHref = await p.locator("a", { hasText: "Excel واحد للمحدد" }).getAttribute("href").catch(() => null);
  const mr = mHref ? await p.request.get(BASE + mHref) : null;
  const mb = mr ? (await mr.body()).toString("latin1") : "";
  ok(!!mr && mr.status() === 200 && (nB < 2 || mb.includes("xl/worksheets/sheet3.xml")), `تحديد كل الدفعات ← ملف Excel واحد (شيت مجمّع + شيت لكل دفعة) — ${nB} دفعة`);
}
// تعديل جماعي من «الحالات والقرارات»: تصدير الحالات يترفع زي ما هو (عناوين «(للخدمة)») ← مفيش تعديل
{
  const fs = await import("node:fs"); const os = await import("node:os"); const path = await import("node:path");
  const fx = path.join(os.tmpdir(), `cases-fix-${Date.now()}.xlsx`); fs.writeFileSync(fx, cxb);
  await go("/cases");
  await p.locator("#bulk-recv summary").click();
  await p.locator("#bulk-recv input[type=file]").setInputFiles(fx);
  await p.locator("#bulk-recv").getByRole("button", { name: "مراجعة بس" }).click();
  const t = await p.waitForSelector(".toaster .alert, .alert.bad", { timeout: 60000 }).then((x) => x.innerText()).catch(() => "");
  ok(/0 خدمة هتتعدل/.test(t) && /اتطابق مع خدمة/.test(t) && !/مالقيناش صف عناوين/.test(t), `تعديل جماعي من «الحالات والقرارات»: تصدير الحالات بيترفع زي ما هو (${t.slice(0, 140)})`);
  fs.unlinkSync(fx);
  await go(`/cycle?m=${month}`);
}
await go("/decisions/new");
await p.locator('input[name="code"]').fill("5001");
await p.waitForSelector(".case-info .kv", { timeout: 10000 }).catch(() => {});
ok(await p.locator(".case-info", { hasText: "بيانات الحالة من السيستم" }).count() === 1, "فورم القرار يجيب بيانات الحالة من السيستم");

// ── كل تاب بيفتكر فلاتره: دورة الصرف بفلتر ← المتابعة ← رجوع لدورة الصرف من القائمة = نفس الفلتر
await go(`/cycle?m=${month}&stage=missing`);
await p.locator(".side nav").getByRole("link", { name: "المتابعة", exact: true }).click(); await p.waitForURL(/\/follow/);
await p.locator(".side nav").getByRole("link", { name: "دورة الصرف", exact: true }).click(); await p.waitForURL(/\/cycle/); await p.waitForLoadState("networkidle");
ok(p.url().includes("stage=missing") && p.url().includes(`m=${month}`), "الرجوع لتاب من القائمة بيرجّع نفس الفلاتر اللي كانت عليه");
await go(`/cycle?m=${month}`); // من غير فلتر تاني (عشان باقي الاختبارات)

// ── القائمة بتعلّم الصفحة الصح بعد التنقل، واختيار الشهر بيثبت
await go("/");
await p.locator(".side nav").getByRole("link", { name: "المتابعة", exact: true }).click();
await p.waitForURL(/\/follow/); await p.waitForLoadState("networkidle");
ok((await p.locator('.side nav a[aria-current="page"]').innerText()).trim() === "المتابعة", "القائمة الجانبية بتعلّم الصفحة المفتوحة بعد التنقل");
const prevM = addM(month, -1);
await p.locator(".month-select select").selectOption(prevM);
await p.waitForURL(new RegExp(`m=${prevM}`)); await p.waitForLoadState("networkidle");
ok(await p.locator(".month-select select").inputValue() === prevM, "اختيار شهر غير الحالي بيثبت ويفتح بياناته");

// ── المتابعة: طريقة الصرف + فلتر الموقف
await go(`/follow?m=${month}&view=all`);
ok(await p.locator('form.filters :is(select[name="who"] option[value="_none"], .msel:has(input[name="who"]) input[type=checkbox][value="_none"])').count() === 1 && await p.locator("th", { hasText: "المسؤول" }).count() === 1, "المتابعة: فلتر وعمود «المسؤول»");
await go(`/data?m=${month}&view=all`);
ok(await p.locator('form :is(select,input)[name="who"]').count() === 1, "استكمال البيانات: فلتر «المسؤول»");
await go(`/follow?m=${month}&view=all`);
ok(await p.locator("th", { hasText: "طريقة الصرف" }).count() === 1 && await p.locator('form.filters :is(select[name="stage"] option[value="notpaid"], .msel:has(input[name="stage"]) input[type=checkbox][value="notpaid"])').count() === 1, "المتابعة: عمود طريقة الصرف وفلتر الموقف");

// ── التجديد بالكود من خارج القائمة + حالة القرار + فلتر تاريخ القرار + الإيقاف الجماعي
await go(`/renewal?m=${month}&view=soon`);
await p.locator("details.codes-renewal summary").click();
await p.locator('details.codes-renewal textarea[name="codes"]').fill("5001\n99999999");
ok((await submit("إرسال الأكواد للتجديد")).includes("مش مسجلين"), "إرسال أكواد للتجديد من خارج القائمة (والكود الغلط بيتقال)");
await go(`/renewal?m=${month}&view=soon`);
ok(await p.locator("td", { hasText: "5001" }).count() === 0, "اللي اتبعت للتجديد بيطلع من «تنتهي خلال…»");
await go("/decisions/new");
ok(await p.locator('select[name="lineStatus"] option').allInnerTexts().then((x) => ["مستمرة", "متوقفة", "تمت", "استبعاد", "غلق"].every((v) => x.includes(v))), "حالة الخدمة جوه «الخدمات في القرار» بالخمس اختيارات");
await p.locator('input[name="months"]').first().fill("0");
ok(await p.locator('input[name="months"]').first().inputValue() === "0", "مدة القرار بتقبل 0");
await p.locator('input[name="code"]').fill("5099"); await p.waitForTimeout(300);
await p.locator('input[name="name"]').fill("حالة مدة صفر"); await p.getByLabel("تاريخ القرار").fill(prevDay5);
await p.locator('input[name="amount"]').first().fill("0"); await p.locator('input[name="months"]').first().fill("0");
await p.getByRole("button", { name: "حفظ القرار" }).click();
ok(await p.waitForURL(/cases\/5099\?saved/, { timeout: 15000 }).then(() => true, () => false), "قرار بمدة 0 بيتحفظ");
await go(`/cases?from=${month}-01`);
ok(await p.locator('input[name="from"]').inputValue() === `${month}-01`, "فلتر تاريخ القرار");
await go("/cases?q=5001");
const nIds = await p.locator('table.grouped input[name="ids"]').count();
ok(nIds > 0 && await p.getByRole("button", { name: "إيقاف المحدد" }).count() === 1, "تحديد القرارات وزرار «إيقاف المحدد»");
await p.locator('table.grouped input[name="ids"]').first().check();
await p.locator('.bulk-bar input[name="reason"]').fill("اختبار إيقاف جماعي");
ok((await submit("إيقاف المحدد")).includes("متوقفة"), "الإيقاف الجماعي بيغيّر حالة القرار لـ«متوقفة»");

// ── دليل العمل: نافذة منبثقة فيها دورة الحالة
await go("/");
await p.locator(".side nav a", { hasText: "دليل العمل" }).click();
ok(await p.locator("dialog.guide-modal[open] .gm-flow li").count() === 7, "دليل العمل بيفتح نافذة فيها دورة الحالة (7 مراحل مع العيني)");
await p.keyboard.press("Escape");

// ── إضافة مهمة من الأنواع وإسنادها لأكتر من موظف بمدة
await go("/tasks");
const nOps = await p.locator('details.new-task select[name="opType"] option:not([disabled])').count();
ok(nOps >= 60, `أنواع المهام ظاهرة في الاختيارات (${nOps})`);
await p.locator('details.new-task select[name="opType"]').selectOption({ index: 3 });
await p.locator('details.new-task select[name="period"]').selectOption("30");
const people = p.locator("details.new-task .person");
const nPeople = Math.min(2, await people.count());
for (let i = 0; i < nPeople; i++) await people.nth(i).click();
ok((await submit(nPeople > 1 ? `إسناد المهمة لـ ${nPeople} موظفين` : "إنشاء المهمة")).includes(nPeople > 1 ? `لـ ${nPeople} موظفين` : "تم إنشاء المهمة"), "إسناد مهمة من نوع محدد لموظفين بمدة شهر");
await go("/tasks?view=open");
await p.locator('select[name="to"]').selectOption({ index: 1 });
await p.locator('input[name="count"]').fill("2");
ok(/أُسندت [12] مهمة/.test(await submit("إسناد")), "إسناد عدد من المهام مرة واحدة (بدل التحديد واحدة واحدة)");

// ── القرار غير المستمر للحصر بس: بيطلع من استكمال البيانات ودورة الصرف
await go("/decisions/new");
await p.locator('input[name="code"]').fill("5003"); await p.locator('input[name="name"]').fill("حالة حصر");
await p.getByLabel("تاريخ القرار").fill(prevDay5);
await p.locator('input[name="amount"]').first().fill("700"); await p.locator('input[name="months"]').first().fill("3");
await p.getByRole("button", { name: "حفظ القرار" }).click(); await p.waitForURL(/cases\/5003/); await p.waitForLoadState("networkidle");
await go(`/cycle?m=${month}`);
await p.getByRole("button", { name: /^توليد استحقاقات/ }).click(); await p.waitForSelector(".alert.ok, .alert.bad"); await p.waitForLoadState("networkidle");
await go(`/data?m=${month}&view=all`);
const inDataBefore = await p.locator("td", { hasText: "5003" }).count();
await go("/cases?q=5003");
await p.locator('table.grouped input[name="ids"]').first().check();
await p.locator('.bulk-bar select[name="status"]').selectOption("closed");
await p.locator('.bulk-bar input[name="reason"]').fill("حصر فقط");
await submit("إيقاف المحدد");
await go(`/data?m=${month}&view=all`);
const inDataAfter = await p.locator("td", { hasText: "5003" }).count();
await go(`/cycle?m=${month}`);
ok(inDataBefore > 0 && inDataAfter === 0, "القرار «غلق» بيطلع من استكمال البيانات");
const row5003 = p.locator("tr", { has: p.locator("td", { hasText: "5003" }) });
ok(await row5003.count() > 0 && (await row5003.first().innerText()).includes("موقوف"), "القرار «غلق» بيفضل في دورة الصرف بتاعة شهره (جوه المدة) بس «موقوف» ومابيتبعتش");

// ── دورة الصرف: تأجيل للشهر القادم وعدم التسليم (بسبب) + فلاتر الإقامة وطريقة الاستلام
await go("/decisions/new");
await p.locator('input[name="code"]').fill("5004"); await p.locator('input[name="name"]').fill("حالة تأجيل");
await p.getByLabel("تاريخ القرار").fill(prevDay5);
await p.locator('input[name="amount"]').first().fill("650"); await p.locator('input[name="months"]').first().fill("3");
await p.getByRole("button", { name: "حفظ القرار" }).click(); await p.waitForURL(/cases\/5004/); await p.waitForLoadState("networkidle");
await go(`/cycle?m=${month}`);
await p.getByRole("button", { name: /^توليد استحقاقات/ }).click(); await p.waitForSelector(".alert.ok, .alert.bad"); await p.waitForLoadState("networkidle");
await go(`/cycle?m=${month}&q=5004`);
await p.locator('table input[name="ids"]').first().check();
await p.locator(".cycle-actions select").selectOption("defer");
await p.locator('.cycle-actions textarea[name="reason"]').fill("الحالة مسافرة الشهر ده");
ok((await submit("تأجيل المحدد")).includes("اتأجل 1"), "تأجيل حالة للشهر القادم بسبب");
await go(`/cycle?m=${month}&q=5004`);
ok(await p.locator("td", { hasText: "5004" }).count() === 0, "المؤجل طلع من دفعة شهره");
await go(`/cycle?m=${next}&q=5004`);
ok(await p.locator("text=مؤجل من").count() > 0 && await p.locator("text=الحالة مسافرة الشهر ده").count() > 0, "المؤجل ظاهر في الشهر الجاي بالسبب");
await p.locator('table input[name="ids"]').first().check();
await p.locator(".cycle-actions select").selectOption("skip");
await p.locator('.cycle-actions textarea[name="reason"]').fill("رفضت الاستلام");
ok((await submit("تسجيل عدم التسليم")).includes("عدم تسليم"), "عدم تسليم الحالة هذا الشهر بسبب");
await go(`/cycle?m=${next}`);
ok(await p.locator("th", { hasText: "متابعة الشهر اللي فات" }).count() === 1 && await p.locator('form.toolbar :is(select,input)[name="prev"]').count() === 1, "دورة الصرف: عمود وفلتر متابعة الشهر اللي فات");
ok(await p.locator('a[title="فتح الشهر اللي فات"]').count() > 0, "موقف الشهر اللي فات ظاهر لنفس الخدمة");
for (const fl of ["res", "recv", "resexp"]) ok(await p.locator(`form.toolbar :is(select,input)[name="${fl}"]`).count() === 1, `فلتر الدورة: ${fl}`);
await go("/cases");
ok(await p.locator('form.filters select[name="resexp"]').count() === 1, "فلتر انتهاء الإقامة في الحالات");

// ── بيانات الاستلام لكل خدمة لوحدها
await go("/cases/5001");
const blocks = p.locator(".recv-block");
ok(await blocks.count() >= 2, "ملف الحالة: بيانات استلام لكل خدمة");
ok((await blocks.nth(1).innerText()).includes("مستلم اختبار"), "الخدمة الجديدة خدت بيانات استلام آخر خدمة للحالة");
await go("/cases/5001/edit");
const fs = p.locator("fieldset.recv-line");
ok(await fs.count() >= 2, "تعديل البيانات: خانات استلام لكل خدمة");
const svc0 = (await fs.first().locator("legend").innerText()).split(/\n| · /)[0].trim();
await fs.first().locator('select[name$="residencyStatus"]').selectOption("بدون إقامة");
await fs.first().locator('select[name$="recvMethod"]').selectOption("البريد");
await p.getByRole("button", { name: "حفظ التعديلات" }).click(); await p.waitForURL(/\/cases\/5001\?saved/); await p.waitForLoadState("networkidle");
const texts = await p.locator(".recv-block").allInnerTexts();
const mine = texts.find((t) => t.startsWith(svc0)), other = texts.find((t) => !t.startsWith(svc0));
ok(!!mine && mine.includes("بدون إقامة") && mine.includes("البريد") && !!other && other.includes("مصري") && !other.includes("بدون إقامة"), "تعديل إقامة وطريقة استلام خدمة واحدة ما بيغيرش باقي الخدمات");
ok((await p.locator(".chg").first().innerText()).includes(`(${svc0}`), "سجل التعديل باسم الخدمة");
await go(`/cases?q=5001&res=${encodeURIComponent("بدون إقامة")}`);
ok(await p.locator("table.grouped td", { hasText: svc0 }).count() > 0, "فلتر موقف الإقامة على مستوى الخدمة");

// ── تعديل مدة الخدمة (البداية/النهاية/المدة) من صفحة تعديل البيانات
await go("/cases/5001/edit");
const f0 = p.locator("fieldset.recv-line").first();
const end0 = await f0.locator('input[name$="_end"]').inputValue();
const endN = `${addM(end0, 2)}`;
await f0.locator('input[name$="_end"]').fill(endN);
await p.getByRole("button", { name: "حفظ التعديلات" }).click(); await p.waitForTimeout(1200);
ok((await p.locator(".alert.bad").allInnerTexts()).join(" ").includes("سبب تعديل المدة"), "تعديل المدة من غير سبب مرفوض");
await f0.locator('input[name$="_reason"]').fill("خطأ في الإدخال");
await p.getByRole("button", { name: "حفظ التعديلات" }).click(); await p.waitForURL(/\/cases\/5001\?saved/); await p.waitForLoadState("networkidle");
await go("/cases/5001/edit");
ok(await p.locator("fieldset.recv-line").first().locator('input[name$="_end"]').inputValue() === endN, "تعديل نهاية القرار من صفحة تعديل البيانات");

// ── البيانات الأساسية حسب نوع الخدمة: الكارت محتاج الهاتف بس
await go("/decisions/new");
await p.locator('input[name="code"]').fill("5005"); await p.locator('input[name="name"]').fill("حالة كارت بس");
await p.getByLabel("تاريخ القرار").fill(prevDay5);
await p.locator('select[name="svc"]').first().selectOption(await svcVal("كارت كازيون"));
await p.locator('input[name="amount"]').first().fill("500"); await p.locator('input[name="months"]').first().fill("3");
await p.getByRole("button", { name: "حفظ القرار" }).click(); await p.waitForURL(/cases\/5005/); await p.waitForLoadState("networkidle");
await go(`/cycle?m=${month}`);
await p.getByRole("button", { name: /^توليد استحقاقات/ }).click(); await p.waitForSelector(".alert.ok, .alert.bad"); await p.waitForLoadState("networkidle");
await go(`/data?m=${month}&view=all&q=5005`);
const row5005 = await p.locator("tr", { hasText: "5005" }).first().innerText();
ok(row5005.includes("رقم الهاتف") && !row5005.includes("اسم المستلم") && !row5005.includes("الرقم القومي"), "الكارت: الناقص الهاتف بس (مش المستلم ولا الرقم القومي)");
await go("/cases/5005/edit");
await p.getByLabel("هاتف", { exact: true }).fill("01098765432");
await p.getByRole("button", { name: "حفظ التعديلات" }).click(); await p.waitForURL(/\/cases\/5005\?saved/);
await go(`/data?m=${month}&view=all&q=5005`);
ok(await p.locator("td", { hasText: "5005" }).count() === 0, "الكارت بالهاتف بس بيبقى مكتمل ويطلع من استكمال البيانات");

// ── المستخدمون: تغيير كلمة المرور مباشرة ثم الحذف
await go("/admin/users");
const staffRow = p.locator("tr", { hasText: "staff.test@mersal-ngo.org" });
await staffRow.locator("summary", { hasText: "تغيير كلمة المرور" }).click();
await staffRow.locator('input[name="password"]').fill("Direct-Pass-2026"); await staffRow.locator('input[name="password2"]').fill("Direct-Pass-2026");
ok((await submit("حفظ كلمة المرور")).includes("اتغيرت كلمة مرور"), "تغيير كلمة مرور موظف مباشرة");
const c3 = await browser.newContext(); const s3 = await c3.newPage();
await s3.goto(BASE + "/login"); await s3.getByLabel("الإيميل").fill("staff.test@mersal-ngo.org"); await s3.getByLabel("كلمة المرور").fill("Direct-Pass-2026");
await s3.getByRole("button", { name: "دخول" }).click(); await s3.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 15000 }).catch(() => {});
ok(!s3.url().includes("/login") && !s3.url().includes("/account"), "الموظف بيدخل بالكلمة الجديدة على طول من غير تغيير");
await go("/admin/users");
await p.locator("tr", { hasText: "staff.test@mersal-ngo.org" }).locator("summary", { hasText: "حذف" }).click();
ok((await submit("تأكيد الحذف")).includes("اتحذف"), "حذف مستخدم");
await s3.goto(BASE + "/my"); await s3.waitForURL(/login/, { timeout: 15000 }).catch(() => {});
ok(s3.url().includes("/login"), "المستخدم المحذوف اتسجل خروجه ومايقدرش يكمل");
await c3.close();

// ── تعديل بيانات الحالة والاستلام من فورم القرار
await go("/decisions/new?code=5001");
await p.getByRole("button", { name: "تعديل بيانات الحالة / الاستلام" }).click();
await p.locator(".case-edit").getByLabel("المنطقة").fill("منطقة من فورم القرار");
await p.locator('.case-edit input[name="nr_recvName"]').fill("مستلم من فورم القرار");
await p.locator('input[name="confirmCall"][value="0"]').check();
// العيني بيتحوّل للشراء لوحده بعد 40 يوم من تاريخ القرار — التاريخ هنا لازم يكون أحدث من كده
const ikDate = (() => { const t = new Date(); const d5 = new Date(`${prevDay5}T12:00:00`); if ((t - d5) / 86400000 < 35) return prevDay5; const x = new Date(t.getTime() - 30 * 86400000); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`; })();
await p.getByLabel("تاريخ القرار").fill(ikDate);
await p.locator('select[name="svc"]').selectOption(await svcVal("أثاث"));
await p.locator('input[name="amount"]').fill("0"); await p.locator('input[name="months"]').fill("1");
await p.getByRole("button", { name: "حفظ القرار" }).click(); await p.waitForTimeout(800);
ok(p.url().includes("/decisions/new") && await p.locator('input[name="item"]').count() === 1, "الخدمة العينية بتفتح خانة «الصنف المطلوب» وإجبارية");
await p.locator('input[name="item"]').fill("دولاب أثاث");
await p.getByRole("button", { name: "حفظ القرار" }).click(); await p.waitForURL(/cases\/5001\?saved/); await p.waitForLoadState("networkidle");
await p.waitForSelector(".skel-page", { state: "detached", timeout: 30000 }); // لو التنقل علّق، الصفحة بتعيد التحميل لوحدها
const body5001 = await p.locator("main").innerText();
ok(body5001.includes("منطقة من فورم القرار") && body5001.includes("مستلم من فورم القرار"), "تعديل بيانات الحالة والاستلام من فورم القرار");

// ── العيني: خدمة «أثاث» (مرة واحدة) مابتدخلش دورة الصرف — بتروح «تخصيص التبرعات» كبند
await go("/inkind/donation");
const ikRow = () => p.locator("tr", { hasText: "5001" }).filter({ hasText: "أثاث" });
ok(await ikRow().count() === 1, "القرار العيني (مرة واحدة) نزل «تخصيص التبرعات» بند");
ok((await ikRow().first().innerText()).includes("دولاب"), "البند في «تخصيص التبرعات» باسم الصنف اللي اتكتب في القرار");
await ikRow().locator('input[name="ids"]').check();
await p.locator('select[name="op"]').selectOption("to_purchase");
ok((await submit("تحويل للشراء")).includes("اتحول 1"), "تحويل البند يدوي لدورة الشراء");
await go("/inkind/purchase");
await ikRow().locator('input[name="ids"]').first().check();
await p.locator('select[name="op"]').selectOption("to_donation");
await p.locator('input[name="note"]').fill("لقينا سبب مانشتريش");
ok((await submit("رجوع لتخصيص التبرع")).includes("رجع لتخصيص التبرعات"), "رجوع لدورة تخصيص التبرع من الإجراء للمحدد في الشراء");
await go("/inkind/donation");
await ikRow().locator('input[name="ids"]').first().check();
await p.locator('select[name="op"]').selectOption("to_purchase");
ok((await submit("تحويل للشراء")).includes("اتحول 1"), "التحويل للشراء تاني بعد الرجوع");
await go("/inkind/purchase");
await ikRow().locator("a", { hasText: "أثاث" }).first().click(); await p.waitForURL(/\/inkind\/item\//); await p.waitForLoadState("networkidle");
await p.getByLabel("رقم طلب الشراء").first().fill("PO-77");
ok((await submit("تسجيل: تم عمل طلب شراء")).includes("تم تسجيل المرحلة"), "تسجيل طلب الشراء بتاريخه");
await p.locator("summary", { hasText: "إرجاع إلى دورة تخصيص التبرع" }).click();
await p.getByLabel("سبب الإرجاع *").fill("لقينا متبرع");
await p.getByLabel("نتيجة المراجعة *").fill("اتلغى طلب الشراء");
ok((await submit("إرجاع للتبرعات")).includes("رجع لتخصيص التبرعات"), "إرجاع من الشراء للتبرعات بعد المراجعة");
await p.getByLabel("المتبرع / الجهة").fill("متبرع اختبار");
ok((await submit("تسجيل: تم تخصيص التبرع")).includes("تم تسجيل المرحلة"), "تخصيص التبرع");
ok((await submit("تسجيل: استلام التبرع من المتبرع وتوجيهه للحالة مع الحركة")).includes("تم تسجيل المرحلة"), "استلام التبرع وتوجيهه للحركة");
await p.getByLabel("التكلفة (جنيه)").fill("3500");
ok((await submit("تسجيل: تم استلام الخدمة")).includes("تم تسجيل المرحلة"), "تم استلام الخدمة بالتكلفة");
const hist = await p.locator("main").innerText();
ok(hist.includes("PO-77") && hist.includes("لقينا متبرع") && hist.includes("متبرع اختبار"), "سجل البند فيه كل الحركات بتفاصيلها");
await go("/inkind/case/5001");
ok((await p.locator(".kpis").innerText()).includes("3,500") || (await p.locator(".kpis").innerText()).includes("3500"), "صفحة العيني للحالة: المنفذ والتكلفة");
// طلب عيني من سجل العمليات بكود مش مسجل → تبرعات بس
await go("/ops");
await p.locator("summary", { hasText: "تسجيل عملية" }).click();
await p.locator('input[name="typeName"]').fill("تسجيل طلب عيني");
await p.locator('input[name="caseCode"]').fill("77777");
await p.locator('input[name="caseName"]').fill("طلب استفسار جديد");
await p.locator('select[name="category"]').selectOption("ثلاجات");
await p.locator('input[name="item"]').fill("ثلاجة 16 قدم");
await p.locator('input[name="cost"]').fill("9000");
ok((await submit("حفظ العملية")).includes("اتسجل الطلب العيني"), "«تسجيل طلب عيني» من العمليات بكود مش مسجل");
await go("/inkind/donation?dec=0");
ok(await p.locator("tr", { hasText: "77777" }).filter({ hasText: "ثلاجة" }).count() === 1, "الطلب بدون قرار في تخصيص التبرعات");
await p.locator("tr", { hasText: "77777" }).locator('input[name="ids"]').check();
await p.locator('select[name="op"]').selectOption("to_purchase");
ok((await submit("تحويل للشراء")).includes("بالتبرعات بس"), "الطلب بدون قرار مابيتحولش للشراء");
// تودو ليست: تقسيم البند لأصناف — كل صنف بيتعلّم لوحده
await go("/inkind/donation?dec=0");
await p.locator("tr", { hasText: "77777" }).locator("a", { hasText: "ثلاجة" }).first().click(); await p.waitForURL(/\/inkind\/item\//); await p.waitForLoadState("networkidle");
await p.locator("summary", { hasText: "تقسيم البند لأصناف" }).click();
await p.locator('input[name="item_1"]').fill("غسالة");
await p.locator('select[name="cat_1"]').selectOption("غسالات");
await p.locator('select[name="dest_1"]').selectOption("pending");
ok((await submit("تقسيم البند")).includes("اتقسم البند"), "تقسيم البند لأصناف");
await go("/inkind/donation?dec=0");
const todo = p.locator("tr", { hasText: "77777" });
ok(await todo.count() === 1 && await todo.locator('input[name="ids"]').count() === 2, "القايمة تودو ليست: صف واحد للطلب وفيه الصنفين يتعلّموا");
await go("/inkind/reports");
ok((await p.locator("main").innerText()).includes("ثلاجات"), "تقرير العيني حسب نوع الخدمة");
const ikx = await p.request.get(`${BASE}/api/inkind/export?view=report`);
ok(ikx.status() === 200 && (await ikx.body()).length > 1000, "تصدير تقرير العيني Excel");
await go(`/cycle?m=${month}&kind=in_kind`);
ok(await p.locator("tr", { hasText: "5001" }).filter({ hasText: "أثاث" }).count() === 0, "العيني اللي مرة واحدة مش في دورة الصرف");

// ── قرار جديد لحالة مسجلة باختيار «تنزل استكمال البيانات»: البيانات بتفضل، والحالة بتستنى مكالمة تأكيد
await go("/decisions/new?code=5001");
await p.getByLabel("تاريخ القرار").fill(prevDay5);
await p.locator('select[name="svc"]').selectOption(await svcVal("فوط صحية"));
await p.locator('input[name="amount"]').fill("0"); await p.locator('input[name="months"]').fill("3");
await p.getByRole("button", { name: "حفظ القرار" }).click(); await p.waitForURL(/cases\/5001\?saved/);
await go(`/cycle?m=${month}`);
await p.getByRole("button", { name: /^توليد استحقاقات/ }).click(); await p.waitForSelector(".alert.ok"); await p.waitForLoadState("networkidle");
await go(`/data?m=${month}`);
ok((await p.locator("tr", { hasText: "5001" }).allInnerTexts()).join(" ").includes("مكالمة تأكيد البيانات"), "الحالة نزلت «استكمال البيانات» لمكالمة تأكيد رغم إن بياناتها موجودة");
await go(`/cycle?m=${month}&kind=in_kind`);
await p.locator("tr", { hasText: "5001" }).filter({ hasText: "فوط صحية" }).locator("td.stage-cell a").first().click(); await p.waitForURL(/\/cycle\/c/); await p.waitForLoadState("networkidle");
ok((await p.getByLabel("اسم المستلم").inputValue()) === "مستلم من فورم القرار", "البيانات القديمة فضلت زي ما هي (من خدمة عينية قبلها — نفس النوع)");
await p.getByLabel("نتيجة المكالمة *").selectOption("confirmed");
ok((await submit("حفظ النتيجة")).includes("اكتملت بيانات الاستلام"), "مكالمة التأكيد بتطلّع الخدمة من «استكمال البيانات»");

// نفس الخدمة مرتين في نفس القرار (كارتين غذائيين) — مسموح
await go("/decisions/new");
await p.getByLabel("كود الحالة *").fill("5099");
await p.locator('input[name="name"]').fill("حالة خدمة متكررة");
await p.getByLabel("تاريخ القرار").fill(prevDay5);
await p.locator('select[name="svc"]').selectOption(await svcVal("كارت كازيون"));
await p.locator('input[name="amount"]').fill("600"); await p.locator('input[name="months"]').fill("3");
await p.getByRole("button", { name: "+ إضافة خدمة" }).click();
await p.locator('select[name="svc"]').nth(1).selectOption(await svcVal("كارت كازيون"));
await p.locator('input[name="amount"]').nth(1).fill("600"); await p.locator('input[name="months"]').nth(1).fill("3");
await p.getByRole("button", { name: "حفظ القرار" }).click(); await p.waitForURL(/cases\/5099/, { timeout: 20000 }).catch(() => {});
ok(p.url().includes("/cases/5099"), "نفس الخدمة مرتين لنفس الحالة في نفس القرار بتتسجل");

// بيانات استلام الكارت (SMS ومستلمه) مابتتنقلش لخدمة مالية جديدة — حتى لو فتحت «تعديل بيانات الحالة / الاستلام» من غير ما تغيّرها
await go("/cases/5005/edit");
await p.locator('select[name$="_recvMethod"]').first().selectOption("SMS");
await p.locator('input[name$="_recvName"]').first().fill("طفل الكارت");
await p.locator('input[name$="_recvPhone"]').first().fill("01011112222");
await p.getByRole("button", { name: "حفظ التعديلات" }).click(); await p.waitForURL(/\/cases\/5005\?saved/);
await go("/decisions/new?code=5005");
await p.getByLabel("تاريخ القرار").fill(prevDay5);
await p.getByRole("button", { name: "تعديل بيانات الحالة / الاستلام" }).click();
ok(await p.locator('select[name="nr_recvMethod"]').inputValue() === "SMS", "خانات الاستلام في القرار متعبّية من الكارت");
await p.locator('select[name="svc"]').first().selectOption(await svcVal("كفالة شهرية"));
await p.locator('input[name="amount"]').first().fill("700"); await p.locator('input[name="months"]').first().fill("3");
await p.getByRole("button", { name: "حفظ القرار" }).click(); await p.waitForURL(/cases\/5005\?saved/, { timeout: 20000 }).catch(() => {});
const recv5005 = (await (await p.request.get(BASE + "/api/cases/5005")).json()).recv;
const kafala = recv5005.find((r) => r.service === "كفالة شهرية"), card5005 = recv5005.find((r) => r.service.startsWith("كارت"));
ok(kafala && kafala.recvMethod !== "SMS" && kafala.recvName !== "طفل الكارت" && kafala.recvPhone !== "01011112222", `الكفالة الجديدة مابتاخدش SMS ومستلم الكارت (${JSON.stringify(kafala)})`);
ok(card5005?.recvMethod === "SMS" && card5005?.recvName === "طفل الكارت", "الكارت فضل SMS بمستلمه");

// ── قرارات اللجنة من مرسال الأونلاين (سيرفر وهمي — السيرفر لازم يقوم بـ CASES_API_URL=http://127.0.0.1:$CASES_MOCK_PORT و CASES_LINK_SECRET=$CASES_MOCK_SECRET)
if (process.env.CASES_MOCK_PORT) {
  const http = await import("node:http");
  const SECRET = process.env.CASES_MOCK_SECRET;
  let ver = 1;
  const V = () => `2026-12-14T10:00:${String(ver++).padStart(2, "0")}.000`;
  const items = new Map();
  const put = (it) => items.set(it.decision_id, { case_name: "", committee_type: "اللجنة الفرعية", general_status: "موافقة", decision_text: "قرار تجريبي", deleted: false, ...it, version: V() });
  put({ decision_id: 9001, case_code: "6001", case_name: "حالة من اللجنة", decision_date: prevDay5, social_lines: [{ service: "كفالة شهرية", action: "grant", amount: 800, qty: null, months: 3, note: "" }] });
  put({ decision_id: 9002, case_code: "6001", case_name: "حالة من اللجنة", decision_date: prevDay5, general_status: "مستبعدة", social_lines: [{ service: "كفالة شهرية", action: "exclude", amount: null, qty: null, months: null, note: "غلط" }] });
  let socialFrom = "";
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    socialFrom = u.searchParams.get("social_from") || socialFrom;
    if (req.headers["x-integration-secret"] !== SECRET) { res.writeHead(401); return res.end(JSON.stringify({ ok: false, error: "secret" })); }
    const since = u.searchParams.get("updated_since") || "", aid = Number(u.searchParams.get("after_id") || 0);
    const list = [...items.values()].filter((x) => x.version > since || (x.version === since && x.decision_id > aid)).sort((a, b) => (a.version < b.version ? -1 : a.version > b.version ? 1 : a.decision_id - b.decision_id));
    const last = list[list.length - 1];
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true, items: list, has_more: false, next: last ? { updated_since: last.version, after_id: last.decision_id } : { updated_since: since || null, after_id: aid } }));
  }).listen(Number(process.env.CASES_MOCK_PORT));
  const sync = async () => { await go("/committee"); return submit("اسحب دلوقتي"); };
  await sync(); // فتح الصفحة نفسه بيسحب لو آخر سحب عدّى عليه ساعة — فالرسالة ممكن تقول 0 جديد
  await go("/committee");
  ok(await p.locator("tr", { hasText: "#9002" }).count() === 1, "السحب من مرسال الأونلاين: القرارات الجديدة ظهرت في القايمة");
  ok(await p.locator("tr", { hasText: "#9001" }).count() === 1 && (await p.locator("main").innerText()).includes("شهر التنفيذ المستحق"), "القايمة فيها القرار وشهر التنفيذ المستحق");
  await go(`/committee?from=${prevDay5}&to=${prevDay5}`);
  const inDay = await p.locator("tr", { hasText: "#9001" }).count();
  await go(`/committee?from=2020-01-01&to=2020-01-31`);
  ok(inDay === 1 && await p.locator("tr", { hasText: "#9001" }).count() === 0, "فلتر تاريخ القرار في قرارات اللجنة");
  await go(`/committee?from=${prevDay5}&to=${prevDay5}`); // التأكيد من القايمة المتفلترة ← بيرجع لنفس الفلتر
  await p.locator("tr", { hasText: "#9001" }).getByRole("link", { name: "مراجعة وتأكيد" }).click(); await p.waitForURL(/\/committee\/c/); await p.waitForLoadState("networkidle");
  ok(await p.locator('form input[name="amount"], form input[name="months"], form select[name="svc"], form input[name="issueDate"]').count() === 0, "خانات اللجنة (الخدمة/القيمة/المدة/التاريخ) مش قابلة للتعديل في شاشة التأكيد");
  await p.locator('select[name="r0_recvMethod"]').selectOption("البريد");
  await p.locator('input[name="r0_recvName"]').fill("مستلم لجنة");
  await p.getByRole("button", { name: "تأكيد", exact: true }).click(); await p.waitForURL(/\/committee\?done=/, { timeout: 20000 }).catch(() => {});
  ok(p.url().includes("done="), "التأكيد بيسجّل القرار والحالة الجديدة");
  ok(p.url().includes(`from=${prevDay5}`) && p.url().includes(`to=${prevDay5}`), "بعد التأكيد بيرجع للقايمة بنفس الفلاتر");
  await go("/cases/6001");
  const c6001 = await p.locator("main").textContent(); // القرارات في تاب مستخبي
  ok(c6001.includes("كفالة شهرية") && c6001.includes("800"), "القرار اتعمل في السيستم بخدمة وقيمة اللجنة");
  // طلب تصحيح ← معلّق لحد ما يتعدّل في المصدر
  await go("/committee");
  await p.locator("tr", { hasText: "#9002" }).getByRole("link").last().click(); await p.waitForURL(/\/committee\/c/);
  await p.locator('textarea[name="reason"]').fill("السبب مش واضح");
  ok((await submit("طلب تصحيح للجنة")).includes("طلب التصحيح"), "طلب تصحيح للجنة بسبب");
  put({ ...items.get(9002), social_lines: [{ service: "كفالة شهرية", action: "exclude", amount: null, qty: null, months: null, note: "عدم الاستحقاق" }] });
  await sync();
  await go("/committee?tab=pending");
  ok(await p.locator("tr", { hasText: "#9002" }).count() === 1, "بعد ما اتعدّل في مرسال واتسحب رجع لانتظار التأكيد");
  await p.locator("tr", { hasText: "#9002" }).getByRole("link").last().click(); await p.waitForURL(/\/committee\/c/); await p.waitForLoadState("networkidle");
  await p.getByRole("button", { name: "تأكيد", exact: true }).click(); await p.waitForURL(/\/committee\?done=/, { timeout: 20000 }).catch(() => {});
  await go("/cases/6001");
  const c6001x = await p.locator("main").textContent();
  ok(c6001x.includes("استبعاد كفالة شهرية بقرار لجنة"), "قرار الاستبعاد وقّف الخدمة من شهر التنفيذ المستحق");
  ok(/القرارات والخدمات\s*2/.test(await p.getByRole("tablist").first().innerText()) && c6001x.includes("استبعاد بقرار لجنة #9002"), "قرار الاستبعاد بقى قرار في ملف الحالة (سطر «استبعاد»)");
  // تعديل في المصدر بعد التأكيد ← «اتعدّل في المصدر» من غير ما التنفيذ يتغيّر
  put({ ...items.get(9001), social_lines: [{ service: "كفالة شهرية", action: "grant", amount: 950, qty: null, months: 3, note: "" }] });
  await sync();
  await go("/committee?tab=changed");
  ok(await p.locator("tr", { hasText: "#9001" }).count() === 1, "تعديل قرار متأكد في مرسال بيعلّمه «اتعدّل في المصدر»");
  await go("/cases/6001");
  const after = await p.locator("main").textContent();
  ok(after.includes("800") && !after.includes("950"), "التنفيذ ماتغيّرش لوحده (القيمة لسه 800)");
  await go("/my");
  await go("/committee?tab=changed");
  await p.locator("tr", { hasText: "#9001" }).getByRole("link").last().click(); await p.waitForURL(/\/committee\/c/);
  ok((await p.locator(".cmp").innerText()).includes("950"), "النسختين جنب بعض");
  await p.locator('textarea[name="note"]').fill("هتتعدّل من الشهر الجاي");
  ok((await submit("تم التعامل — اعتماد النسخة الجديدة")).includes("المعتمدة"), "المسؤول بيعتمد النسخة الجديدة بملاحظة");
  // قرار جديد لنفس الكود: نفس الخدمة ← القديم يتقفل على آخر شهر اتبعت · خدمة مختلفة ← القديم مايتلمسش
  const todayC = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
  put({ decision_id: 9003, case_code: "5004", decision_date: todayC, social_lines: [{ service: "كفالة شهرية", action: "grant", amount: 900, qty: null, months: 6, note: "" }] });
  put({ decision_id: 9004, case_code: "5004", decision_date: todayC, social_lines: [{ service: "كارت كازيون (الكارت الغذائي)", action: "grant", amount: 400, qty: null, months: 3, note: "" }] });
  await sync();
  const confirmRef = async (ref) => {
    await go("/committee?tab=pending");
    await p.locator("tr", { hasText: `#${ref}` }).getByRole("link").last().click(); await p.waitForURL(/\/committee\/c/); await p.waitForLoadState("networkidle");
    const page = await p.locator("main").innerText();
    await p.locator('select[name="r0_recvMethod"]').selectOption("البريد").catch(() => {});
    await p.locator('input[name="r0_recvName"]').fill("مستلم لجنة").catch(() => {});
    await p.getByRole("button", { name: "تأكيد", exact: true }).click(); await p.waitForURL(/\/committee\?done=/, { timeout: 20000 }).catch(() => {});
    return { page };
  };
  // قرار تاني بنفس الخدمة «خدمة إضافية» ← القديم مايتقفلش
  put({ decision_id: 9008, case_code: "5004", decision_date: todayC, social_lines: [{ service: "كارت كازيون (الكارت الغذائي)", action: "grant", amount: 400, qty: null, months: 3, note: "" }] });
  await sync();
  const r9004 = await confirmRef(9004);
  await go("/committee?tab=pending");
  await p.locator("tr", { hasText: "#9008" }).getByRole("link").last().click(); await p.waitForURL(/\/committee\/c/); await p.waitForLoadState("networkidle");
  await p.locator('input[name="keep0"][value="1"]').check();
  await p.locator('select[name="r0_recvMethod"]').selectOption("البريد").catch(() => {});
  await p.locator('input[name="r0_recvName"]').fill("مستلم لجنة").catch(() => {});
  await p.getByRole("button", { name: "تأكيد", exact: true }).click(); await p.waitForURL(/\/committee\?/, { timeout: 20000 }).catch(() => {});
  ok(p.url().includes("done=") && !(await p.locator(".alert.ok").innerText()).includes("اتقفل القديم"), "«خدمة إضافية»: قرار اللجنة بنفس الخدمة اتسجل والقديم ماتقفلش");
  ok(!r9004.page.includes("بيقفل قرار") && p.url().includes("done="), "قرار لجنة بخدمة مختلفة لنفس الكود بيتضاف من غير مايلمس القديم");
  const r9003 = await confirmRef(9003);
  ok(r9003.page.includes("بيقفل قرار") && p.url().includes("done="), "قرار لجنة بنفس الخدمة: شاشة التأكيد بتقول إن القديم هيتقفل، والتأكيد مش محتاج اعتماد تداخل");
  await go("/cases/5004");
  const c5004 = await p.locator("main").textContent();
  ok(c5004.includes("بقرار لجنة #9003") && c5004.includes("900") && c5004.includes("كارت كازيون"), "القرار القديم بنفس الخدمة اتقفل، والجديد والكارت اتسجلوا");
  // قرار اجتماعي من غير سطور خدمات ← «ناقص الخدمات» والفريق بيختار الخدمات هنا · والأقدم من تاريخ البداية مابيتسحبش
  put({ decision_id: 9005, case_code: "6002", case_name: "حالة من غير خدمات", decision_date: todayC, social: true, decision_text: "التكفل بصرف كفالة معيشية بقيمة 700 جنية لمدة شهرين", social_lines: [] });
  put({ decision_id: 9006, case_code: "6003", decision_date: "2026-11-20", social: true, social_lines: [] });
  await sync();
  ok(/^\d{4}-\d{2}-\d{2}$/.test(socialFrom), "السحب بيبعت social_from لمرسال الأونلاين");
  await go("/committee?tab=pending");
  ok((await p.locator("tr", { hasText: "#9005" }).innerText()).includes("ناقص الخدمات"), "القرار الاجتماعي اللي جه من غير خدمات بيظهر «ناقص الخدمات»");
  ok(await p.locator("tr", { hasText: "#9006" }).count() === 0, "القرار اللي من غير خدمات وقبل تاريخ البداية مابيتسحبش");
  await p.locator("tr", { hasText: "#9005" }).getByRole("link").last().click(); await p.waitForURL(/\/committee\/c/); await p.waitForLoadState("networkidle");
  ok(await p.getByRole("button", { name: "تأكيد", exact: true }).isDisabled(), "مينفعش يتأكد قبل اختيار الخدمات");
  await p.locator('select[name="l0_service"]').selectOption("كفالة شهرية");
  await p.locator('input[name="l0_amount"]').fill("700");
  await p.locator('input[name="l0_months"]').fill("2");
  ok((await submit("حفظ الخدمات")).includes("اتحفظت 1 خدمة"), "اختيار الخدمات من نص القرار");
  await go(p.url().replace(BASE, ""));
  await p.locator('select[name="r0_recvMethod"]').selectOption("البريد");
  await p.locator('input[name="r0_recvName"]').fill("مستلم لجنة");
  await p.getByRole("button", { name: "تأكيد", exact: true }).click(); await p.waitForURL(/\/committee\?done=/, { timeout: 20000 }).catch(() => {});
  ok(p.url().includes("done="), "التأكيد بالخدمات اللي اتختارت هنا");
  await go("/cases/6002");
  ok((await p.locator("main").textContent()).includes("700"), "القرار اتسجل بالخدمة والقيمة اللي اتختارت");
  // قرار فيه صرف من اللجنة + خدمة في النص مش في السطور (استبعاد) ← الفريق بيضيفها، والاتنين بيتسجلوا · والحالة القديمة تختار تنزل تأكيد البيانات
  put({ decision_id: 9007, case_code: "6002", decision_date: todayC, decision_text: "صرف كارت غذائي 300 لمدة شهرين واستبعاد الكفالة", social_lines: [{ service: "كارت كازيون (الكارت الغذائي)", action: "grant", amount: 300, qty: null, months: 2, note: "" }] });
  await sync();
  await go("/committee?tab=pending");
  await p.locator("tr", { hasText: "#9007" }).getByRole("link").last().click(); await p.waitForURL(/\/committee\/c/); await p.waitForLoadState("networkidle");
  ok((await p.locator("main").innerText()).includes("خدمة ناقصة؟"), "قرار ليه سطور: فيه «خدمة ناقصة؟» لإضافة خدمة من نص القرار");
  await p.locator('select[name="l0_service"]').selectOption("كفالة شهرية");
  await p.locator('select[name="l0_action"]').selectOption("exclude");
  ok((await submit("حفظ الخدمات")).includes("اتحفظت 1 خدمة"), "إضافة الاستبعاد الناقص");
  await go(p.url().replace(BASE, ""));
  ok((await p.locator("main").innerText()).includes("مضافة هنا من نص القرار"), "الخدمة المضافة متعلّمة في التنفيذ");
  ok(await p.locator('input[name="confirmCall"][value="1"]').isChecked(), "الحالة القديمة: اختيار «تنزل استكمال البيانات» ظاهر في تأكيد قرار اللجنة");
  await p.getByRole("button", { name: "تأكيد", exact: true }).click(); await p.waitForURL(/\/committee\?done=/, { timeout: 20000 }).catch(() => {});
  ok(p.url().includes("done="), "تأكيد قرار اللجنة بالصرف والاستبعاد المضاف");
  await go("/cases/6002");
  const c6002 = await p.locator("main").textContent();
  ok(c6002.includes("كارت كازيون") && c6002.includes("استبعاد بقرار لجنة #9007") && c6002.includes("مكالمة تأكيد البيانات"), "الصرف والاستبعاد اتسجلوا في نفس القرار، والحالة نزلت لمكالمة تأكيد البيانات");
  // اللجنة سمّعت الاستبعاد «صرف» ← تنبيه + «دي استبعاد مش صرف» ← بيتسجل استبعاد
  put({ decision_id: 9010, case_code: "6011", decision_date: todayC, decision_text: "التكفل بالعلاج (استبعاد الحالة من الكارت الغذائي لعدم الاستحقاق)", social_lines: [{ service: "كارت كازيون (الكارت الغذائي)", action: "grant", amount: null, qty: 1, months: 12, note: "" }] });
  // تجديد لقرار قديم بنفس الخدمة اتبعت للتجديد واتوقف ← «تجديد لقرار …» والقديم يبقى «تم التجديد»
  if (process.env.DATABASE_URL) {
    const { PrismaClient } = createRequire(import.meta.url)("@prisma/client");
    const db = new PrismaClient();
    const card = await db.service.findFirst({ where: { name: "كارت كازيون (الكارت الغذائي)" } });
    await db.case.create({ data: { code: "6010", name: "حالة تجديد" } });
    await db.decision.create({ data: { no: "OLD-6010", caseCode: "6010", issueDate: new Date(Date.now() - 300 * 864e5), status: "stopped", renewalStatus: "sent",
      lines: { create: [{ caseCode: "6010", serviceId: card.id, amount: 400, months: 12, startMonth: addM(month, -11), endMonth: month, status: "stopped", stoppedAt: new Date() }] } } });
    await db.$disconnect();
    put({ decision_id: 9009, case_code: "6010", decision_date: todayC, social_lines: [{ service: "كارت كازيون (الكارت الغذائي)", action: "grant", amount: 400, qty: null, months: 6, note: "" }] });
  }
  await sync();
  await go("/committee?tab=pending");
  await p.locator("tr", { hasText: "#9010" }).getByRole("link").last().click(); await p.waitForURL(/\/committee\/c/); await p.waitForLoadState("networkidle");
  ok((await p.locator("main").innerText()).includes("نص القرار فيه «استبعاد»"), "تنبيه: نص القرار فيه استبعاد واللجنة باعتة الخدمة صرف");
  ok((await submit("دي استبعاد مش صرف")).includes("اتسجلت «استبعاد»"), "تصحيح الإجراء لاستبعاد");
  await go(p.url().replace(BASE, ""));
  ok((await p.locator("main").innerText()).includes("اتصحّح هنا"), "السطر متعلّم إنه اتصحّح");
  await p.getByRole("button", { name: "تأكيد", exact: true }).click(); await p.waitForURL(/\/committee\?done=/, { timeout: 20000 }).catch(() => {});
  await go("/cases/6011");
  ok((await p.locator("main").textContent()).includes("استبعاد بقرار لجنة #9010"), "بعد التصحيح اتسجل استبعاد مش صرف");
  // قدّام كل كود: موجودة في الملف ولا جديدة + «إلغاء — غير تابع للإدارة» (مابيتسحبش، والتحديث من مرسال مابيرجّعهوش)
  put({ decision_id: 9011, case_code: "6012", decision_date: todayC, social_lines: [{ service: "كارت كازيون (الكارت الغذائي)", action: "grant", amount: 400, qty: null, months: 6, note: "" }] });
  put({ decision_id: 9012, case_code: "6011", decision_date: todayC, social_lines: [{ service: "كارت كازيون (الكارت الغذائي)", action: "grant", amount: 400, qty: null, months: 3, note: "" }] });
  await sync();
  await go("/committee?tab=pending");
  const r9011 = await p.locator("tr", { hasText: "#9011" }).innerText(), r9012 = await p.locator("tr", { hasText: "#9012" }).innerText();
  ok(r9011.includes("جديدة — مش في الملف") && r9012.includes("موجودة في الملف"), "قرارات اللجنة: قدّام كل كود موجودة في الملف ولا جديدة");
  await go("/committee?tab=pending&ex=0");
  ok(await p.locator("tr", { hasText: "#9011" }).count() === 1 && await p.locator("tr", { hasText: "#9012" }).count() === 0, "فلتر «الحالة في الملف»: الجديدة بس");
  p.once("dialog", (d) => d.accept());
  const dm = await (async () => { const b = await fb(); await p.locator("tr", { hasText: "#9011" }).getByRole("button", { name: "إلغاء — غير تابع للإدارة" }).click();
    await p.waitForFunction((x) => { const t = [...document.querySelectorAll(".alert.ok, .alert.bad")].map((e) => e.textContent).join("|"); return t && t !== x; }, b, { timeout: 20000 }).catch(() => {}); await p.waitForLoadState("networkidle"); return fb(); })();
  ok(dm.includes("اتلغى قرار اللجنة #9011"), `إلغاء قرار اللجنة — غير تابع للإدارة (${dm.slice(0, 120)})`);
  put({ decision_id: 9011, case_code: "6012", decision_date: todayC, decision_text: "اتعدّل في مرسال", social_lines: [{ service: "كارت كازيون (الكارت الغذائي)", action: "grant", amount: 500, qty: null, months: 6, note: "" }] });
  await sync();
  await go("/committee?tab=dismissed");
  ok((await p.locator("tr", { hasText: "#9011" }).count()) === 1, "القرار الملغي بيفضل في «غير تابع للإدارة» حتى لو اتعدّل في مرسال");
  await go("/committee?tab=pending");
  ok((await p.locator("tr", { hasText: "#9011" }).count()) === 0, "القرار الملغي مش في «في انتظار التأكيد»");
  if (process.env.DATABASE_URL) {
    const r9009 = await confirmRef(9009);
    ok(r9009.page.includes("تجديد لقرار OLD-6010 (") && r9009.page.includes("قرارات الحالة المتسجلة في السيستم"), "قرار اللجنة بيقول إنه تجديد للقرار القديم وبيعرض قرارات الحالة");
    await go("/cases/6010");
    ok((await p.locator("main").textContent()).includes("تم التجديد"), "القرار القديم بقى «تم التجديد»");
  }
  const audit = await (await p.request.get(BASE + "/api/audit/decisions")).json();
  const a9001 = audit.items.find((x) => x.committee_ref === 9001);
  ok(a9001 && a9001.confirmed_by && a9001.confirmed_at && a9001.source_version && a9001.pulled_at && a9001.source_changed_at && "correction_requested" in a9001, "واجهة المراجعة /api/audit/decisions فيها كل الحقول");
  ok(audit.items.find((x) => x.committee_ref === 9002)?.correction_reason === "السبب مش واضح", "طلب التصحيح وسببه في واجهة المراجعة");
  ok((await (await ctx.browser().newContext()).request.get(BASE + "/api/audit/decisions")).status() === 401, "واجهة المراجعة مقفولة من غير دخول أو توكن");
  srv.close();
}

// ── مراجعة الجودة: حالات التحقق اللي في المواصفات (بيانات متجهزة في القاعدة مباشرة)
if (process.env.DATABASE_URL) {
  const { PrismaClient } = createRequire(import.meta.url)("@prisma/client");
  const db = new PrismaClient();
  const svc = await db.service.findFirst({ where: { name: "كفالة شهرية" } });
  const now = Date.now(), D = (d) => new Date(now - d * 864e5);
  const mk = async (code, attempts, extra = {}) => {
    await db.case.create({ data: { code, name: `جودة ${code}` } });
    const d = await db.decision.create({ data: { no: `QA-${code}`, caseCode: code, issueDate: D(40) } });
    const l = await db.decisionLine.create({ data: { decisionId: d.id, caseCode: code, serviceId: svc.id, amount: 500, months: 6, startMonth: addM(month, -1), endMonth: addM(month, 4) } });
    const e = await db.entitlement.create({ data: { lineId: l.id, decisionId: d.id, caseCode: code, month, baseAmount: 500, amount: 500, sentAt: D(1), ...extra } });
    for (const a of attempts) await db.contactAttempt.create({ data: { entitlementId: e.id, kind: "confirm", answered: a.answered, result: a.answered ? "تم الرد" : "لا يرد", createdAt: a.at } });
  };
  await mk("7001", [{ answered: true, at: new Date(now) }]); // أول مكالمة بعد الإرسال
  await mk("7002", [{ answered: false, at: D(4) }, { answered: false, at: D(3) }, { answered: false, at: D(2) }]); // لا رد واتصرف من غير تأكيد
  await mk("7003", []); // من غير تاريخ مكالمة
  const res = async (code, item) => (await db.qaResult.findFirst({ where: { itemCode: item, sampleCase: { caseCode: code } }, orderBy: { sampleCase: { sample: { no: "desc" } } } }));
  const newSample = async () => {
    await go("/quality");
    await p.locator('select[name="month"]').selectOption(month);
    await p.locator('input[name="size"]').fill("500");
    await p.getByRole("button", { name: "اختيار العينة وتقييمها" }).click();
    await p.waitForURL(/\/quality\/samples\/c/, { timeout: 60000 }); await p.waitForLoadState("networkidle");
    return p.url();
  };
  const s1 = await newSample();
  ok((await p.locator("main").innerText()).includes("العينة مقفولة"), "العينة اتعملت واتحفظت (مقفولة) ومعاها التغطية");
  ok((await res("7001", "ك-06"))?.proposed === "fail", "ك-06: أول مكالمة بعد الإرسال ← غير مطابق");
  ok((await res("7002", "ك-09"))?.proposed === "fail", "ك-09: لا رد واتصرف ← غير مطابق");
  ok((await res("7003", "ك-06"))?.proposed === "nv", "ك-06: من غير تاريخ مكالمة ← غير قابل للتحقق");
  const h = await res("7001", "ك-05");
  ok(h && h.proposed === null, "البنود البشرية بتظهر للمراجع فاضية");
  // المراجع مايراجعش عملية شارك فيها (المدير نفّذ عمليات الاختبار اللي فاتت)
  const own = await db.qaSampleCase.findFirst({ where: { sample: { no: (await db.qaSample.findFirst({ orderBy: { no: "desc" } })).no }, staffIds: { has: (await db.user.findFirst({ where: { email: EMAIL } })).id } } });
  if (own) { await go(`/quality/samples/${own.sampleId}/${own.id}`); ok((await p.locator("main").innerText()).includes("مينفعش تراجعها") && await p.getByRole("button", { name: "حفظ واعتماد" }).count() === 0, "المراجع مايقدرش يراجع عملية هو نفذها"); }
  const reviewOf = async (code) => { await go(s1.replace(BASE, "")); await p.locator("tr", { hasText: code }).getByRole("link", { name: "مراجعة" }).click(); await p.waitForURL(/\/quality\/samples\/c\w+\/c/); await p.waitForLoadState("networkidle"); };
  await reviewOf("7002");
  await p.getByLabel("حكم ك-09").selectOption("ok");
  ok((await submit("حفظ")).includes("لازم تكتب سبب"), "تغيير الحكم الآلي من غير سبب مرفوض");
  await reviewOf("7001");
  ok((await submit("حفظ واعتماد")).includes("اتعتمدت"), "اعتماد الحالة بيعمل الملاحظات");
  const f7001 = () => db.qaFinding.count({ where: { caseCode: "7001", itemCode: "ك-06" } });
  ok(await f7001() === 1, "«غير مطابق» اتحول لملاحظة بعد الاعتماد");
  await go(s1.replace(BASE, ""));
  await submit(`اعتماد كل المقترح (${await db.qaSampleCase.count({ where: { sample: { id: s1.split("/").pop() }, approvedAt: null } })})`);
  ok(await f7001() === 1, "اعتماد نفس الحالة مرتين ما سجلش نفس الملاحظة مرتين");
  ok((await db.qaFinding.findFirst({ where: { caseCode: "7003", itemCode: "ك-06" } }))?.severity === "minor", "«غير قابل للتحقق» ← ملاحظة قصور توثيق بسيطة");
  await newSample();
  await submit(`اعتماد كل المقترح (${await db.qaSampleCase.count({ where: { sample: { id: p.url().split("/").pop() }, approvedAt: null } })})`);
  ok(await f7001() === 1, "ملاحظة مفتوحة على نفس الحالة والبند ← مفيش ملاحظة جديدة في عينة تانية");
  await go(`/quality/reports?m=${month}`);
  ok((await p.locator("main").innerText()).includes("غير قابل للتحقق"), "تقرير الالتزام بيعرض «غير قابل للتحقق» لوحده");
  // الإجراء التصحيحي: الإغلاق محتاج إعادة مراجعة، وتعديل المغلقة محتاج سبب
  const fd = await db.qaFinding.findFirst({ where: { caseCode: "7001", itemCode: "ك-06" } });
  await go(`/quality/findings/${fd.id}`);
  await p.locator('select[name="status"]').selectOption("closed");
  ok((await submit("حفظ")).includes("إعادة المراجعة"), "مينفعش تتقفل الملاحظة من غير نتيجة إعادة المراجعة");
  await p.locator('input[name="rereviewResult"]').fill("اتراجعت والمكالمة بقت قبل الإرسال");
  ok((await submit("حفظ")).includes("اتحفظ"), "الإغلاق بنتيجة إعادة المراجعة");
  await go(`/quality/findings/${fd.id}`);
  await p.locator('textarea[name="rootCause"]').fill("ضغط شغل");
  ok((await submit("حفظ")).includes("محتاج سبب"), "تعديل ملاحظة مغلقة من غير سبب مرفوض");
  await p.locator('input[name="editReason"]').fill("استكمال التحليل");
  ok((await submit("حفظ")).includes("اتحفظ"), "تعديل ملاحظة مغلقة بسبب بيتسجل");
  await newSample();
  await submit(`اعتماد كل المقترح (${await db.qaSampleCase.count({ where: { sample: { id: p.url().split("/").pop() }, approvedAt: null } })})`);
  ok((await db.qaFinding.findFirst({ where: { caseCode: "7001", itemCode: "ك-06" }, orderBy: { no: "desc" } }))?.status === "recurring", "ملاحظة مغلقة على نفس الحالة والبند ← الجديدة «متكررة»");
  const xl = await p.request.get(BASE + `/api/quality/export?kind=report&m=${month}`);
  ok(xl.status() === 200 && (xl.headers()["content-type"] ?? "").includes("spreadsheet"), "تصدير تحليل الجودة Excel");
  await db.$disconnect();
}

// ── ↩️ تراجع كامل عن أي عملية (من سجل تغييرات الصفوف): تعديل بيانات حالة ← تراجع ← البيانات رجعت والعملية اتشالت
if (process.env.DATABASE_URL) {
  const { PrismaClient } = createRequire(import.meta.url)("@prisma/client");
  const db = new PrismaClient();
  const before = await db.case.findUnique({ where: { code: "5004" } });
  await go("/cases/5004/edit");
  await p.locator('input[name="notes"], textarea[name="notes"]').first().fill("ملاحظة للتراجع " + Date.now());
  await p.getByRole("button", { name: "حفظ التعديلات" }).click(); await p.waitForURL(/\/cases\/5004\?saved/); await p.waitForLoadState("networkidle");
  const mid = await db.case.findUnique({ where: { code: "5004" } });
  const op = await db.operation.findFirst({ where: { caseCode: "5004", type: "تحديث بيانات حالة" }, orderBy: { createdAt: "desc" } });
  const nChg = await db.caseChange.count({ where: { caseCode: "5004" } });
  ok(mid.notes !== before.notes && !!op?.txid, "تعديل بيانات الحالة اتسجل عملية ليها رقم للتراجع");
  await go(`/ops?q=5004&m=${month}`);
  const row = p.locator("tr", { hasText: "تحديث بيانات حالة" }).first();
  await row.locator("summary").click();
  p.once("dialog", (d) => d.accept());
  const msg = await (async () => { const b = await fb(); await row.getByRole("button", { name: /تراجع كامل/ }).click();
    await p.waitForFunction((x) => { const t = [...document.querySelectorAll(".alert.ok, .alert.bad")].map((e) => e.textContent).join("|"); return t && t !== x; }, b, { timeout: 20000 }).catch(() => {}); return fb(); })();
  const after = await db.case.findUnique({ where: { code: "5004" } });
  ok(msg.includes("تم التراجع") && after.notes === before.notes && !(await db.operation.findUnique({ where: { id: op.id } })) && await db.caseChange.count({ where: { caseCode: "5004" } }) < nChg,
    `التراجع الكامل عن «تحديث بيانات حالة» بيرجّع البيانات وسجل التعديل ويشيل العملية (${msg.slice(0, 120)})`);
  // تعارض: عملية أحدث على نفس البيانات بتمنع التراجع عن الأقدم لحد ما يتراجع عنها
  await go("/cases/5004/edit");
  await p.locator('input[name="notes"], textarea[name="notes"]').first().fill("أول تعديل");
  await p.getByRole("button", { name: "حفظ التعديلات" }).click(); await p.waitForURL(/\/cases\/5004\?saved/);
  await go("/cases/5004/edit");
  await p.locator('input[name="notes"], textarea[name="notes"]').first().fill("تاني تعديل");
  await p.getByRole("button", { name: "حفظ التعديلات" }).click(); await p.waitForURL(/\/cases\/5004\?saved/);
  await go(`/ops?q=5004&m=${month}`);
  const older = p.locator("tr", { hasText: "تحديث بيانات حالة" }).nth(1);
  await older.locator("summary").click();
  p.once("dialog", (d) => d.accept());
  const b2 = await fb(); await older.getByRole("button", { name: /تراجع كامل/ }).click();
  await p.waitForFunction((x) => { const t = [...document.querySelectorAll(".alert.ok, .alert.bad")].map((e) => e.textContent).join("|"); return t && t !== x; }, b2, { timeout: 20000 }).catch(() => {});
  ok((await fb()).includes("مينفعش التراجع الكامل") && (await db.case.findUnique({ where: { code: "5004" } })).notes === "تاني تعديل", "التراجع عن عملية بعدها تعديل أحدث على نفس البيانات بيترفض برسالة فيها العملية الأحدث");
  await db.$disconnect();
}

// ── تقرير الاسترداد: رفع ← معاينة (المرفوض بالأحمر) ← تأكيد السليم ← خصم على الموظف + تعويض «بدل استرداد شهر …» + تكرار ← قائمة الغلق
if (process.env.DATABASE_URL) {
  const { PrismaClient } = createRequire(import.meta.url)("@prisma/client");
  const db = new PrismaClient();
  const svc = await db.service.findFirst({ where: { name: "كفالة شهرية" } });
  const staff = await db.user.create({ data: { email: `refund-staff-${Date.now()}@x.org`, name: "موظفة بيانات", passwordHash: "x" } });
  const RM = addM(month, -1); // شهر التقرير
  const mk = async (code, months) => {
    await db.case.create({ data: { code, name: `حالة استرداد ${code}`, phone: "01000000000" } });
    const d = await db.decision.create({ data: { no: `RF-${code}`, caseCode: code, issueDate: new Date(Date.now() - 200 * 864e5), status: "active",
      lines: { create: [{ caseCode: code, serviceId: svc.id, amount: 500, months: 12, startMonth: addM(month, -6), endMonth: addM(month, 5), recvName: "مستلم", recvPhone: "01000000000" }] } }, include: { lines: true } });
    const ents = {};
    for (const m of months) {
      const e = await db.entitlement.create({ data: { lineId: d.lines[0].id, decisionId: d.id, caseCode: code, month: m, baseAmount: 500, amount: 500, sentAt: new Date(`${m}-10T10:00:00Z`) } });
      await db.transfer.create({ data: { entitlementId: e.id, amount: 500, method: "محفظة", date: new Date(`${m}-10`), ref: `TR-${code}-${m}` } });
      ents[m] = e;
    }
    return ents;
  };
  await mk("6100", [RM]);
  // آخر حد عدّل رقم الهاتف قبل الصرف = الموظفة ← الخصم يتسجل عليها
  await db.caseChange.create({ data: { caseCode: "6100", userId: staff.id, source: "تعديل بيانات", diffs: [{ field: "phone", label: "رقم الهاتف", old: "011", new: "01000000000" }], createdAt: new Date(`${RM}-02T10:00:00Z`) } });
  const e6101 = await mk("6101", [addM(month, -3), addM(month, -2), RM]);
  for (const m of [addM(month, -3), addM(month, -2)])
    await db.refund.create({ data: { entitlementId: e6101[m].id, caseCode: "6101", month: m, transferAmount: 500, amount: 500, date: new Date(`${m}-20`), reason: "المستفيد سافر", reasonKey: "travel", type: "full", settlement: "settled", userId: staff.id, actionKey: "none" } });
  const fs = await import("node:fs"); const os = await import("node:os"); const path = await import("node:path");
  const csv = ["الكود,المبلغ المسترد,الخدمة المستردة,سبب الاسترداد,الإجراء المتخذ",
    "6100,500,كفالة شهرية,خطأ في البيانات — رقم الهاتف,تعويض الحالة",
    "6101,200,كفالة شهرية,المستفيد سافر,تعويض الحالة",
    "6100,100,كفالة شهرية,خطأ في البيانات — رقم الهاتف,",
    "99999,100,كفالة شهرية,المستفيد سافر,",
    "6101,900,بدل حفاضات,سبب مش موجود,"].join("\n");
  const fx = path.join(os.tmpdir(), `refunds-${Date.now()}.csv`); fs.writeFileSync(fx, "\uFEFF" + csv);
  const tpl = await p.request.get(BASE + "/api/export/refund-template?format=xlsx");
  ok(tpl.status() === 200 && (await tpl.body())[0] === 0x50, "تحميل نموذج تقرير الاسترداد");
  await go(`/refunds?m=${RM}`);
  await p.locator('input[type="file"][name="file"]').setInputFiles(fx);
  await p.getByRole("button", { name: "رفع ومعاينة" }).click();
  await p.waitForURL(/report=/, { timeout: 30000 }).catch(() => {}); await p.waitForLoadState("networkidle");
  const prev = await p.locator("main").innerText();
  ok(prev.includes("2 صف سليم") && prev.includes("3 صف فيه مشكلة") && prev.includes("الكود مش موجود") && prev.includes("الصف متكرر") && prev.includes("مش من القايمة المعتمدة") && prev.includes("مش متصرفة للكود")
    && await p.locator("tr.row-bad").count() === 3, `معاينة تقرير الاسترداد: السليم والمرفوض بالسبب (${prev.slice(prev.indexOf("معاينة"), prev.indexOf("معاينة") + 200).replace(/\s+/g, " ")})`);
  const rej = await p.request.get(BASE + `/api/export/refund-rejected?format=xlsx&id=${new URL(p.url()).searchParams.get("report")}`);
  ok(rej.status() === 200, "تحميل الصفوف المرفوضة");
  const applied = await submit("تأكيد الصفوف السليمة (2)");
  ok(applied.includes("اتسجل 2 استرداد") && applied.includes("خصم على موظف في 1") && applied.includes("1 تعويض") && applied.includes("مرشح للغلق"), `تأكيد تقرير الاسترداد (${applied.slice(0, 200)})`);
  const r6100 = await db.refund.findFirst({ where: { caseCode: "6100" } });
  const fnd = r6100?.findingId ? await db.qaFinding.findUnique({ where: { id: r6100.findingId } }) : null;
  ok(r6100?.type === "full" && r6100.staffId === staff.id && r6100.staffPart === "data" && r6100.points === 2 && fnd?.source === "refund" && r6100.ref === `TR-6100-${RM}`,
    "خطأ بيانات ← الخصم على الموظفة اللي عدّلت رقم الهاتف (تقييم البيانات) + مربوط بمرجع التحويل");
  const comp = r6100?.compEntitlementId ? await db.entitlement.findUnique({ where: { id: r6100.compEntitlementId }, include: { line: true } }) : null;
  ok(comp && comp.month === month && Number(comp.amount) === 500 && comp.line.note.startsWith("بدل استرداد شهر") && comp.line.note.includes(RM.slice(0, 4)) && comp.line.serviceId === svc.id,
    `«تعويض الحالة» ← الكود في الشهر الجاري بنفس الخدمة والمبلغ تحت «بدل استرداد شهر …» (${comp?.line.note})`);
  const r6101 = await db.refund.findFirst({ where: { caseCode: "6101", month: RM } });
  ok(r6101?.type === "partial" && !r6101.actionKey && !r6101.compEntitlementId && !r6101.staffId, "استرداد جزئي + سبب مش راجع لموظف + التعويض مستني قرار قائمة الغلق");
  await go("/closing?view=refunds");
  const cl = await p.locator("main").innerText();
  ok(cl.includes("6101") && cl.includes("اتسترد في 3 شهور") && cl.includes("المستفيد سافر"), "تكرار الاسترداد ظاهر في «قائمة الغلق» بالشهور والمبلغ والسبب");
  await go(`/refunds?m=${RM}&q=6101`);
  ok((await p.locator("main").innerText()).includes("مرشح للغلق"), "علامة «مرشح للغلق» في جدول الاستردادات");
  // الكود المرشح مابيدخلش دفعة: استحقاقه في الشهر الجاري عليه علامة ومش محسوب في «جاهز للإرسال»
  await db.entitlement.create({ data: { lineId: e6101[RM].lineId, decisionId: e6101[RM].decisionId, caseCode: "6101", month, baseAmount: 500, amount: 500 } });
  await go(`/cycle?m=${month}&kind=financial&q=6101`);
  ok((await p.locator("main").innerText()).includes("مرشح للغلق · تكرار استرداد"), "دورة الصرف: الكود المرشح للغلق متعلّم ومابيدخلش دفعة");
  await go(`/reports?view=staff&m=${RM}`);
  const sr = await p.locator("main").innerText();
  ok(sr.includes("استردادات بسبب الموظف") && sr.includes("خصومات الاستردادات") && sr.includes("تقييم البيانات 98 / 100"), "تقرير الموظفين: عمود الاستردادات وخصم تقييم البيانات على كارت الموظفة");
  // التغاضي ← التعويض المستني بيتلغي والكود يكمّل
  await go("/closing?view=refunds");
  p.once("dialog", (d) => d.accept());
  const w = await submit("التغاضي واستكمال القرار بدون تعويض");
  ok(w.includes("هيكمّل قراره") && (await db.refundRepeat.findFirst({ where: { caseCode: "6101" } }))?.status === "waived", `التغاضي عن تكرار الاسترداد (${w.slice(0, 120)})`);
  fs.unlinkSync(fx);
  await db.$disconnect();
}

// ── «عدم تسليم» على اللي اتبعت (ماوصلش) واللي اتوقف بقرار — و«رجوع» بيرجّعهم زي ما كانوا؛ اللي اتحوّل له فلوس ← استرداد
if (process.env.DATABASE_URL) {
  const { PrismaClient } = createRequire(import.meta.url)("@prisma/client");
  const db = new PrismaClient();
  const svc = await db.service.findFirst({ where: { name: "كفالة شهرية" } });
  const mkE = async (code, extra, lineExtra = {}) => {
    await db.case.create({ data: { code, name: `حالة عدم تسليم ${code}`, phone: "01000000000" } });
    const d = await db.decision.create({ data: { no: `SK-${code}`, caseCode: code, issueDate: new Date(Date.now() - 60 * 864e5), status: "active",
      lines: { create: [{ caseCode: code, serviceId: svc.id, amount: 300, months: 6, startMonth: addM(month, -1), endMonth: addM(month, 4), recvMethod: "البريد", recvName: "مستلم", recvPhone: "01000000000", ...lineExtra }] } }, include: { lines: true } });
    return db.entitlement.create({ data: { lineId: d.lines[0].id, decisionId: d.id, caseCode: code, month, baseAmount: 300, amount: 300, ...extra } });
  };
  const eSent = await mkE("6200", { sentAt: new Date() });
  const eStop = await mkE("6201", { stoppedAt: new Date(), stoppedReason: "إيقاف القرار: تجربة" }, { status: "stopped", stoppedAt: new Date() });
  const ePaid = await mkE("6202", { sentAt: new Date() });
  await db.transfer.create({ data: { entitlementId: ePaid.id, amount: 300, method: "محفظة", date: new Date(), ref: "TR-6202" } });
  const skipFor = async (q) => {
    await go(`/cycle?m=${month}&q=${q}`);
    for (const cb of await p.locator('table input[name="ids"]').all()) await cb.check();
    await p.locator(".cycle-actions select").selectOption("skip");
    await p.locator('.cycle-actions textarea[name="reason"]').fill("ماوصلتش للمستفيد");
    return submit("تسجيل عدم التسليم");
  };
  const m1 = await skipFor("6200");
  const a1 = await db.entitlement.findUnique({ where: { id: eSent.id } });
  ok(m1.includes("اتسجل عدم تسليم 1") && m1.includes("كان متبعت") && a1.stoppedAt && a1.sentAt, `«عدم تسليم» على حالة اتبعتت (${m1.slice(0, 100)})`);
  const m2 = await skipFor("6201");
  const a2 = await db.entitlement.findUnique({ where: { id: eStop.id } });
  ok(m2.includes("اتسجل عدم تسليم 1") && a2.stoppedReason.startsWith("لم يُسلَّم هذا الشهر: ماوصلتش") && a2.stoppedReason.endsWith("إيقاف القرار: تجربة"), `«عدم تسليم» على حالة متوقفة بقرار (${m2.slice(0, 100)})`);
  const m3 = await skipFor("6202");
  ok(m3.includes("استرداد"), `اللي اتحوّل له فلوس ← بيقول سجّلي استرداد (${m3.slice(0, 100)})`);
  for (const q of ["6200", "6201"]) {
    await go(`/cycle?m=${month}&q=${q}`);
    for (const cb of await p.locator('table input[name="ids"]').all()) await cb.check();
    await p.locator(".cycle-actions select").selectOption("undo");
    await submit("رجوع المحدد لطبيعته");
  }
  const b1 = await db.entitlement.findUnique({ where: { id: eSent.id } }), b2 = await db.entitlement.findUnique({ where: { id: eStop.id } });
  ok(!b1.stoppedAt && b1.sentAt && b2.stoppedAt && b2.stoppedReason === "إيقاف القرار: تجربة", "«رجوع»: المتبعتة رجعت متبعتة، والمتوقفة رجعت متوقفة بسببها القديم");
  await db.$disconnect();
}

ok(errors.length === 0, `أخطاء المتصفح: ${errors.length ? errors.join(" | ") : "لا يوجد"}`);
await browser.close();
console.log(failures ? `\n✖ ${failures} فشل` : "\n✔ كل الاختبارات نجحت");
process.exit(failures ? 1 : 0);
