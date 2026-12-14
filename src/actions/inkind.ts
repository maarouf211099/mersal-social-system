"use server";

import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/perms";
import { dateOf, fail, num, run, str, strs, type State } from "@/lib/action";
import { logAudit, logOp } from "@/lib/ops";
import { getSettings } from "@/lib/settings";
import { createInKindRequest, catOf, qtyOf, costOf, event } from "@/lib/inkind-write";
import { DON_STAGES, PUR_STAGES, INKIND_OPS, DON_SHORT, PUR_SHORT, type InKindSrc } from "@/lib/inkind-const";

type Tx = Prisma.TransactionClient;
type Item = Prisma.InKindItemGetPayload<object>;

const DON_NEXT: Record<string, { stage: string; action: string; at: "allocAt" | "donDispAt" | "receivedAt" }> = {
  pending: { stage: "allocated", action: "allocate", at: "allocAt" },
  allocated: { stage: "dispatched", action: "don_dispatch", at: "donDispAt" },
  dispatched: { stage: "received", action: "receive", at: "receivedAt" },
};
const PUR_NEXT: Record<string, { stage: string; action: string; at: "orderAt" | "purDispAt" | "receivedAt" }> = {
  pending: { stage: "ordered", action: "order", at: "orderAt" },
  ordered: { stage: "dispatched", action: "pur_dispatch", at: "purDispAt" },
  dispatched: { stage: "received", action: "receive", at: "receivedAt" },
};

/** العملية التلقائية (للإنتاجية) — الكود المش مسجل بيروح في extCode */
async function op(tx: Tx, userId: string, type: string, it: Item, date: Date, result: string) {
  const known = await tx.case.findUnique({ where: { code: it.caseCode }, select: { code: true } });
  const o = await logOp(tx, userId, type, { caseCode: known ? it.caseCode : null, date, result, ref: `عيني #${it.no}` });
  if (!known) await tx.operation.update({ where: { id: o.id }, data: { extCode: it.caseCode, caseName: it.caseName } });
}

const dateIn = (f: FormData) => { const d = dateOf(str(f, "date")); if (str(f, "date") && !d) fail("التاريخ مش مظبوط."); if (d && d.getTime() > Date.now() + 864e5) fail("التاريخ في المستقبل."); return d ?? new Date(); };
const idsOf = (f: FormData) => { const ids = [...new Set([...strs(f, "ids"), ...strs(f, "id")])]; if (!ids.length) fail("اختار بند واحد على الأقل."); return ids; };

/** الخطوة الجاية في الدورة اللي البند فيها (تبرع أو شراء) — لبند واحد أو المحدد */
export async function advanceInKind(_p: State, f: FormData): Promise<State> {
  return run("inkind", async (u) => {
    const ids = idsOf(f), date = dateIn(f), note = str(f, "note"), donor = str(f, "donor"), ref = str(f, "ref"), cost = costOf(f);
    const want = str(f, "stage"); // المرحلة المطلوبة (عشان التحديد الجماعي مايقفزش مرحلتين)
    const items = await prisma.inKindItem.findMany({ where: { id: { in: ids } } });
    let n = 0, moved = 0;
    const skipped: string[] = [];
    const rest = str(f, "rest") === "1", doneDec = new Set<string>();
    await prisma.$transaction(async (tx) => {
      for (const it of items) {
        if (it.status !== "open") { skipped.push(`#${it.no}`); continue; }
        const map = it.source === "purchase" ? PUR_NEXT : DON_NEXT;
        const cur = it.source === "purchase" ? it.purStage : it.donStage;
        const nx = map[cur];
        if (!nx || (want && nx.stage !== want)) { skipped.push(`#${it.no}`); continue; }
        const data: Prisma.InKindItemUpdateInput = {
          [it.source === "purchase" ? "purStage" : "donStage"]: nx.stage, [nx.at]: date,
          ...(nx.stage === "received" ? { status: "received" } : {}),
          ...(donor && it.source === "donation" ? { donor } : {}),
          ...(ref && it.source === "purchase" ? { purchaseRef: ref } : {}),
          ...(cost !== undefined ? { cost } : {}),
          ...(nx.stage === "received" ? { signedReceipt: str(f, "signed") === "1", receiptRef: str(f, "receiptRef") } : {}),
        };
        await tx.inKindItem.update({ where: { id: it.id }, data });
        await event(tx, it, u.id, nx.action, it.source, nx.stage, date, note, { donor: donor || undefined, ref: ref || undefined, cost });
        await op(tx, u.id, INKIND_OPS[nx.action as keyof typeof INKIND_OPS], it, date, `${it.item}${it.qty > 1 ? ` × ${it.qty}` : ""}${note ? ` — ${note}` : ""}`);
        n++;
        doneDec.add(it.decisionId ?? "");
      }
      if (n) await logAudit(tx, u.id, "inkind_advance", items.map((i) => i.caseCode).slice(0, 20).join(","), { ids, stage: want, n });
      // «تودو ليست»: اللي اتوفر اتعلّم، وباقي أصناف نفس القرار تتحول للشراء
      if (n && rest && want === "allocated") {
        doneDec.delete("");
        const left = await tx.inKindItem.findMany({ where: { decisionId: { in: [...doneDec] }, id: { notIn: ids }, status: "open", source: "donation", donStage: "pending", noDecision: false } });
        const now = new Date();
        for (const it of left) {
          await tx.inKindItem.update({ where: { id: it.id }, data: { source: "purchase", purStage: "pending", toPurchaseAt: now, autoPurchase: false } });
          await event(tx, it, u.id, "rest_purchase", "purchase", "pending", now, note || "باقي أصناف القرار بعد تخصيص المتاح تبرع", { donStage: it.donStage });
        }
        moved = left.length;
        if (moved) await logAudit(tx, u.id, "inkind_to_purchase", left.map((i) => i.caseCode).slice(0, 20).join(","), { n: moved, rest: true });
      }
    }, { timeout: 60_000 });
    if (!n) fail(`مفيش بند اتنقل — البنود المحددة مش في المرحلة اللي قبلها${skipped.length ? ` (${skipped.slice(0, 8).join("، ")})` : ""}.`);
    return `تم تسجيل المرحلة لـ${n} بند${skipped.length ? ` · اتخطّى ${skipped.length} (مش في نفس المرحلة)` : ""}${moved ? ` · واتحول ${moved} صنف باقي من نفس القرارات للشراء` : ""}.`;
  });
}

/** رجوع خطوة (تصحيح غلطة) — إعادة فتح بند اتسلم محتاجة صلاحية المراجعة */
export async function stepBackInKind(_p: State, f: FormData): Promise<State> {
  return run("inkind", async (u) => {
    const id = str(f, "id"), note = str(f, "note");
    if (!note) fail("اكتب سبب الرجوع.");
    const it = await prisma.inKindItem.findUniqueOrThrow({ where: { id } });
    if (it.status === "cancelled") fail("البند ملغي — أعد فتحه الأول.");
    if (it.status === "received" && !can(u, "inkind.review")) fail("إعادة فتح بند اتسلم محتاجة صلاحية المراجعة (مشرف).");
    const stages: readonly string[] = it.source === "purchase" ? PUR_STAGES : DON_STAGES;
    const cur = it.source === "purchase" ? it.purStage : it.donStage;
    const i = stages.indexOf(cur);
    if (i <= 0) fail("البند في أول مرحلة.");
    const prev = stages[i - 1];
    const clear = it.source === "purchase" ? (["orderAt", "purDispAt", "receivedAt"] as const)[i - 1] : (["allocAt", "donDispAt", "receivedAt"] as const)[i - 1];
    await prisma.$transaction(async (tx) => {
      await tx.inKindItem.update({ where: { id }, data: { [it.source === "purchase" ? "purStage" : "donStage"]: prev, [clear]: null, ...(it.status === "received" ? { status: "open" } : {}) } });
      await event(tx, it, u.id, "back", it.source, prev, new Date(), note, { from: cur });
      await logAudit(tx, u.id, "inkind_back", it.caseCode, { no: it.no, from: cur, to: prev, note });
    });
    return `البند رجع لـ«${(it.source === "purchase" ? PUR_SHORT : DON_SHORT)[prev as never]}».`;
  });
}

/** تحويل يدوي لدورة الشراء — بنود القرارات بس (الطلبات بدون قرار تبرعات بس) */
export async function toPurchase(_p: State, f: FormData): Promise<State> {
  return run("inkind", async (u) => {
    const ids = idsOf(f), note = str(f, "note");
    const items = await prisma.inKindItem.findMany({ where: { id: { in: ids } } });
    const ok = items.filter((it) => it.status === "open" && it.source === "donation" && !it.noDecision && ["pending", "allocated"].includes(it.donStage));
    if (!ok.length) fail(items.some((i) => i.noDecision) ? "الطلبات اللي من غير قرار بتتوفر بالتبرعات بس — مابتتحولش للشراء." : "البنود المحددة مينفعش تتحول (لازم تكون في التبرعات وقبل استلام التبرع).");
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      for (const it of ok) {
        await tx.inKindItem.update({ where: { id: it.id }, data: { source: "purchase", purStage: "pending", toPurchaseAt: now, autoPurchase: false } });
        await event(tx, it, u.id, "to_purchase", "purchase", "pending", now, note, { donStage: it.donStage });
      }
      await logAudit(tx, u.id, "inkind_to_purchase", ok.map((i) => i.caseCode).slice(0, 20).join(","), { n: ok.length, note });
    });
    return `اتحول ${ok.length} بند لدورة الشراء${ok.length < items.length ? ` · ${items.length - ok.length} ماينفعش يتحول` : ""}.`;
  });
}

/** إرجاع من الشراء للتبرعات: بيرجع لمرحلة التبرع اللي كان فيها ومدة تخصيص جديدة.
 *  لو الشراء اتنفذ (اتعمل طلب شراء أو بعده) → لازم مراجعة (صلاحية + سبب المراجعة) */
export async function toDonation(_p: State, f: FormData): Promise<State> {
  return run("inkind", async (u) => {
    const ids = idsOf(f), note = str(f, "note"), review = str(f, "review");
    if (!note) fail("اكتب سبب الإرجاع.");
    const items = await prisma.inKindItem.findMany({ where: { id: { in: ids } } });
    const ok = items.filter((it) => it.status === "open" && it.source === "purchase");
    if (!ok.length) fail("البنود المحددة مش في دورة الشراء.");
    const executed = ok.filter((it) => it.purStage !== "pending");
    if (executed.length && !can(u, "inkind.review")) fail(`الشراء اتنفذ بالفعل في ${executed.map((i) => `#${i.no}`).join("، ")} — الإرجاع للتبرعات محتاج مراجعة مشرف (صلاحية المراجعة).`);
    if (executed.length && !review) fail("الشراء اتنفذ بالفعل — اكتب نتيجة المراجعة (إلغاء طلب الشراء / المرتجع…).");
    const now = new Date();
    await prisma.$transaction(async (tx) => {
      for (const it of ok) {
        await tx.inKindItem.update({ where: { id: it.id }, data: { source: "donation", purStage: "pending", orderAt: null, purDispAt: null, startedAt: now, autoPurchase: false } });
        await event(tx, it, u.id, "to_donation", "donation", it.donStage, now, note, { purStage: it.purStage, purchaseRef: it.purchaseRef || undefined, review: it.purStage !== "pending" ? review || undefined : undefined });
      }
      await logAudit(tx, u.id, "inkind_to_donation", ok.map((i) => i.caseCode).slice(0, 20).join(","), { nos: ok.map((i) => i.no), note, review });
    }, { timeout: 60_000 });
    const skip = items.length - ok.length;
    return ok.length === 1
      ? `البند رجع لتخصيص التبرعات (${DON_SHORT[ok[0].donStage as never] ?? ok[0].donStage}) بمدة تخصيص جديدة.${skip ? ` · ${skip} مش في الشراء` : ""}`
      : `رجع ${ok.length} بند لتخصيص التبرعات بمدة تخصيص جديدة${skip ? ` · ${skip} مش في الشراء` : ""}.`;
  });
}

/** طلب عيني جديد — بدون قرار (تبرعات بس)، أو صنف زيادة لنفس القرار (تقسيم القرار لبنود) */
export async function addInKind(_p: State, f: FormData): Promise<State> {
  return run("inkind", async (u) => {
    const r = await createInKindRequest(u.id, f, null);
    return r;
  });
}

export async function editInKind(_p: State, f: FormData): Promise<State> {
  return run("inkind", async (u) => {
    const id = str(f, "id");
    const it = await prisma.inKindItem.findUniqueOrThrow({ where: { id } });
    const category = await catOf(f), item = str(f, "item"), details = str(f, "details"), qty = qtyOf(f), cost = costOf(f);
    if (!item) fail("اكتب الصنف.");
    const caseName = it.noDecision ? str(f, "caseName") || it.caseName : it.caseName;
    const donor = f.has("donor") ? str(f, "donor") : it.donor, purchaseRef = f.has("ref") ? str(f, "ref") : it.purchaseRef;
    const next = { category, item, details, qty, cost: cost ?? Number(it.cost), caseName, donor, purchaseRef };
    const old = { category: it.category, item: it.item, details: it.details, qty: it.qty, cost: Number(it.cost), caseName: it.caseName, donor: it.donor, purchaseRef: it.purchaseRef };
    const changed = Object.fromEntries(Object.entries(next).filter(([k, v]) => old[k as keyof typeof old] !== v).map(([k, v]) => [k, { old: old[k as keyof typeof old], new: v }]));
    if (!Object.keys(changed).length) return "مفيش تغيير.";
    await prisma.$transaction(async (tx) => {
      await tx.inKindItem.update({ where: { id }, data: next });
      await event(tx, it, u.id, "edit", it.source, it.source === "purchase" ? it.purStage : it.donStage, new Date(), str(f, "note"), changed);
      await logAudit(tx, u.id, "inkind_edit", it.caseCode, { no: it.no, changed });
    });
    return `اتعدل البند #${it.no}.`;
  });
}

export async function cancelInKind(_p: State, f: FormData): Promise<State> {
  return run("inkind", async (u) => {
    const id = str(f, "id"), note = str(f, "note");
    if (!note) fail("اكتب سبب الإلغاء.");
    const it = await prisma.inKindItem.findUniqueOrThrow({ where: { id } });
    if (it.status !== "open") fail("البند مش مفتوح.");
    await prisma.$transaction(async (tx) => {
      await tx.inKindItem.update({ where: { id }, data: { status: "cancelled", cancelReason: note } });
      await event(tx, it, u.id, "cancel", it.source, it.source === "purchase" ? it.purStage : it.donStage, new Date(), note);
      await logAudit(tx, u.id, "inkind_cancel", it.caseCode, { no: it.no, note });
    });
    return `اتلغى البند #${it.no}.`;
  });
}

export async function reopenInKind(_p: State, f: FormData): Promise<State> {
  return run("inkind", async (u) => {
    const id = str(f, "id"), note = str(f, "note");
    const it = await prisma.inKindItem.findUniqueOrThrow({ where: { id }, include: { line: { select: { status: true, stoppedAt: true } }, decision: { select: { status: true } } } });
    if (it.status !== "cancelled") fail("البند مش ملغي.");
    if (it.line && (it.line.stoppedAt || it.line.status !== "active" || it.decision?.status !== "active")) fail("القرار أو الخدمة متوقفة — رجّعها الأول من ملف الحالة.");
    await prisma.$transaction(async (tx) => {
      await tx.inKindItem.update({ where: { id }, data: { status: "open", cancelReason: "", startedAt: new Date() } });
      await event(tx, it, u.id, "reopen", it.source, it.source === "purchase" ? it.purStage : it.donStage, new Date(), note);
      await logAudit(tx, u.id, "inkind_reopen", it.caseCode, { no: it.no, note });
    });
    return `اتفتح البند #${it.no} تاني.`;
  });
}

/** شريط الإجراء على المحدد في قوائم التبرعات والشراء */
export async function bulkInKind(p: State, f: FormData): Promise<State> {
  const op = str(f, "op");
  return op === "to_purchase" ? toPurchase(p, f) : op === "to_donation" ? toDonation(p, f) : advanceInKind(p, f);
}

/** تقسيم بند لأصناف (تودو ليست): كل صنف بكميته ونوعه وتكلفته ووجهته —
 *  «زي ما هو» (نفس المرحلة) · «بانتظار التخصيص» · «الشراء» (بنود القرارات بس) */
export async function splitInKind(_p: State, f: FormData): Promise<State> {
  return run("inkind", async (u) => {
    const id = str(f, "id"), note = str(f, "note");
    const it = await prisma.inKindItem.findUniqueOrThrow({ where: { id } });
    if (it.status === "cancelled") fail("البند ملغي.");
    const st = await getSettings();
    const rows: { item: string; qty: number; category: string; cost: number | null; dest: string }[] = [];
    for (let i = 0; i < 30; i++) {
      const item = str(f, `item_${i}`);
      if (!item) continue;
      const qty = Math.floor(num(f, `qty_${i}`) || 1), c = num(f, `cost_${i}`), category = str(f, `cat_${i}`) || it.category, dest = str(f, `dest_${i}`) || "same";
      if (qty < 1 || qty > 1000) fail(`الكمية في «${item}» من 1 لـ1000.`);
      if (!Number.isNaN(c) && c < 0) fail("التكلفة مينفعش تكون بالسالب.");
      if (category !== it.category && !st.inkindCats.includes(category)) fail(`نوع الخدمة «${category}» مش في القايمة.`);
      if (!["same", "pending", "purchase"].includes(dest)) fail("اختار وجهة الصنف.");
      if (dest === "purchase" && it.noDecision) fail("الطلب اللي من غير قرار مابيتحولش للشراء — اختار «بانتظار التخصيص».");
      rows.push({ item, qty, category, cost: Number.isNaN(c) ? null : c, dest });
    }
    if (rows.length < 1) fail("اكتب صنف واحد على الأقل.");
    if (it.status === "received" && rows.some((r) => r.dest !== "same") && !can(u, "inkind.review")) fail("البند اتسلم — تغيير مرحلة أصنافه محتاج صلاحية المراجعة (مشرف).");
    const now = new Date();
    const stageData = (dest: string): Prisma.InKindItemUncheckedUpdateInput => dest === "pending"
      ? { source: "donation", donStage: "pending", purStage: "pending", status: "open", allocAt: null, donDispAt: null, orderAt: null, purDispAt: null, receivedAt: null, donor: "", purchaseRef: "", toPurchaseAt: null, autoPurchase: false }
      : dest === "purchase"
        ? { source: "purchase", donStage: "pending", purStage: "pending", status: "open", allocAt: null, donDispAt: null, orderAt: null, purDispAt: null, receivedAt: null, donor: "", purchaseRef: "", toPurchaseAt: now, autoPurchase: false }
        : {};
    const DEST: Record<string, string> = { same: "زي ما هو", pending: "بانتظار التخصيص", purchase: "تحويل للشراء" };
    const made: number[] = [];
    await prisma.$transaction(async (tx) => {
      const [first, ...rest] = rows;
      const d0 = stageData(first.dest);
      await tx.inKindItem.update({ where: { id }, data: { item: first.item, qty: first.qty, category: first.category, ...(first.cost !== null ? { cost: first.cost } : {}), ...d0 } });
      const src0 = (d0.source as InKindSrc | undefined) ?? it.source;
      await event(tx, it, u.id, "split", src0, (src0 === "purchase" ? (d0.purStage as string) ?? it.purStage : (d0.donStage as string) ?? it.donStage), now, note,
        { from: `${it.item}${it.qty > 1 ? ` × ${it.qty}` : ""}`, parts: rows.map((r) => `${r.item} × ${r.qty} (${DEST[r.dest]})`) });
      const { id: _i, no: _n, entitlementId: _e, createdAt: _c, updatedAt: _u, cost: _cost, opId: _o, ...copy } = it;
      for (const r of rest) {
        const c = await tx.inKindItem.create({ data: { ...copy, item: r.item, qty: r.qty, category: r.category, cost: r.cost ?? 0, createdById: u.id, ...(stageData(r.dest) as object) } });
        await event(tx, c, u.id, "split", c.source, c.source === "purchase" ? c.purStage : c.donStage, now, note, { from: `البند #${it.no} (${it.item})`, dest: DEST[r.dest] });
        made.push(c.no);
      }
      await logAudit(tx, u.id, "inkind_split", it.caseCode, { no: it.no, parts: rows });
    });
    return rows.length > 1 ? `اتقسم البند #${it.no} لـ${rows.length} أصناف (الجديدة: ${made.map((x) => `#${x}`).join("، ")}).` : `اتعدل البند #${it.no}.`;
  });
}
