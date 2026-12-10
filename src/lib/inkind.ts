import "server-only";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { getSettings } from "./settings";
import { addDays } from "./action";
import { addMonths, currentMonth } from "./months";
import { isAvailable, splitParts, stageLabel, type InKindSrc, type InKindStat } from "./inkind-const";

/** الخدمات اللي بتروح «العيني» بدل دورة الصرف: العيني اللي مرة واحدة (الشهري زي الفوط بيفضل في دورة الصرف) */
export const INKIND_SERVICE = { kind: "in_kind" as const, cycle: "once" as const };
export const isInKindService = (s: { kind: string; cycle: string }) => s.kind === "in_kind" && s.cycle === "once";

// ───────────── التصنيف ─────────────
const KEYWORDS: [RegExp, string][] = [
  [/ثلاج|تلاج/, "ثلاجات"],
  [/غسال/, "غسالات"],
  [/مرتب/, "مراتب"],
  [/شنط|شنطة|رمضان/, "شنط رمضان"],
  [/كرتون|كراتين|مواد غذائية|مساعدات غذائية|غذائ/, "كراتين مواد غذائية"],
  [/بوتاجاز|سخان|مروح|تلفزيون|تليفزيون|تكييف|ديب ?فريزر|خلاط|مكو|كهربائ|أجهزة|اجهزة/, "أجهزة كهربائية"],
  [/أثاث|اثاث|سرير|سراير|دولاب|كنب|ترابيزة|طرابيزة|كراسي|كرسي|نيش|فرش/, "أثاث"],
];

/** النوع اللي كلمته جت الأول في النص (مثلاً «سرير ومرتبة» → أثاث) */
function firstHit(t: string): string | null {
  let best: { at: number; c: string } | null = null;
  for (const [r, c] of KEYWORDS) { const m = r.exec(t); if (m && (!best || m.index < best.at)) best = { at: m.index, c }; }
  return best?.c ?? null;
}

/** نوع الخدمة: من تفاصيل الخدمة (التصنيف/الملاحظة) ثم اسم الخدمة — ونص القرار بس لو مفيش تفاصيل خالص
 *  (نص القرار غالباً فيه خدمات تانية زي «الكارت الغذائي» فبيضلّل) */
export function guessCategory(cats: string[], serviceName: string, extra: string, decisionText = ""): string {
  const tries = extra.trim() ? [extra, serviceName] : [serviceName, decisionText];
  for (const t of tries) { const c = firstHit(t); if (c && cats.includes(c)) return c; }
  return "أخرى";
}

/** الصنف من تفاصيل الخدمة («تفصيل العيني: سرير ومرتبة» → «سرير ومرتبة») */
export function itemName(serviceName: string, category: string, note: string) {
  const n = note.replace(/^\s*تفصيل\s+(ال)?عيني\s*[:：-]?\s*/, "").trim();
  return (n.length && n.length <= 80 ? n : "") || category || serviceName;
}

/** مدة التخصيص (40 يوم) بتتحسب من تاريخ القرار — مش من وقت تسجيل البند في السيستم.
 *  بتتظبط لكل البنود (حتى القديمة) إلا اللي اترجعت من الشراء أو اتفتحت تاني (دي بتاخد مدة جديدة من وقتها). */
async function alignStart(): Promise<number> {
  return prisma.$executeRaw`
    UPDATE "InKindItem" i SET "startedAt" = d."issueDate", "updatedAt" = now()
    FROM "Decision" d
    WHERE i."decisionId" = d.id AND i."startedAt" <> d."issueDate"
      AND NOT EXISTS (SELECT 1 FROM "InKindEvent" e WHERE e."itemId" = i.id AND e.action IN ('to_donation', 'reopen'))`;
}

// ───────────── المزامنة ─────────────
const EVERY_MS = 2 * 60_000;
let last = 0;
let running: Promise<SyncResult> | null = null;
export type SyncResult = { created: number; moved: number; received: number; auto: number; cancelled: number; split: number };
const ZERO: SyncResult = { created: 0, moved: 0, received: 0, auto: 0, cancelled: 0, split: 0 };

const SPLIT_FLAG = "inkind_split_v1";
async function splitUntouched(cats: string[]): Promise<number> {
  if (await prisma.setting.findUnique({ where: { key: SPLIT_FLAG } })) return 0;
  const items = await prisma.inKindItem.findMany({ where: { lineId: { not: null }, events: { none: { userId: { not: null } } } } });
  let n = 0;
  for (const it of items) {
    const parts = splitParts(it.item);
    if (parts.length < 2) continue;
    const catOf = (t: string) => { const c = guessCategory(cats, "", t); return c !== "أخرى" ? c : it.category; };
    await prisma.$transaction(async (tx) => {
      await tx.inKindItem.update({ where: { id: it.id }, data: { item: parts[0].item, qty: parts[0].qty, category: catOf(parts[0].item) } });
      await tx.inKindEvent.create({ data: { itemId: it.id, action: "split", source: it.source, stage: it.source === "purchase" ? it.purStage : it.donStage, date: new Date(), note: `اتقسم تلقائي لـ${parts.length} أصناف (كان: ${it.item})` } });
      for (const p of parts.slice(1)) {
        const { id: _id, no: _no, entitlementId: _e, createdAt: _c, updatedAt: _u, cost: _cost, ...rest } = it;
        const c = await tx.inKindItem.create({ data: { ...rest, item: p.item, qty: p.qty, category: catOf(p.item) } });
        await tx.inKindEvent.create({ data: { itemId: c.id, action: "split", source: c.source, stage: c.source === "purchase" ? c.purStage : c.donStage, date: new Date(), note: `صنف من البند #${it.no} (${it.item})` } });
      }
    });
    n++;
  }
  await prisma.setting.create({ data: { key: SPLIT_FLAG, value: { at: new Date().toISOString(), split: n } } }).catch(() => {});
  return n;
}

/**
 * العيني بيمشي لوحده:
 * 1) أي خدمة عينية «مرة واحدة» في قرار مستمر ومالهاش بند → بيتعمل لها بند في «تخصيص التبرعات»
 *    (والاستحقاق اللي ماتبعتش في دورة الصرف بيتوقف — اللي اتسلم بيتسجل «تم الاستلام»، واللي اتسلّم ومستني المتابعة «مع الحركة»)
 * 2) البند المربوط باستحقاق قديم: لو المتابعة قالت «تم الاستلام» → البند بيتقفل
 * 3) بند من قرار فضل «بانتظار التخصيص» أكتر من المدة (40 يوم) → بيتحوّل للشراء تلقائياً (الطلبات بدون قرار لأ)
 * 4) القرار أو الخدمة اتوقفت/اتسحبت/اتقفلت → البنود اللي لسه ما اتسلمتش بتتلغي
 * كل دقيقتين على الأكتر، أو فوراً بـ force (بعد تسجيل قرار).
 */
export function syncInKind(force = false): Promise<SyncResult> {
  if (running) return running;
  if (!force && Date.now() - last < EVERY_MS) return Promise.resolve(ZERO);
  running = doSync().finally(() => { last = Date.now(); running = null; });
  return running;
}

async function doSync(): Promise<SyncResult> {
  const st = await getSettings();
  const r = { ...ZERO };
  const today = new Date();

  // 1) خدمات القرارات اللي مالهاش بنود
  const lines = await prisma.decisionLine.findMany({
    // القرارات القديمة اللي خلصت مدتها من زمان ومالهاش استحقاقات مابتتنقلش
    where: { service: INKIND_SERVICE, status: "active", stoppedAt: null, decision: { status: "active" }, inKind: { none: {} },
      OR: [{ endMonth: { gte: addMonths(currentMonth(), -3) } }, { entitlements: { some: { stoppedAt: null } } }] },
    include: { service: { select: { name: true } }, decision: { select: { id: true, text: true, issueDate: true } }, entitlements: { select: { id: true, sentAt: true, legacySent: true, followResult: true, followAt: true, stoppedAt: true, createdAt: true } } },
    take: 2000,
  });
  if (lines.length) {
    const names = new Map((await prisma.case.findMany({ where: { code: { in: [...new Set(lines.map((l) => l.caseCode))] } }, select: { code: true, name: true } })).map((c) => [c.code, c.name]));
    for (const l of lines) {
      const ents = l.entitlements.filter((e) => !e.stoppedAt);
      const got = ents.find((e) => e.followResult === "received" || e.legacySent);
      const sent = ents.find((e) => e.sentAt && e.followResult !== "received");
      const unsent = ents.filter((e) => !e.sentAt && !e.legacySent);
      const extra = [l.category, l.note].filter(Boolean).join(" · ");
      const category = guessCategory(st.inkindCats, l.service.name, extra, l.decision.text);
      const name = itemName(l.service.name, l.category, l.note);
      const fromNote = name === l.note.replace(/^\s*تفصيل\s+(ال)?عيني\s*[:：-]?\s*/, "").trim();
      // الأصناف اللي في سطر واحد («سرير ومرتبة + غسالة») بتتقسم بنود منفصلة — كل صنف يتخصص أو يتشري لوحده
      const parts = fromNote ? splitParts(name) : [{ item: name, qty: 1 }];
      const base = {
        caseCode: l.caseCode, caseName: names.get(l.caseCode) ?? "", lineId: l.id, decisionId: l.decisionId,
        // التفاصيل: الملاحظة لو ماتحطتش في اسم الصنف (طويلة) + المستفيد
        details: [fromNote ? "" : l.note, l.beneficiary && `المستفيد: ${l.beneficiary}`].filter(Boolean).join(" · "),
        startedAt: l.decision.issueDate,
      };
      const catOf = (t: string) => { const c = guessCategory(st.inkindCats, "", t); return c !== "أخرى" ? c : category; };
      const made = await prisma.$transaction(async (tx) => {
        // قفل على الخدمة عشان عمليتين مايعملوش بندين لنفس الخدمة في نفس اللحظة
        await tx.$queryRaw`SELECT id FROM "DecisionLine" WHERE id = ${l.id} FOR UPDATE`;
        if (await tx.inKindItem.count({ where: { lineId: l.id } })) return false;
        for (const [k, p] of parts.entries()) {
          const one = { ...base, item: p.item, qty: p.qty, category: parts.length > 1 ? catOf(p.item) : category };
          if (got) {
            const at = got.followAt ?? got.sentAt ?? got.createdAt;
            const it = await tx.inKindItem.create({ data: { ...one, entitlementId: k === 0 ? got.id : null, status: "received", donStage: "received", donDispAt: got.sentAt, receivedAt: at } });
            await tx.inKindEvent.create({ data: { itemId: it.id, action: "receive", source: "donation", stage: "received", date: at, note: "اتسلمت من دورة الصرف قبل نقل العيني" } });
            r.received++;
          } else {
            const it = await tx.inKindItem.create({ data: { ...one, entitlementId: k === 0 ? sent?.id ?? null : null, ...(sent ? { donStage: "dispatched", donDispAt: sent.sentAt } : {}) } });
            await tx.inKindEvent.create({ data: { itemId: it.id, action: "create", source: "donation", stage: it.donStage, date: today, note: sent ? "اتسلّمت للحركة من دورة الصرف — مستنية تأكيد الاستلام" : parts.length > 1 ? `من القرار (صنف ${k + 1} من ${parts.length})` : "من القرار" } });
          }
        }
        if (unsent.length) {
          await tx.entitlement.updateMany({ where: { id: { in: unsent.map((e) => e.id) } }, data: { stoppedAt: today, stoppedReason: "اتنقلت لـ«العيني» (تخصيص التبرعات)" } });
          r.moved += unsent.length;
        }
        return true;
      });
      if (made) r.created++;
    }
  }

  // 1ب) مرة واحدة: البنود اللي اتعملت قبل التقسيم ومحدش لمسها → أصناف منفصلة
  r.split = await splitUntouched(st.inkindCats);

  // 2) المتابعة في دورة الصرف أكدت الاستلام
  const linked = await prisma.inKindItem.findMany({ where: { status: "open", entitlementId: { not: null } }, select: { id: true, source: true, entitlementId: true, lineId: true } });
  if (linked.length) {
    const done = await prisma.entitlement.findMany({ where: { id: { in: linked.map((x) => x.entitlementId!) }, followResult: "received" }, select: { id: true, followAt: true } });
    for (const e of done) {
      const it = linked.find((x) => x.entitlementId === e.id)!;
      const at = e.followAt ?? today;
      // البند وباقي أصناف نفس الخدمة اللي كانت اتسلّمت للحركة معاه من دورة الصرف
      const same = await prisma.inKindItem.findMany({ where: { OR: [{ id: it.id }, { lineId: it.lineId ?? "_", status: "open", source: "donation", donStage: "dispatched", entitlementId: null }] }, select: { id: true, source: true } });
      for (const x of same) {
        await prisma.$transaction([
          prisma.inKindItem.update({ where: { id: x.id }, data: { status: "received", receivedAt: at, ...(x.source === "purchase" ? { purStage: "received" } : { donStage: "received" }) } }),
          prisma.inKindEvent.create({ data: { itemId: x.id, action: "receive", source: x.source, stage: "received", date: at, note: "تأكيد الاستلام من مكالمة المتابعة" } }),
        ]);
      }
      r.received++;
    }
  }

  // 3) التحويل التلقائي للشراء بعد مدة التخصيص (من تاريخ القرار)
  await alignStart();
  const late = await prisma.inKindItem.findMany({
    where: { status: "open", source: "donation", donStage: "pending", noDecision: false, startedAt: { lt: addDays(today, -st.inkindDays) } },
    select: { id: true },
  });
  for (const it of late) {
    await prisma.$transaction([
      prisma.inKindItem.update({ where: { id: it.id }, data: { source: "purchase", purStage: "pending", toPurchaseAt: today, autoPurchase: true } }),
      prisma.inKindEvent.create({ data: { itemId: it.id, action: "auto_purchase", source: "purchase", stage: "pending", date: today, note: `فضل بانتظار التخصيص أكتر من ${st.inkindDays} يوم` } }),
    ]);
    r.auto++;
  }

  // 4) القرار أو الخدمة اتوقفت
  const dead = await prisma.inKindItem.findMany({
    where: { status: "open", lineId: { not: null }, OR: [{ line: { OR: [{ stoppedAt: { not: null } }, { status: { in: ["stopped", "withdrawn", "closed"] } }] } }, { decision: { status: { in: ["stopped", "withdrawn", "closed"] } } }] },
    select: { id: true, source: true, donStage: true, purStage: true, line: { select: { stopReason: true } }, decision: { select: { stopReason: true } } },
  });
  for (const it of dead) {
    const why = it.line?.stopReason || it.decision?.stopReason || "القرار أو الخدمة اتوقفت";
    await prisma.$transaction([
      prisma.inKindItem.update({ where: { id: it.id }, data: { status: "cancelled", cancelReason: why } }),
      prisma.inKindEvent.create({ data: { itemId: it.id, action: "cancel", source: it.source, stage: it.source === "purchase" ? it.purStage : it.donStage, date: today, note: `تلقائي: ${why}` } }),
    ]);
    r.cancelled++;
  }

  if (r.created || r.auto || r.received || r.cancelled || r.split) console.log(`[inkind] created ${r.created} (ents stopped ${r.moved}) · received ${r.received} · auto→purchase ${r.auto} · cancelled ${r.cancelled} · split ${r.split}`);
  return r;
}

// ───────────── القوائم ─────────────
export const itemInclude = {
  decision: { select: { no: true, text: true, issueDate: true, status: true } },
  line: { select: { startMonth: true, endMonth: true, status: true, service: { select: { name: true } } } },
} satisfies Prisma.InKindItemInclude;
export type ItemRow = Prisma.InKindItemGetPayload<{ include: typeof itemInclude }>;

export type ItemFilter = { q?: string; cat?: string; src?: string; st?: string; stage?: string; dec?: string; late?: string; from?: string; to?: string };

export function itemWhere(f: ItemFilter, days: number): Prisma.InKindItemWhereInput {
  const q = (f.q ?? "").trim();
  const and: Prisma.InKindItemWhereInput[] = [];
  if (q) and.push({ OR: [{ caseCode: { contains: q } }, { caseName: { contains: q } }, { item: { contains: q } }, { details: { contains: q } }, { donor: { contains: q } }, { purchaseRef: { contains: q } }, ...(/^\d+$/.test(q) ? [{ no: Number(q) }] : [])] });
  if (f.cat) and.push({ category: f.cat });
  if (f.src === "donation" || f.src === "purchase") and.push({ source: f.src });
  if (f.st === "open" || f.st === "received" || f.st === "cancelled") and.push({ status: f.st });
  if (f.dec === "1") and.push({ noDecision: false });
  if (f.dec === "0") and.push({ noDecision: true });
  if (f.stage) and.push(f.src === "purchase" ? { purStage: f.stage } : { donStage: f.stage });
  if (f.late === "1") and.push({ status: "open", source: "donation", donStage: "pending", noDecision: false, startedAt: { lt: addDays(new Date(), -Math.floor(days * 0.75)) } });
  const from = f.from && /^\d{4}-\d{2}-\d{2}$/.test(f.from) ? new Date(`${f.from}T00:00:00Z`) : null;
  const to = f.to && /^\d{4}-\d{2}-\d{2}$/.test(f.to) ? new Date(`${f.to}T00:00:00Z`) : null;
  if (from || to) and.push({ createdAt: { ...(from ? { gte: from } : {}), ...(to ? { lt: addDays(to, 1) } : {}) } });
  return and.length ? { AND: and } : {};
}

/** الأيام الباقية من مدة التخصيص (للبنود اللي من قرار وبانتظار التخصيص) */
export function daysLeft(it: { startedAt: Date; noDecision: boolean; source: InKindSrc; donStage: string; status: InKindStat }, days: number): number | null {
  if (it.noDecision || it.status !== "open" || it.source !== "donation" || it.donStage !== "pending") return null;
  return Math.ceil((it.startedAt.getTime() + days * 864e5 - Date.now()) / 864e5);
}

/** موقف القرار العيني: مفتوح لحد ما كل بنوده تتسلم */
export function decisionState(items: { status: InKindStat }[]) {
  const live = items.filter((i) => i.status !== "cancelled");
  if (!live.length) return "ملغي";
  const got = live.filter((i) => i.status === "received").length;
  return got === live.length ? "مكتمل" : got ? `مفتوح (اتسلم ${got} من ${live.length})` : "مفتوح";
}

export type Totals = { items: number; qty: number; available: number; received: number; byDonation: number; byPurchase: number; inDonation: number; inPurchase: number; cancelled: number; remaining: number; cost: number };
export function totals(items: { qty: number; status: InKindStat; source: InKindSrc; donStage: string; purStage: string; cost: unknown }[]): Totals {
  const t: Totals = { items: 0, qty: 0, available: 0, received: 0, byDonation: 0, byPurchase: 0, inDonation: 0, inPurchase: 0, cancelled: 0, remaining: 0, cost: 0 };
  for (const i of items) {
    if (i.status === "cancelled") { t.cancelled += i.qty; continue; }
    t.items++; t.qty += i.qty; t.cost += Number(i.cost) || 0;
    if (isAvailable(i)) t.available += i.qty;
    if (i.status === "received") { t.received += i.qty; if (i.source === "purchase") t.byPurchase += i.qty; else t.byDonation += i.qty; }
    else if (i.source === "purchase") t.inPurchase += i.qty; else t.inDonation += i.qty;
  }
  t.remaining = t.qty - t.received;
  return t;
}

export { stageLabel };

// ───────────── التقارير ─────────────
type RepItem = Prisma.InKindItemGetPayload<{ include: typeof itemInclude }>;
export type ReportRow = Totals & { key: string; label: string; sub?: string; days: number | null };

function group(items: RepItem[], keyOf: (i: RepItem) => string, labelOf: (i: RepItem) => { label: string; sub?: string }): ReportRow[] {
  const m = new Map<string, RepItem[]>();
  for (const i of items) { const k = keyOf(i); m.set(k, [...(m.get(k) ?? []), i]); }
  return [...m.entries()].map(([key, list]) => {
    const got = list.filter((i) => i.status === "received" && i.receivedAt);
    const days = got.length ? Math.round(got.reduce((s, i) => s + (i.receivedAt!.getTime() - i.createdAt.getTime()) / 864e5, 0) / got.length) : null;
    return { key, ...labelOf(list[0]), ...totals(list), days };
  });
}

/** تقرير العيني التفصيلي: بالنوع، بالصنف، بالحالة، بالشهر — بنفس الفلاتر في الشاشة والـExcel */
export async function inkindReport(f: ItemFilter) {
  const st = await getSettings();
  const items = await prisma.inKindItem.findMany({ where: itemWhere(f, st.inkindDays), include: itemInclude, orderBy: [{ caseCode: "asc" }, { no: "asc" }] });
  const T = totals(items);
  const byCat = group(items, (i) => i.category, (i) => ({ label: i.category }))
    .sort((a, b) => st.inkindCats.indexOf(a.key) - st.inkindCats.indexOf(b.key));
  const byItem = group(items, (i) => `${i.category}|${i.item.trim()}`, (i) => ({ label: i.item.trim(), sub: i.category }))
    .sort((a, b) => a.sub!.localeCompare(b.sub!, "ar") || b.qty - a.qty);
  const byCase = group(items, (i) => i.caseCode, (i) => ({ label: i.caseCode, sub: i.caseName }))
    .sort((a, b) => b.remaining - a.remaining || a.label.localeCompare(b.label, "en", { numeric: true }));
  const ym = (d: Date) => d.toISOString().slice(0, 7);
  const byMonth = group(items.filter((i) => i.status === "received" && i.receivedAt), (i) => ym(i.receivedAt!), (i) => ({ label: ym(i.receivedAt!) }))
    .sort((a, b) => b.key.localeCompare(a.key));
  const pipe = {
    donation: ["pending", "allocated", "dispatched"].map((s) => items.filter((i) => i.status === "open" && i.source === "donation" && i.donStage === s).reduce((a, i) => a + i.qty, 0)),
    purchase: ["pending", "ordered", "dispatched"].map((s) => items.filter((i) => i.status === "open" && i.source === "purchase" && i.purStage === s).reduce((a, i) => a + i.qty, 0)),
  };
  const decCases = new Set(items.filter((i) => !i.noDecision && i.status !== "cancelled").map((i) => i.caseCode)).size;
  const manual = items.filter((i) => i.noDecision && i.status !== "cancelled").length;
  const autoMoved = items.filter((i) => i.autoPurchase).length;
  return { items, T, byCat, byItem, byCase, byMonth, pipe, decCases, manual, autoMoved, cats: st.inkindCats };
}

export const REPORT_HEADS = ["بنود", "المطلوب", "المتوفر", "اتسلم بالتبرع", "اتسلم بالشراء", "إجمالي المسلّم", "في التبرعات", "في الشراء", "المتبقي", "ملغي", "التكلفة", "متوسط تكلفة البند", "متوسط أيام التنفيذ"];
export const reportCells = (r: ReportRow) => [r.items, r.qty, r.available, r.byDonation, r.byPurchase, r.received, r.inDonation, r.inPurchase, r.remaining, r.cancelled, Math.round(r.cost * 100) / 100, r.items ? Math.round((r.cost / r.items) * 100) / 100 : 0, r.days ?? ""];
