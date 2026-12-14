import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/auth";
import { can } from "@/lib/perms";
import { prisma } from "@/lib/prisma";
import { userNames } from "@/lib/users";
import { fmtMonth } from "@/lib/months";
import { fmtDate, fmtTs } from "@/lib/format";
import { CHECK_LABELS, LEVEL_LABELS, REASON_LABELS, SEVERITY_LABELS, VERDICTS, VERDICT_LABELS, VERDICT_TONE } from "@/lib/qa/const";
import { reevaluate, saveReview } from "@/actions/quality";
import { Badge, CaseLink, PageHead } from "@/components/ui";
import { ActionForm, Submit } from "@/components/forms";
import { QaNav } from "../../../nav";

/** الدليل بشكل مقروء (تواريخ وأعداد بس — مفيش بيانات شخصية) */
const EV_LABELS: Record<string, string> = {
  months: "الشهور", month: "الشهر", v: "الحكم", sentAt: "اتبعت", firstCall: "أول مكالمة", attempts: "المحاولات", paid: "اتصرف",
  follow: "المتابعة", confirmedAt: "التأكيد", operations: "العمليات", sixth: "المحاولة السادسة", permit: "إذن الصرف", deadline: "الميعاد",
  end: "نهاية القرار", at: "التاريخ", receivedAt: "الاستلام", ref: "مرجع الإيصال", complaints: "الشكاوى", reason: "السبب", answered: "اترد",
  how: "الطريقة", kind: "النوع", items: "البنود", opsMonth: "شهر التشغيل", batch: "الدفعة", toPurchaseAt: "اتحوّل للشراء", orderAt: "أمر الشراء",
  purchaseRef: "مرجع الشراء", qty: "الكمية", amount: "المبلغ", inkindDays: "الأيام", decision: "القرار", transfer: "التحويل", lte: "لحد",
};
const EV_VALUES: Record<string, string> = { none: "مفيش", no_answer: "لا رد", ...VERDICT_LABELS };
function evValue(k: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "نعم" : "لا";
  if (Array.isArray(v)) return v.map((x) => evValue(k, x)).join("، ");
  if (typeof v === "object") return Object.entries(v as Record<string, unknown>).map(([a, b]) => `${EV_LABELS[a] ?? a}: ${evValue(a, b)}`).join(" · ");
  const t = String(v);
  if (/^\d{4}-\d{2}$/.test(t)) return fmtMonth(t);
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return fmtDate(t.length > 10 ? new Date(t) : new Date(`${t}T12:00:00`));
  return EV_VALUES[t] ?? t;
}
function Evidence({ e }: { e: unknown }) {
  if (!e || typeof e !== "object") return null;
  const entries = Object.entries(e as Record<string, unknown>).filter(([, v]) => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && !v.length));
  if (!entries.length) return null;
  return (
    <div className="cell-sub qa-ev">
      {entries.map(([k, v]) =>
        Array.isArray(v) && v.some((x) => x && typeof x === "object") ? (
          <div key={k} className="qa-ev-list"><b>{EV_LABELS[k] ?? k}</b>{v.map((x, i) => <span key={i}>{evValue(k, x)}</span>)}</div>
        ) : (
          <span key={k}><b>{EV_LABELS[k] ?? k}</b> {evValue(k, v)}</span>
        ),
      )}
    </div>
  );
}

export default async function ReviewPage({ params }: { params: Promise<{ id: string; cid: string }> }) {
  const u = await requirePageUser();
  const { id, cid } = await params;
  const sc = await prisma.qaSampleCase.findUnique({ where: { id: cid }, include: { sample: true, results: true } });
  if (!sc || sc.sampleId !== id) notFound();
  const [items, names, findings] = await Promise.all([
    prisma.qaItem.findMany({ where: { id: { in: sc.results.map((r) => r.itemId) } } }),
    userNames(),
    prisma.qaFinding.findMany({ where: { resultId: { in: sc.results.map((r) => r.id) } }, select: { no: true, id: true, resultId: true, status: true } }),
  ]);
  const itemOf = new Map(items.map((i) => [i.id, i]));
  const rows = [...sc.results].sort((a, b) => (itemOf.get(a.itemId)?.sort ?? 0) - (itemOf.get(b.itemId)?.sort ?? 0));
  const own = sc.staffIds.includes(u.id);
  const editable = can(u, "qa") && !sc.approvedAt && !own;
  return (
    <>
      <PageHead title={`مراجعة عملية — ${sc.caseCode}`} sub={<>عينة <Link href={`/quality/samples/${id}`}>#{sc.sample.no}</Link> · {fmtMonth(sc.month)} · {sc.serviceName} ({sc.serviceGroup}) · المنفذ {names.name(sc.staffId)} · تاريخ التنفيذ <span className="num">{fmtDate(sc.executedAt)}</span> · سبب الاختيار: {REASON_LABELS[sc.reason]} — {sc.reasonNote}</>}>
        <CaseLink code={sc.caseCode} />
        {editable && (
          <ActionForm action={reevaluate} className="inline">
            <input type="hidden" name="id" value={sc.id} />
            <Submit className="btn secondary small" pendingText="جارٍ التقييم…">إعادة التقييم الآلي</Submit>
          </ActionForm>
        )}
      </PageHead>
      <QaNav current="samples" />
      {own && !sc.approvedAt && <div className="alert bad" role="alert">إنت شاركت في تنفيذ العملية دي — مينفعش تراجعها. مراجع تاني لازم يراجعها ويعتمدها.</div>}
      {sc.approvedAt && <div className="alert ok">اتعتمدت {fmtTs(sc.approvedAt)} بواسطة {names.name(sc.approvedById)} — مقفولة.</div>}
      <ActionForm action={saveReview} className="stack">
        <input type="hidden" name="id" value={sc.id} />
        <div className="card">
          <p className="muted">كل حكم آلي «مقترح» ومعاه سببه ودليله. تقدر تغيّره بس لازم تكتب السبب (بيتسجل). البنود البشرية فاضية — قيّمها من الأدلة. الفاضي وقت الاعتماد بياخد المقترح، واللي مالوش مقترح بيفضل «ما اتقيّمش» وبرا الحساب.</p>
          <div className="table-wrap wide">
            <table className="qa-review">
              <thead><tr><th>البند</th><th>المقترح وسببه</th><th>الحكم</th><th>ملاحظة المراجع / سبب التغيير</th></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const it = itemOf.get(r.itemId);
                  const f = findings.find((x) => x.resultId === r.id);
                  return (
                    <tr key={r.id}>
                      <td style={{ minWidth: 220 }}>
                        <b className="num">{r.itemCode}</b> {it?.question}
                        <span className="cell-sub">{LEVEL_LABELS[it?.level ?? ""]} · {CHECK_LABELS[it?.check ?? ""]} · خطورة {it ? SEVERITY_LABELS[it.severity] : "—"} · {it?.ref ? `${it.ref} · ` : ""}إصدار {r.itemVersion}</span>
                      </td>
                      <td style={{ minWidth: 260 }}>
                        {r.proposed ? <Badge tone={VERDICT_TONE[r.proposed]}>{VERDICT_LABELS[r.proposed]}</Badge> : <Badge>للمراجع</Badge>} {r.proposedReason}
                        <Evidence e={r.evidence} />
                      </td>
                      <td>
                        {editable ? (
                          <select name={`v_${r.id}`} defaultValue={r.verdict ?? ""} aria-label={`حكم ${r.itemCode}`}>
                            <option value="">{r.proposed ? `المقترح (${VERDICT_LABELS[r.proposed]})` : "— ما اتقيّمش —"}</option>
                            {VERDICTS.map((v) => <option key={v} value={v}>{VERDICT_LABELS[v]}</option>)}
                          </select>
                        ) : (() => { const v = r.verdict ?? (sc.approvedAt ? null : r.proposed); return v ? <Badge tone={VERDICT_TONE[v]}>{VERDICT_LABELS[v]}</Badge> : <span className="muted">ما اتقيّمش</span>; })()}
                        {r.verdict && r.proposed && r.verdict !== r.proposed && <span className="cell-sub">اتغيّر من المقترح</span>}
                        {f && <span className="cell-sub"><Link href={`/quality/findings/${f.id}`}>ملاحظة #{f.no}</Link></span>}
                      </td>
                      <td style={{ minWidth: 220 }}>
                        {editable ? (
                          <div className="stack" style={{ gap: 4 }}>
                            <input name={`n_${r.id}`} defaultValue={r.note} placeholder="ملاحظة المراجع" aria-label={`ملاحظة ${r.itemCode}`} />
                            <input name={`o_${r.id}`} defaultValue={r.overrideReason} placeholder="سبب تغيير الحكم الآلي (لو غيّرته)" aria-label={`سبب تغيير ${r.itemCode}`} />
                          </div>
                        ) : <>{r.note}{r.overrideReason && <span className="cell-sub">سبب التغيير: {r.overrideReason}</span>}{r.decidedById && <span className="cell-sub">{names.name(r.decidedById)} · {fmtTs(r.decidedAt)}</span>}</>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {!rows.length && <div className="empty">مفيش بنود بتنطبق على العملية دي (الخدمة مش مربوطة ببنود، أو اتنفذت قبل سريان الإجراء).</div>}
        </div>
        {editable && (
          <div className="row">
            <Submit className="btn secondary">حفظ</Submit>
            <Submit name="approve" value="1" pendingText="جارٍ الاعتماد…">حفظ واعتماد</Submit>
          </div>
        )}
      </ActionForm>
    </>
  );
}
