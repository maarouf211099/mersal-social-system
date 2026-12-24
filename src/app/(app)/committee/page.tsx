import Link from "next/link";
import type { CommitteeStatus } from "@prisma/client";
import { requirePageUser } from "@/lib/auth";
import { can } from "@/lib/perms";
import { prisma } from "@/lib/prisma";
import { userNames } from "@/lib/users";
import { fmtMonth } from "@/lib/months";
import { fmtDate, fmtTs } from "@/lib/format";
import { one, qs, type SP } from "@/lib/page";
import { STATUS_LABELS, cleanLines, effLines, noSourceLines, cycleInfo, daysSince, dueMonth, lineText, linkConfigured, maybeSync, syncState, committeeBack } from "@/lib/committee";
import { dismissCommittee, syncNow, undismissCommittee } from "@/actions/committee";
import { Badge, CaseLink, PageHead, Table } from "@/components/ui";
import { ActionForm, ConfirmSubmit, Submit } from "@/components/forms";
import { AutoSubmitSelect } from "@/components/client";

const TABS: { key: string; label: string; st: CommitteeStatus[] }[] = [
  { key: "pending", label: "في انتظار التأكيد", st: ["pending"] },
  { key: "correction", label: "طلب تصحيح للجنة", st: ["correction"] },
  { key: "changed", label: "اتعدّل في المصدر", st: ["source_changed"] },
  { key: "confirmed", label: "اتأكدت", st: ["confirmed"] },
  { key: "cancelled", label: "اتلغت في المصدر", st: ["cancelled"] },
  { key: "dismissed", label: "غير تابع للإدارة", st: ["dismissed"] },
];
const TONE: Record<CommitteeStatus, string> = { pending: "warn", correction: "bad", confirmed: "ok", source_changed: "bad", cancelled: "", dismissed: "" };

/** قرارات اللجنة المسحوبة من مرسال الأونلاين — الموظفة بتأكّد بس (بدل «تسجيل كود وقرار» يدوي) */
export default async function CommitteePage({ searchParams }: { searchParams: SP }) {
  const u = await requirePageUser();
  const sp = await searchParams;
  const tab = TABS.find((t) => t.key === one(sp.tab)) ?? TABS[0];
  const q = one(sp.q).trim();
  const miss = one(sp.miss); // «ناقص الخدمات» بس / اللي ليه خدمات بس
  const ex = one(sp.ex); // الحالة موجودة عندنا في الملف / جديدة
  // فلتر تاريخ القرار (من / إلى)
  const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
  const from = isDay(one(sp.from)) ? one(sp.from) : "", to = isDay(one(sp.to)) ? one(sp.to) : "";
  const dateW = from || to ? { decisionDate: { ...(from ? { gte: new Date(`${from}T00:00:00Z`) } : {}), ...(to ? { lte: new Date(`${to}T00:00:00Z`) } : {}) } } : {};
  // راجعة من التأكيد: القرار اتسجل فين (والقديم بنفس الخدمة اتقفل ولا لأ)
  const doneId = one(sp.done);
  const done = doneId ? await prisma.committeeDecision.findUnique({ where: { id: doneId }, select: { committeeRef: true, caseCode: true, caseName: true, status: true, decisionId: true } }) : null;
  const [doneDec, doneRepl] = done ? await Promise.all([
    done.decisionId ? prisma.decision.findUnique({ where: { id: done.decisionId }, select: { id: true, no: true, _count: { select: { lines: true } } } }) : null,
    prisma.auditLog.findMany({ where: { action: "committee_replaced", target: done.caseCode, meta: { path: ["ref"], equals: done.committeeRef } }, select: { meta: true } }),
  ]) : [null, []];
  maybeSync().catch(() => {}); // لو آخر سحب عدّى عليه ساعة — في الخلفية
  const [rows, counts, st, names] = await Promise.all([
    prisma.committeeDecision.findMany({
      where: { status: { in: tab.st }, ...dateW, ...(q ? { OR: [{ caseCode: { contains: q } }, { caseName: { contains: q } }, ...(/^\d+$/.test(q) ? [{ committeeRef: Number(q) }] : [])] } : {}) },
      orderBy: tab.key === "confirmed" ? [{ confirmedAt: "desc" }] : [{ decisionDate: "asc" }, { committeeRef: "asc" }], take: 500,
    }),
    prisma.committeeDecision.groupBy({ by: ["status"], _count: true }),
    syncState(),
    userNames(),
  ]);
  const n = (s: CommitteeStatus[]) => counts.filter((c) => s.includes(c.status)).reduce((a, c) => a + c._count, 0);
  const cyc = cycleInfo();
  const open = tab.key === "pending" || tab.key === "correction";
  // الفلاتر الحالية بتتبعت مع فتح القرار وبترجع بعد التأكيد / «رجوع للقايمة»
  const back = committeeBack(new URLSearchParams({ tab: tab.key, q, from, to, miss, ex }).toString());
  // الحالة موجودة عندنا في الملف؟ + قراراتها الشغالة
  const codes = [...new Set(rows.map((r) => r.caseCode).filter(Boolean))];
  const [known, decs] = await Promise.all([
    prisma.case.findMany({ where: { code: { in: codes } }, select: { code: true } }),
    prisma.decision.groupBy({ by: ["caseCode"], where: { caseCode: { in: codes }, status: "active" }, _count: true }),
  ]);
  const inFile = new Set(known.map((c) => c.code));
  const activeN = new Map(decs.map((d) => [d.caseCode, d._count]));
  const dismissedId = one(sp.dismissed);
  const dismissedCd = dismissedId ? await prisma.committeeDecision.findUnique({ where: { id: dismissedId }, select: { id: true, committeeRef: true, caseCode: true, status: true, dismissReason: true } }) : null;
  const missingN = open ? rows.filter((r) => noSourceLines(r) && !cleanLines(r.localLines).length).length : 0;
  const shown0 = miss === "1" ? rows.filter((r) => noSourceLines(r) && !cleanLines(r.localLines).length) : miss === "0" ? rows.filter((r) => effLines(r).length > 0) : rows;
  const shown = ex === "1" ? shown0.filter((r) => inFile.has(r.caseCode)) : ex === "0" ? shown0.filter((r) => !inFile.has(r.caseCode)) : shown0;
  const exN = shown0.filter((r) => inFile.has(r.caseCode)).length;
  return (
    <>
      <PageHead title="قرارات اللجنة" sub="بتتسحب لوحدها كل ساعة من مرسال الأونلاين (القرارات اللي فيها خدمات اجتماعية، والقرارات الاجتماعية اللي جت من غير خدمات بتظهر «ناقص الخدمات» وتختاريها من نص القرار — من غير الطبي والمساهمة). خانات اللجنة للقراءة بس: إنتي بتكمّلي بيانات الاستلام والمسؤول وتأكّدي، ولو فيه غلط «طلب تصحيح للجنة».">
        {can(u, "decision") && (
          <ActionForm action={syncNow} className="inline">
            <Submit className="btn secondary small" pendingText="جارٍ السحب…">اسحب دلوقتي</Submit>
          </ActionForm>
        )}
      </PageHead>
      <div className="muted" style={{ marginBottom: 8 }}>
        {!linkConfigured() ? <Badge tone="bad">الربط مع مرسال الأونلاين مش متظبط (CASES_API_URL / CASES_LINK_SECRET)</Badge>
          : <>آخر سحب: <b className="num">{st.lastRunAt ? fmtTs(new Date(st.lastRunAt)) : "—"}</b>{st.lastOkAt && <> · آخر سحب ناجح <span className="num">{fmtTs(new Date(st.lastOkAt))}</span></>}
            {st.lastError && <> · <Badge tone="bad">{st.lastError}</Badge></>}</>}
      </div>
      {open && n(["pending"]) > 0 && cyc.closing && (
        <div className="alert bad" role="alert">⏰ الدورة الحالية ({cyc.start} ← {cyc.end}) بتخلص {cyc.daysLeft === 0 ? "النهارده" : `بعد ${cyc.daysLeft} يوم`} — فيه <b>{n(["pending"])}</b> قرار لسه ما اتأكدش. أكّديهم قبل التوليد عشان صرفهم مايتأخرش.</div>
      )}
      {done?.status === "confirmed" && (
        <div className="alert ok" role="status">
          <span>✅ اتأكد قرار اللجنة #{done.committeeRef} للحالة <b className="num">{done.caseCode}</b>{done.caseName ? ` (${done.caseName})` : ""}
            {doneDec ? <> واتسجل في «الحالات والقرارات» قرار <b className="num">{doneDec.no}</b> ({doneDec._count.lines} خدمة)</> : " (استبعاد بس — مفيش قرار صرف جديد)"}
            {doneRepl.length > 0 && <> · اتقفل القديم بنفس الخدمة: {doneRepl.map((a) => { const m = (a.meta ?? {}) as { old?: string; service?: string; closeAt?: string | null }; return `${m.old ?? ""} (${m.service ?? ""}) ${m.closeAt ? `على ${fmtMonth(m.closeAt)}` : "اتلغى — مااتبعتش منه حاجة"}`; }).join(" · ")}</>}
            {doneRepl.length === 0 && doneDec && " · القرارات القديمة للحالة زي ما هي"}.
          </span>
          <span className="inline"><Link className="btn small" href={`/cases/${encodeURIComponent(done.caseCode)}`}>افتح الحالة</Link>{doneDec && <Link className="btn secondary small" href={`/decisions/${doneDec.id}`}>افتح القرار</Link>}</span>
        </div>
      )}
      {dismissedCd?.status === "dismissed" && (
        <div className="alert ok inline" role="status">
          <span>اتلغى قرار اللجنة #{dismissedCd.committeeRef} للحالة <b className="num">{dismissedCd.caseCode}</b> — {dismissedCd.dismissReason}. مش هيتسحب في «الحالات والقرارات».</span>
          <ActionForm action={undismissCommittee} className="inline" feedbackTop={false}><input type="hidden" name="id" value={dismissedCd.id} /><Submit className="btn secondary small">تراجع</Submit></ActionForm>
        </div>
      )}
      <div className="tabs" role="tablist">
        {TABS.map((t) => (
          <Link key={t.key} role="tab" href={`/committee${qs({ tab: t.key, q: q || undefined, from: from || undefined, to: to || undefined })}`} aria-current={t.key === tab.key ? "page" : undefined}>
            {t.label}{n(t.st) > 0 && <span className="count">{n(t.st)}</span>}
          </Link>
        ))}
      </div>
      <div className="card">
        <form className="toolbar" action="/committee">
          <input type="hidden" name="tab" value={tab.key} />
          <label className="field grow"><span>بحث</span><input name="q" defaultValue={q} placeholder="كود الحالة / الاسم / رقم القرار في مرسال" /></label>
          <label className="field"><span>تاريخ القرار من</span><input type="date" name="from" defaultValue={from} max={to || undefined} /></label>
          <label className="field"><span>إلى</span><input type="date" name="to" defaultValue={to} min={from || undefined} /></label>
          {open && <label className="field"><span>الخدمات</span><AutoSubmitSelect name="miss" defaultValue={miss}><option value="">الكل</option><option value="1">ناقص الخدمات ({missingN})</option><option value="0">ليه خدمات</option></AutoSubmitSelect></label>}
          <label className="field"><span>الحالة في الملف</span><AutoSubmitSelect name="ex" defaultValue={ex}><option value="">الكل</option><option value="1">موجودة عندنا ({exN})</option><option value="0">جديدة — مش عندنا ({shown0.length - exN})</option></AutoSubmitSelect></label>
          <div className="auto"><button className="btn secondary">بحث</button>{(q || from || to || miss || ex) && <Link className="btn ghost small" href={`/committee${qs({ tab: tab.key })}`}>مسح الفلاتر</Link>}</div>
          <span className="spacer" /><span className="muted"><b>{shown.length}</b> قرار</span>
        </form>
        <Table wide heads={["قرار مرسال", "الحالة", "تاريخ القرار", "من صدوره", "شهر التنفيذ المستحق", "الخدمات", "الوضع", ""]} empty="مفيش قرارات هنا.">
          {shown.map((r) => {
            const due = dueMonth(r.decisionDate);
            const late = open && due != null && due <= cyc.nextDue && cyc.closing;
            const days = daysSince(r.decisionDate);
            return (
              <tr key={r.id}>
                <td className="nowrap num">#{r.committeeRef}<span className="cell-sub">{r.committeeType}</span></td>
                <td className="nowrap"><CaseLink code={r.caseCode} name={r.caseName} />
                  <span className="cell-sub">{inFile.has(r.caseCode)
                    ? <Badge tone="ok">موجودة في الملف{activeN.get(r.caseCode) ? ` · ${activeN.get(r.caseCode)} قرار ساري` : " · مفيش قرار ساري"}</Badge>
                    : <Badge tone="info">جديدة — مش في الملف</Badge>}</span></td>
                <td className="nowrap num">{fmtDate(r.decisionDate)}</td>
                <td className="nowrap">{days != null ? <Badge tone={open && days > 7 ? "bad" : open && days > 3 ? "warn" : ""}>{days} يوم</Badge> : "—"}</td>
                <td className="nowrap">{due ? <>{fmtMonth(due)}{late && <span className="cell-sub"><Badge tone="bad">الدورة بتقفل</Badge></span>}</> : "—"}</td>
                <td>
                  {noSourceLines(r) && (cleanLines(r.localLines).length ? <span className="cell-sub"><Badge tone="info">الخدمات اتختارت هنا</Badge></span> : open ? <Badge tone="warn">ناقص الخدمات — اختاريها من نص القرار</Badge> : <span className="muted">من غير خدمات</span>)}
                  {effLines(r).map((l, i) => <div key={i} className={l.action === "exclude" ? "text-bad" : ""}>{lineText(l)}</div>)}
                  {noSourceLines(r) && !cleanLines(r.localLines).length && r.decisionText && <span className="cell-sub" title={r.decisionText}>{r.decisionText.slice(0, 120)}{r.decisionText.length > 120 ? "…" : ""}</span>}
                </td>
                <td className="nowrap">
                  <Badge tone={TONE[r.status]}>{STATUS_LABELS[r.status]}</Badge>
                  {r.status === "correction" && <span className="cell-sub">{r.correctionReason}</span>}
                  {r.status === "confirmed" && <span className="cell-sub">{names.name(r.confirmedById)} · {fmtTs(r.confirmedAt)}</span>}
                  {r.decisionId && <span className="cell-sub"><Link href={`/decisions/${r.decisionId}`}>اتسجل في الحالات والقرارات ←</Link></span>}
                  {r.status === "source_changed" && <span className="cell-sub">{fmtTs(r.sourceChangedAt)}{r.deleted ? " · اتمسح" : ""}</span>}
                </td>
                <td className="nowrap"><Link className="btn small" href={`/committee/${r.id}${back ? `?back=${encodeURIComponent(back)}` : ""}`}>{r.status === "pending" ? "مراجعة وتأكيد" : "فتح"}</Link>
                  {(r.status === "pending" || r.status === "correction") && can(u, "decision") && (
                    <ActionForm action={dismissCommittee} className="inline" feedbackTop={false}>
                      <input type="hidden" name="id" value={r.id} />
                      <ConfirmSubmit className="btn ghost small" confirmText={`إلغاء قرار اللجنة #${r.committeeRef} (${r.caseCode}) — غير تابع للإدارة؟ مش هيتسحب في «الحالات والقرارات» ومحدش هيشتغل عليه.`}>إلغاء — غير تابع للإدارة</ConfirmSubmit>
                    </ActionForm>
                  )}
                  {r.status === "dismissed" && <span className="cell-sub">{r.dismissReason} · {names.name(r.dismissedById)}</span>}
                </td>
              </tr>
            );
          })}
        </Table>
      </div>
    </>
  );
}
