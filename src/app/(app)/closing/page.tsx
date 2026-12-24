import Link from "next/link";
import { requirePageUser } from "@/lib/auth";
import { can } from "@/lib/perms";
import { userNames } from "@/lib/users";
import { closedLines, closingCandidates } from "@/lib/closing";
import { currentMonth, fmtMonth } from "@/lib/months";
import { DEC_STATUS_LABELS } from "@/lib/constants";
import { fmtTs } from "@/lib/format";
import { monthOf, monthOpts, one, qs, type SP } from "@/lib/page";
import { closeLines } from "@/actions/decisions";
import { decideRefundRepeat } from "@/actions/refunds";
import { prisma } from "@/lib/prisma";
import { money } from "@/lib/format";
import { Badge, CaseLink, PageHead, Table } from "@/components/ui";
import { MonthSelect, SelectAll } from "@/components/client";
import { ActionForm, ConfirmSubmit, Submit } from "@/components/forms";
import { Icon } from "@/components/icons";

/** قائمة الغلق: خدمات ما اتوصلناش فيها للحالة شهرين ورا بعض → غلق بسبب + شيت للإيميل */
export default async function ClosingPage({ searchParams }: { searchParams: SP }) {
  const u = await requirePageUser();
  const sp = await searchParams;
  const view = one(sp.view) || "candidates";
  const m = monthOf(sp);
  const [rows, closed, names, repeats, repeatN] = await Promise.all([
    view === "candidates" ? closingCandidates() : Promise.resolve([]),
    view === "closed" ? closedLines(m) : Promise.resolve([]),
    userNames(),
    view === "refunds" ? prisma.refundRepeat.findMany({ where: { status: "pending" }, orderBy: { createdAt: "asc" } }) : Promise.resolve([]),
    prisma.refundRepeat.count({ where: { status: "pending" } }),
  ]);
  const [rpCases, rpSvcs] = view === "refunds" ? await Promise.all([
    prisma.case.findMany({ where: { code: { in: repeats.map((r) => r.caseCode) } }, select: { code: true, name: true, phone: true } }),
    prisma.service.findMany({ where: { id: { in: repeats.map((r) => r.serviceId) } }, select: { id: true, name: true } }),
  ]) : [[], []];
  return (
    <>
      <PageHead title="قائمة الغلق" sub="الخدمات اللي ما اتوصلناش فيها للحالة شهرين ورا بعض (اتأجلت وما اتبعتش، أو 3 محاولات اتصال بدون رد). اقفل الخدمة بسبب، ونزّل الشيت وابعته في الإيميل للإثبات.">
        {view === "closed" && <MonthSelect value={m} options={monthOpts(m)} />}
      </PageHead>
      <div className="tabs" role="tablist">
        <Link role="tab" href="/closing" aria-current={view === "candidates" ? "page" : undefined}>مرشحة للغلق</Link>
        <Link role="tab" href="/closing?view=refunds" aria-current={view === "refunds" ? "page" : undefined}>تكرار الاسترداد{repeatN > 0 && <> <Badge tone="bad">{repeatN}</Badge></>}</Link>
        <Link role="tab" href={`/closing${qs({ view: "closed", m: currentMonth() })}`} aria-current={view === "closed" ? "page" : undefined}>اتقفلت</Link>
      </div>
      {view === "refunds" ? (
        <div className="card">
          <p className="muted">أكواد اتسترد لها نفس الخدمة في أكتر من شهر (العدد من الإعدادات). <b>الكود مابيدخلش أي دفعة صرف لحد ما تختاري إجراء.</b></p>
          <Table wide heads={["الحالة", "الخدمة", "سبب الترشيح", "الإجراء"]} empty="مفيش أكواد مرشحة بسبب تكرار الاسترداد.">
            {repeats.map((r) => {
              const c = rpCases.find((x) => x.code === r.caseCode), sv = rpSvcs.find((x) => x.id === r.serviceId);
              const ms = (Array.isArray(r.months) ? r.months : []) as { month: string; amount: number; reason: string }[];
              return (
                <tr key={r.id}>
                  <td className="nowrap"><CaseLink code={r.caseCode} name={c?.name} /><span className="cell-sub num">{c?.phone}</span></td>
                  <td>{sv?.name ?? "—"}</td>
                  <td><b>اتسترد في {ms.length} شهور:</b>{ms.map((x) => <div key={x.month}><b>{fmtMonth(x.month)}</b> · {money(x.amount)} ج <span className="muted">· {x.reason}</span></div>)}</td>
                  <td>
                    {can(u, "decision.stop") ? (
                      <div className="stack-sm">
                        <ActionForm action={decideRefundRepeat} className="inline" feedbackTop={false}>
                          <input type="hidden" name="id" value={r.id} /><input type="hidden" name="how" value="close" />
                          <ConfirmSubmit className="btn danger small" confirmText={`غلق «${sv?.name}» للكود ${r.caseCode} وإرسال الحالة لإعادة البحث؟`}>غلق الخدمة وإرسالها لإعادة البحث</ConfirmSubmit>
                        </ActionForm>
                        <ActionForm action={decideRefundRepeat} className="inline" feedbackTop={false}>
                          <input type="hidden" name="id" value={r.id} /><input type="hidden" name="how" value="waive" />
                          <ConfirmSubmit className="btn secondary small" confirmText={`التغاضي عن الاستردادات السابقة للكود ${r.caseCode}: الحالة هتكمّل قرارها عادي لكن من غير أي تعويض عن الاستردادات اللي فاتت، وأي تعويض متسجل ولسه ما اتصرفش هيتلغي. متأكدة؟`}>التغاضي واستكمال القرار بدون تعويض</ConfirmSubmit>
                        </ActionForm>
                      </div>
                    ) : <span className="muted">محتاج صلاحية غلق الخدمات</span>}
                  </td>
                </tr>
              );
            })}
          </Table>
        </div>
      ) : view === "candidates" ? (
        <ActionForm action={closeLines} resetOnOk>
          <div className="card">
            <div className="toolbar">
              <span className="muted"><b>{rows.length}</b> خدمة مرشحة للغلق</span>
              <span className="spacer" />
              {rows.length > 0 && <a className="btn secondary" href="/api/export/closing?format=xlsx"><Icon.download /> تصدير Excel</a>}
            </div>
            {can(u, "decision.stop") && rows.length > 0 && (
              <div className="toolbar">
                <label className="field grow"><span>سبب الغلق *</span><input name="reason" defaultValue="عدم الوصول للحالة شهرين متتاليين (3 محاولات اتصال بدون رد)" /></label>
                <div className="auto"><Submit className="btn danger">غلق الخدمة للمحدد</Submit></div>
              </div>
            )}
            <Table wide heads={[<SelectAll key="a" name="ids" />, "الحالة", "الخدمة", "القرار", "الشهور", "محاولات الاتصال"]} empty="مفيش خدمات مرشحة للغلق دلوقتي.">
              {rows.map((r) => (
                <tr key={r.lineId}>
                  <td><input type="checkbox" name="ids" value={r.lineId} aria-label="تحديد" /></td>
                  <td className="nowrap"><CaseLink code={r.caseCode} name={r.name} /><span className="cell-sub num">{r.phone}</span></td>
                  <td className="nowrap">{r.service}{r.beneficiary && <span className="cell-sub">المستفيد: {r.beneficiary}</span>}</td>
                  <td className="clip"><Link href={`/decisions/${r.decisionId}`}>{r.decisionNo}</Link>{r.decisionText && <div className="clamp muted">{r.decisionText}</div>}</td>
                  <td>{r.months.map((x) => <div key={x.month}><b>{fmtMonth(x.month)}</b> <span className="muted">· {x.why}</span></div>)}</td>
                  <td className="info-cell">{r.attempts.length ? r.attempts.slice(-6).map((a, i) => <div key={i}><span className="num">{fmtTs(a.at)}</span> · {a.kind} · {a.result} <span className="muted">· {a.by}</span></div>) : <span className="muted">ما اتسجلش اتصال</span>}</td>
                </tr>
              ))}
            </Table>
          </div>
        </ActionForm>
      ) : (
        <div className="card">
          <div className="toolbar">
            <span className="muted"><b>{closed.length}</b> خدمة اتقفلت في {fmtMonth(m)}</span>
            <span className="spacer" />
            {closed.length > 0 && <a className="btn secondary" href={`/api/export/closing${qs({ view: "closed", m, format: "xlsx" })}`}><Icon.download /> تصدير Excel للإيميل</a>}
          </div>
          <Table heads={["الحالة", "الخدمة", "القرار", "السبب", "قفلها", "الوقت"]} empty="مفيش خدمات اتقفلت في الشهر ده.">
            {closed.map((l) => (
              <tr key={l.id}>
                <td className="nowrap"><CaseLink code={l.caseCode} name={l.decision.case.name} /></td>
                <td>{l.service.name}{l.beneficiary && <span className="cell-sub">المستفيد: {l.beneficiary}</span>}</td>
                <td><Link href={`/decisions/${l.decisionId}`}>{l.decision.no}</Link>{l.decision.status !== "active" && <span className="cell-sub"><Badge tone="bad">القرار: {DEC_STATUS_LABELS[l.decision.status]}</Badge></span>}</td>
                <td>{l.stopReason}</td>
                <td>{names.name(l.stoppedById)}</td>
                <td className="nowrap">{fmtTs(l.stoppedAt)}</td>
              </tr>
            ))}
          </Table>
        </div>
      )}
    </>
  );
}
