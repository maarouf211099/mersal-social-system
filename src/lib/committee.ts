import "server-only";
import { Prisma, type CommitteeDecision, type CommitteeStatus } from "@prisma/client";
import { prisma } from "./prisma";
import { logAudit } from "./ops";
import { addMonths, suggestStart, todayISO } from "./months";

/**
 * قرارات اللجنة من مرسال الأونلاين (سيستم الحالات): GET {CASES_API_URL}/api/audit/committee-decisions
 * بالسر المشترك CASES_LINK_SECRET (= SOCIAL_LINK_SECRET هناك). السحب كل ساعة (instrumentation) + زرار «اسحب دلوقتي».
 * المرجع: committee_ref = decision_id في مرسال، والإصدار = updated_at هناك (نص بيرجع زي ما هو في الطلب الجاي).
 */
export type CLine = { service: string; action: "grant" | "exclude"; amount: number | null; qty: number | null; months: number | null; note: string; /** اتضافت هنا (مش من سطور اللجنة) */ local?: boolean;
  /** تصحيح إجراء سطر اللجنة (محلي) */ fix?: boolean; /** الإجراء اللي اللجنة بعتته قبل التصحيح */ fixedFrom?: "grant" | "exclude" };
export type CItem = {
  decision_id: number; case_code: string; case_name: string; decision_date: string | null; committee_type: string; general_status: string;
  decision_text: string; social_lines: CLine[]; deleted: boolean; version: string;
  /** نوع الخدمة فيه «اجتماع» (بيرجع لما نبعت social_from) */
  social?: boolean;
};
export const STATUS_LABELS: Record<CommitteeStatus, string> = {
  pending: "في انتظار التأكيد", correction: "طلب تصحيح للجنة", confirmed: "اتأكد", source_changed: "اتعدّل في المصدر", cancelled: "اتلغى في المصدر", dismissed: "غير تابع للإدارة",
};
const SYNC_KEY = "committee_sync";
const LOCK_KEY = "committee_sync_lock";
const EVERY_MS = 60 * 60 * 1000;
type SyncState = { since?: string | null; afterId?: number; lastRunAt?: string; lastOkAt?: string; lastError?: string; lastNew?: number; lastChanged?: number; noLinesFrom?: string };

/** القرارات الاجتماعية اللي جت من غير سطور خدمات بتتسحب من التاريخ ده (والفريق بيختار الخدمات هنا).
 *  COMMITTEE_NOLINES_FROM=YYYY-MM-DD في .env يغيّره، و«off» يقفله (يرجع للقرارات اللي ليها سطور بس) */
export const noLinesFrom = () => {
  const v = String(process.env.COMMITTEE_NOLINES_FROM ?? "2026-12-01").trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "";
};

export const linkConfigured = () => !!(process.env.CASES_API_URL && String(process.env.CASES_LINK_SECRET ?? "").length >= 16);

const num = (v: unknown) => (v === null || v === undefined || v === "" || !isFinite(Number(v)) ? null : Number(v));
export function cleanLines(raw: unknown): CLine[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((l) => l && typeof l === "object").map((l: Record<string, unknown>) => ({
    service: String(l.service ?? "").trim(), action: l.action === "exclude" ? "exclude" as const : "grant" as const,
    amount: num(l.amount), qty: num(l.qty), months: num(l.months), note: String(l.note ?? "").trim(), ...(l.fix ? { fix: true } : {}),
  })).filter((l) => l.service);
}
/** عدد سطور «اختيار الخدمات» في القرار اللي جه من غير سطور */
export const LOCAL_ROWS = 8;
/** الخدمات اللي هتتنفذ: سطور اللجنة + اللي الفريق ضافه هنا (خدمة في نص القرار ومش في السطور — أو القرار كله من غير سطور).
 *  الخدمة المضافة اللي اللجنة بعتتها بعد كده بنفس الإجراء بتتشال (سطر اللجنة هو اللي بيتنفذ). */
export const effLines = (cd: Pick<CommitteeDecision, "lines" | "localLines">): CLine[] => {
  const nm = (x: string) => x.replace(/\s+/g, " ").trim();
  const key = (l: CLine) => `${l.action}|${nm(l.service)}`;
  const loc = cleanLines(cd.localLines);
  // «تصحيح الإجراء»: سطر محلي بنفس الخدمة وإجراء عكس سطر اللجنة (اللجنة سمّعت استبعاد «صرف» أو العكس) ← بيحل محله
  const fixes = loc.filter((l) => l.fix);
  const src = cleanLines(cd.lines).flatMap((l) => {
    const f = fixes.find((x) => nm(x.service) === nm(l.service) && x.action !== l.action);
    return f ? [{ ...l, action: f.action, months: f.action === "exclude" ? null : l.months, local: true, fixedFrom: l.action }] : [l];
  });
  const have = new Set(src.map(key));
  return [...src, ...loc.filter((l) => !l.fix && !have.has(key(l))).map((l) => ({ ...l, local: true }))];
};
/** قرار من غير سطور من اللجنة (الخدمات بتتختار هنا) */
export const noSourceLines = (cd: Pick<CommitteeDecision, "lines">) => cleanLines(cd.lines).length === 0;
export const lineText = (l: CLine) => `${l.action === "exclude" ? "⛔ استبعاد " : ""}${l.service}${l.amount != null ? ` · ${l.amount} ج` : ""}${l.qty != null ? ` · ${l.qty} قطعة` : ""}${l.months != null ? ` · ${l.months === 0 ? "مرة واحدة" : `${l.months} شهر`}` : ""}${l.note ? ` · ${l.note}` : ""}`;

/** خانات اللجنة اللي لو اتغيّرت يبقى القرار «اتعدّل في المصدر» */
export type Snapshot = { caseCode: string; caseName: string; decisionDate: string | null; committeeType: string; generalStatus: string; decisionText: string; lines: CLine[]; deleted: boolean };
export const snapOf = (x: Pick<CommitteeDecision, "caseCode" | "caseName" | "decisionDate" | "committeeType" | "generalStatus" | "decisionText" | "lines" | "deleted">): Snapshot => ({
  caseCode: x.caseCode, caseName: x.caseName, decisionDate: x.decisionDate ? x.decisionDate.toISOString().slice(0, 10) : null,
  committeeType: x.committeeType, generalStatus: x.generalStatus, decisionText: x.decisionText, lines: cleanLines(x.lines), deleted: x.deleted,
});
const snapOfItem = (it: CItem): Snapshot => ({
  caseCode: String(it.case_code ?? "").trim(), caseName: String(it.case_name ?? "").trim(), decisionDate: it.decision_date || null,
  committeeType: it.committee_type || "", generalStatus: it.general_status || "", decisionText: it.decision_text || "", lines: cleanLines(it.social_lines), deleted: !!it.deleted,
});
/** الخانات اللي بيتحكم عليها (الاسم مش منها — تصحيح الاسم في مرسال مش تعديل في القرار) */
const keyOf = (s: Snapshot) => JSON.stringify([s.caseCode, s.decisionDate, s.committeeType, s.generalStatus, s.decisionText, s.lines, s.deleted]);
export const sameSnap = (a: Snapshot, b: Snapshot) => keyOf(a) === keyOf(b);

/** شهر التنفيذ المستحق: القرار من 1 لـ 18 ← الشهر اللي بعده، ومن 19 لآخر الشهر ← بعد شهرين */
export const dueMonth = (decisionDate: Date | string | null) => {
  if (!decisionDate) return null;
  const iso = typeof decisionDate === "string" ? decisionDate.slice(0, 10) : decisionDate.toISOString().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) ? suggestStart(iso) : null;
};
/** الدورة الحالية من 19 لـ 18: آخر يوم فيها والباقي منه */
export function cycleInfo(now = new Date()) {
  const t = todayISO(now);
  const [y, m, d] = t.split("-").map(Number);
  const endMonth = d <= 18 ? t.slice(0, 7) : addMonths(t.slice(0, 7), 1);
  const end = `${endMonth}-18`;
  const daysLeft = Math.round((Date.UTC(+end.slice(0, 4), +end.slice(5, 7) - 1, 18) - Date.UTC(y, m - 1, d)) / 864e5);
  const startMonth = addMonths(endMonth, -1);
  return { start: `${startMonth}-19`, end, daysLeft, closing: daysLeft <= 3, nextDue: addMonths(endMonth, 1) };
}
/** أيام من تاريخ (DATE) لحد النهارده بتوقيت القاهرة */
export function daysSince(d: Date | null) {
  if (!d) return null;
  const [y, m, dd] = todayISO().split("-").map(Number);
  return Math.max(0, Math.round((Date.UTC(y, m - 1, dd) - Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())) / 864e5));
}

export async function syncState(): Promise<SyncState> {
  const r = await prisma.setting.findUnique({ where: { key: SYNC_KEY } });
  return (r?.value ?? {}) as SyncState;
}
async function saveState(s: SyncState) {
  await prisma.setting.upsert({ where: { key: SYNC_KEY }, create: { key: SYNC_KEY, value: s as never }, update: { value: s as never } });
}

async function fetchPage(since: string | null | undefined, afterId: number, socialFrom: string) {
  const base = String(process.env.CASES_API_URL ?? "").replace(/\/+$/, "");
  const u = new URL(base + "/api/audit/committee-decisions");
  if (since) u.searchParams.set("updated_since", since);
  if (afterId) u.searchParams.set("after_id", String(afterId));
  u.searchParams.set("limit", "200");
  if (socialFrom) u.searchParams.set("social_from", socialFrom);
  const r = await fetch(u, { headers: { "x-integration-secret": String(process.env.CASES_LINK_SECRET ?? "") }, signal: AbortSignal.timeout(30_000), cache: "no-store" });
  const j = (await r.json().catch(() => null)) as { ok?: boolean; error?: string; items?: CItem[]; has_more?: boolean; next?: { updated_since: string | null; after_id: number } } | null;
  if (!r.ok || !j?.ok) throw new Error(`مرسال الأونلاين رد ${r.status}: ${j?.error ?? "رد غير متوقع"}`);
  return j;
}

/** نسخة جديدة من قرار — بتطبق قواعد الحالات. بترجع نوع اللي حصل */
export async function applyItem(it: CItem, now = new Date(), from = noLinesFrom()): Promise<"new" | "changed" | "same" | "skipped"> {
  const ref = Number(it.decision_id);
  if (!Number.isInteger(ref) || ref <= 0) return "skipped";
  const snap = snapOfItem(it);
  const version = String(it.version ?? "");
  const hasLines = snap.lines.length > 0 && !snap.deleted;
  // قرار اجتماعي من غير سطور (من تاريخ البداية) ← بيتسحب «ناقص الخدمات» والفريق بيختار الخدمات
  const needsLines = !hasLines && !snap.deleted && !!it.social && !!from && !!snap.decisionDate && snap.decisionDate >= from;
  const keep = hasLines || needsLines;
  const data = {
    caseCode: snap.caseCode, caseName: snap.caseName, decisionDate: snap.decisionDate ? new Date(`${snap.decisionDate}T00:00:00Z`) : null,
    committeeType: snap.committeeType, generalStatus: snap.generalStatus, decisionText: snap.decisionText, lines: snap.lines as unknown as Prisma.InputJsonValue,
    deleted: snap.deleted, sourceVersion: version, pulledAt: now,
  };
  return prisma.$transaction(async (tx) => {
    const cur = await tx.committeeDecision.findUnique({ where: { committeeRef: ref } });
    if (!cur) {
      if (!keep || !snap.caseCode) return "skipped"; // اتمسح أو مالوش خدمات اجتماعية قبل ما نشوفه
      await tx.committeeDecision.create({ data: { committeeRef: ref, ...data } });
      await logAudit(tx, null, "committee_pulled", snap.caseCode, { ref, version, lines: snap.lines.map(lineText), noLines: needsLines || undefined });
      return "new";
    }
    if (cur.sourceVersion === version) return "same";
    const changed = !sameSnap(snapOf(cur), snap);
    let status = cur.status;
    const extra: Prisma.CommitteeDecisionUpdateInput = {};
    if (changed && cur.status === "dismissed") {
      // «غير تابع للإدارة»: البيانات بتتحدّث بس القرار بيفضل ملغي — محدش يشتغل عليه
    } else if (changed) {
      if (cur.status === "pending" || cur.status === "correction" || cur.status === "cancelled") {
        status = keep ? "pending" : "cancelled";
        if (cur.status === "correction" && keep) extra.correctionRequested = false; // اتعدّل في مرسال ← رجع للتأكيد
        // القرار كان من غير سطور واللجنة كتبت الخدمات في مرسال ← هي اللي بتتنفذ (اللي الفريق اختاره بيتشال)؛
        // أما الخدمات الناقصة اللي اتضافت على سطور موجودة فبتفضل
        if (hasLines && cur.localLines != null && !cleanLines(cur.lines).length) { extra.localLines = Prisma.DbNull; extra.localLinesAt = null; extra.localLinesById = null; }
      } else {
        // اتأكد قبل كده: السيستم ما يغيّرش التنفيذ لوحده — بيعلّمه ويبلّغ المسؤول
        const back = cur.confirmedSnapshot ? sameSnap(cleanSnap(cur.confirmedSnapshot), snap) : false;
        status = back ? "confirmed" : "source_changed";
        if (!back) {
          extra.sourceChangedAt = now; extra.changeHandledAt = null; extra.changeHandledById = null; extra.changeNote = "";
          const who = cur.responsibleId || cur.confirmedById;
          await tx.task.create({ data: {
            kind: "manual", title: `قرار لجنة #${ref} اتعدّل${snap.deleted ? "/اتلغى" : ""} في مرسال بعد التأكيد — راجع النسختين`, opType: "قرار لجنة اتعدّل في المصدر",
            caseCode: cur.caseCode, assigneeId: who, dueAt: new Date(now.getTime() + 2 * 864e5), notes: `/committee/${cur.id}`,
          } });
        }
      }
    }
    await tx.committeeDecision.update({ where: { id: cur.id }, data: { ...data, ...extra, status } });
    if (changed) await logAudit(tx, null, status === "source_changed" ? "committee_source_changed" : status === "cancelled" ? "committee_cancelled" : "committee_updated", snap.caseCode,
      { ref, version, from: cur.status, to: status, deleted: snap.deleted, lines: snap.lines.map(lineText) });
    return changed ? "changed" : "same";
  });
}
const cleanSnap = (j: unknown): Snapshot => {
  const o = (j ?? {}) as Partial<Snapshot>;
  return { caseCode: String(o.caseCode ?? ""), caseName: String(o.caseName ?? ""), decisionDate: o.decisionDate ?? null, committeeType: String(o.committeeType ?? ""),
    generalStatus: String(o.generalStatus ?? ""), decisionText: String(o.decisionText ?? ""), lines: cleanLines(o.lines), deleted: !!o.deleted };
};
export { cleanSnap };

let running: Promise<SyncState> | null = null;
/** سحب كل اللي اتغيّر من آخر مرة (صفحات لحد ما يخلص). عملية واحدة بس في نفس الوقت (قفل في القاعدة كمان) */
export async function syncCommittee(by: string | null = null): Promise<SyncState> {
  if (running) return running;
  running = (async () => {
    const st = await syncState();
    const out: SyncState = { ...st, lastRunAt: new Date().toISOString() };
    if (!linkConfigured()) { out.lastError = "الربط مع مرسال الأونلاين مش متظبط (CASES_API_URL و CASES_LINK_SECRET في .env)"; await saveState(out); return out; }
    // قفل بمدة (lease) في جدول الإعدادات — مش advisory lock: Prisma بيوزّع الأوامر على اتصالات مختلفة فالفك كان بيفشل والقفل بيفضل ماسك
    const got = await prisma.$queryRaw<{ key: string }[]>`
      INSERT INTO "Setting" (key, value, "updatedAt") VALUES (${LOCK_KEY}, to_jsonb(now()::text), now())
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, "updatedAt" = now() WHERE "Setting"."updatedAt" < now() - interval '15 minutes'
      RETURNING key`;
    if (!got.length) return { ...st, lastError: "فيه سحب شغال دلوقتي — استنى دقيقة وجرّب تاني." };
    let nNew = 0, nChanged = 0;
    try {
      let since = st.since ?? null, afterId = st.afterId ?? 0;
      // تاريخ «من غير سطور» اتغيّر (أو أول مرة) ← نسحب تاني من التاريخ ده (المسحوب قبل كده مابيتكررش: نفس الإصدار = «same»)
      const from = noLinesFrom();
      if (from && (st.noLinesFrom ?? "") !== from) { const back = `${from}T00:00:00`; if (!since || since > back) { since = back; afterId = 0; } }
      out.noLinesFrom = from;
      for (let page = 0; page < 50; page++) {
        const j = await fetchPage(since, afterId, from);
        for (const it of j.items ?? []) {
          const r = await applyItem(it, new Date(), from);
          if (r === "new") nNew++; else if (r === "changed") nChanged++;
        }
        if (j.next?.updated_since) { since = j.next.updated_since; afterId = j.next.after_id ?? 0; }
        await saveState({ ...out, since, afterId });
        if (!j.has_more) break;
      }
      Object.assign(out, { since, afterId, lastOkAt: new Date().toISOString(), lastError: "", lastNew: nNew, lastChanged: nChanged });
      if (by || nNew || nChanged) await prisma.auditLog.create({ data: { userId: by, action: "committee_sync", target: "مرسال الأونلاين", meta: { new: nNew, changed: nChanged, manual: !!by } } });
    } catch (e) {
      out.lastError = (e as Error).message.slice(0, 300);
      console.error("[committee-sync]", out.lastError);
    } finally {
      await prisma.setting.delete({ where: { key: LOCK_KEY } }).catch(() => {});
    }
    await saveState(out);
    return out;
  })().finally(() => { running = null; });
  return running;
}

/** لو آخر سحب عدّى عليه ساعة (من الـtimer أو فتح القايمة) */
export async function maybeSync() {
  if (!linkConfigured()) return;
  const st = await syncState();
  if (st.lastRunAt && Date.now() - new Date(st.lastRunAt).getTime() < EVERY_MS - 60_000) return;
  await syncCommittee();
}

/** فلاتر قايمة قرارات اللجنة اللي بترجع معاكي بعد فتح قرار وتأكيده (tab/q/from/to/miss بس) */
export function committeeBack(raw: string | null | undefined): string {
  const src = new URLSearchParams(String(raw ?? "").replace(/^\?/, ""));
  const out = new URLSearchParams();
  for (const k of ["tab", "q", "from", "to", "miss", "ex"]) { const v = (src.get(k) ?? "").slice(0, 100); if (v) out.set(k, v); }
  return out.toString();
}
