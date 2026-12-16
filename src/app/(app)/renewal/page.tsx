import Link from "next/link";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/perms";
import { userNames } from "@/lib/users";
import { RENEWAL_LABELS } from "@/lib/constants";
import { addMonths, fmtMonth, isMonth, toIdx } from "@/lib/months";
import { fmtTs, money } from "@/lib/format";
import { monthOf, monthOpts, one, qs, type SP } from "@/lib/page";
import { endingBulk, markNotRenewed, sendCodesForRenewal, sendForRenewal, stopDecisions } from "@/actions/decisions";
import { Badge, CaseLink, PageHead, Seg, Table } from "@/components/ui";
import { MonthSelect, SelectAll } from "@/components/client";
import { ActionForm, Submit } from "@/components/forms";
import { Icon } from "@/components/icons";
import { renewalLists, type RenewalView } from "@/lib/renewal-list";

export default async function RenewalPage({ searchParams }: { searchParams: SP }) {
  const u = await requirePageUser();
  const sp = await searchParams;
  const m = monthOf(sp), view = one(sp.view) || "soon";
  const PER = 100;
  // القوائم كـ ids (استعلام مجمّع)، والتفاصيل بتتحمّل للصفحة المعروضة بس
  const [{ ids, endOf, renewLead, cm }, names] = await Promise.all([renewalLists(m), userNames()]);
  const st = { renewLead };
  const lists = ids;
  // «تنتهي خلال»: ممكن يتفلتر على شهر انتهاء واحد جوه الفترة (end)
  const endSel = view === "soon" && isMonth(one(sp.end)) ? one(sp.end) : "";
  const soonMonths = Array.from({ length: renewLead + 1 }, (_, i) => addMonths(m, i)).filter((x) => x >= cm);
  const soonCount = (x: string) => ids.soon.filter((id) => endOf.get(id) === x).length;
  const all0 = ids[view as RenewalView] ?? ids.soon;
  const all = endSel ? all0.filter((id) => endOf.get(id) === endSel) : all0;
  const range = `${fmtMonth(soonMonths[0] ?? m)} لـ${fmtMonth(addMonths(m, renewLead))}`;
  const pages = Math.max(1, Math.ceil(all.length / PER));
  const page = Math.min(pages, Math.max(1, Number(one(sp.page)) || 1));
  const viewIds = all.slice((page - 1) * PER, page * PER);
  const order = new Map(viewIds.map((id, i) => [id, i]));
  const list = (await prisma.decision.findMany({ where: { id: { in: viewIds } }, include: { case: true, lines: { include: { service: true } } } }))
    .map((d) => ({ ...d, end: endOf.get(d.id) ?? d.lines.reduce((a, l) => (l.endMonth > a ? l.endMonth : a), "") })).sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  const hint = {
    ending: `قرارات مستمرة آخر شهر فيها ${fmtMonth(m)}. راجعها قبل قفل الشهر: أرسلها للتجديد، أو أغلقها «تمت»، أو أوقفها بسبب. أي حالة غير «مستمرة» بتطلع من الصرف واستكمال البيانات (اللي ما اتبعتش بيتوقف).`,
    soon: `قرارات مستمرة آخر شهر فيها من ${range}${endSel ? ` — معروض اللي بينتهي في ${fmtMonth(endSel)} بس` : ""}، ولسه ما اتبعتتش للتجديد. أول ما تتبعت بتنتقل لـ«أُرسلت للتجديد».`,
    sent: "قرارات أُرسلت للتجديد ولم يُسجل لها قرار جديد بعد.",
    ended: `قرارات حالتها «مستمر» وانتهت كل خدماتها قبل ${fmtMonth(cm)}. لا يُنشأ لها أي استحقاق، وتحتاج إغلاقاً رسمياً.`,
    noreply: "قرارات مستمرة آخر شهرين متابعة فيهم انتهوا بـ«لم يتم الرد» (3 محاولات كل شهر). راجعها وأوقفها أو حوّلها لإعادة البحث.",
  }[view as "soon"] ?? "";
  return (
    <>
      <PageHead title="التجديد والانتهاء" sub={hint}><MonthSelect value={m} options={monthOpts(m)} /></PageHead>
      <div className="toolbar">
        <Seg current={view} items={[
          { key: "ending", label: `تنتهي في ${fmtMonth(m)} (${lists.ending.length})`, href: `/renewal${qs({ m, view: "ending" })}` },
          { key: "soon", label: `تنتهي من ${range} (${lists.soon.length})`, href: `/renewal${qs({ m, view: "soon" })}` },
          { key: "sent", label: `أُرسلت للتجديد (${lists.sent.length})`, href: `/renewal${qs({ m, view: "sent" })}` },
          { key: "ended", label: `انتهت وتنتظر الإغلاق (${lists.ended.length})`, href: `/renewal${qs({ m, view: "ended" })}` },
          { key: "noreply", label: `عدم رد لشهرين متتاليين (${lists.noreply.length})`, href: `/renewal${qs({ m, view: "noreply" })}` },
        ]} />
        <a className="btn secondary" href={`/api/export/renewal${qs({ m, view, end: endSel || undefined, format: "xlsx" })}`}><Icon.download /> تصدير Excel</a>
      </div>
      {view === "soon" && (
        <div className="chips">
          <span className="muted">آخر شهر:</span>
          <Link href={`/renewal${qs({ m, view: "soon" })}`} aria-current={!endSel ? "page" : undefined}>الكل ({lists.soon.length})</Link>
          {soonMonths.map((x) => <Link key={x} href={`/renewal${qs({ m, view: "soon", end: x })}`} aria-current={endSel === x ? "page" : undefined}>{fmtMonth(x)} ({soonCount(x)})</Link>)}
        </div>
      )}
      {view === "ending" && (
        <div className="chips">
          <Link href={`/renewal${qs({ m: cm, view: "ending" })}`} aria-current={m === cm ? "page" : undefined}>تنتهي هذا الشهر ({fmtMonth(cm)})</Link>
          <Link href={`/renewal${qs({ m: addMonths(cm, 1), view: "ending" })}`} aria-current={m === addMonths(cm, 1) ? "page" : undefined}>تنتهي الشهر القادم ({fmtMonth(addMonths(cm, 1))})</Link>
        </div>
      )}
      {(view === "soon" || view === "ending" || view === "sent") && can(u, "renewal") && (
        <details className="box codes-renewal" style={{ marginBottom: 14 }}>
          <summary>إرسال حالات للتجديد بالكود (من خارج القائمة)</summary>
          <ActionForm action={sendCodesForRenewal} resetOnOk>
            <div className="row" style={{ marginTop: 10 }}>
              <label className="field" style={{ flex: "2 1 320px" }}><span>الأكواد (كود في كل سطر، أو بينهم مسافة / فاصلة)</span><textarea name="codes" rows={4} placeholder={"100094\n100147\n9458"} dir="ltr" required /></label>
              <label className="field"><span>ملاحظة الإرسال</span><input name="note" placeholder="مثال: أُرسلت لإدارة البحث" /></label>
              <div className="auto"><Submit className="btn primary">إرسال الأكواد للتجديد</Submit></div>
            </div>
            <p className="muted" style={{ marginTop: 8 }}>لكل كود بيتبعت آخر قرار مستمر له (أو آخر قرار لو مفيش مستمر)، ويظهر في «أُرسلت للتجديد». الأكواد اللي مش مسجلة في السيستم بتظهرلك في الرسالة.</p>
          </ActionForm>
        </details>
      )}
      <ActionForm action={view === "ending" ? endingBulk : view === "ended" || view === "noreply" ? stopDecisions : sendForRenewal} resetOnOk>
        <div className="card">
          <input type="hidden" name="f_view" value={view} /><input type="hidden" name="f_m" value={m} /><input type="hidden" name="f_end" value={endSel} />
          {all.length > list.length && view !== "sent" && (
            <label className="check all-matching"><input type="checkbox" name="allMatching" value="1" /> طبّق على كل الـ<b>{all.length.toLocaleString("en-US")}</b> قرار اللي في القائمة (مش بس الـ{list.length} المعروضين)</label>
          )}
          {view === "ending" && (
            <div className="toolbar">
              <label className="field grow"><span>ملاحظة / سبب (مطلوب للإيقاف)</span><input name="reason" placeholder="مثال: أُرسلت لإدارة البحث · أو سبب الإيقاف" /></label>
              <div className="auto inline">
                {can(u, "renewal") && <Submit className="btn primary" name="op" value="renew">إرسال المحدد للتجديد</Submit>}
                {can(u, "close") && <Submit className="btn secondary" name="op" value="close">إغلاق المحدد كمنتهي</Submit>}
                {can(u, "decision.stop") && <Submit className="btn danger" name="op" value="stop">إيقاف المحدد</Submit>}
              </div>
            </div>
          )}
          {view !== "sent" && view !== "ending" && (
            <div className="toolbar">
              {view === "noreply" ? (
                <><input type="hidden" name="status" value="stopped" /><input type="hidden" name="reason" value="عدم الرد لشهرين متتاليين" />
                  {can(u, "decision.stop") && <Submit className="btn danger">إيقاف المحدد (عدم الرد لشهرين)</Submit>}
                  {can(u, "renewal") && <span className="muted">أو أرسلها للتجديد / إعادة البحث من قائمة «تنتهي خلال».</span>}</>
              ) : view === "ended" ? (
                <><input type="hidden" name="status" value="ended" /><input type="hidden" name="reason" value="انتهاء المدة" />
                  {can(u, "close") && <Submit className="btn primary">إغلاق المحدد كمنتهي</Submit>}</>
              ) : (
                <><label className="field grow"><span>ملاحظة الإرسال (مثال: أُرسلت لإدارة البحث)</span><input name="note" /></label>
                  {can(u, "renewal") && <div className="auto"><Submit className="btn primary">إرسال المحدد للتجديد</Submit></div>}</>
              )}
            </div>
          )}
          <Table heads={[<SelectAll key="a" name="ids" />, "رقم", "الحالة", "التواصل", "الخدمات", "آخر شهر", "موقف التجديد", ""]} empty="لا توجد قرارات في هذه القائمة.">
            {list.map((d) => {
              const left = toIdx(d.end) - toIdx(m) + 1;
              return (
                <tr key={d.id}>
                  <td><input type="checkbox" name="ids" value={d.id} aria-label="تحديد" /></td>
                  <td>{d.no}</td>
                  <td><CaseLink code={d.caseCode} name={d.case.name} /></td>
                  <td><span className="num">{d.case.phone || "—"}</span><span className="cell-sub">{d.case.governorate}</span></td>
                  <td>{d.lines.map((l) => <span key={l.id} className="line-item">{l.service.name}{l.beneficiary ? ` (${l.beneficiary})` : ""} · {money(l.amount)} ج <small>· {fmtMonth(l.startMonth)} ← {fmtMonth(l.endMonth)}</small></span>)}{d.text && <span className="cell-sub clamp" title={d.text}>{d.text}</span>}</td>
                  <td className="nowrap">{fmtMonth(d.end)}{view !== "ended" && view !== "noreply" && <span className="cell-sub"><Badge tone={left <= 1 ? "bad" : "warn"}>متبقي {left} شهر</Badge></span>}</td>
                  <td>{d.renewalStatus !== "none" ? <><Badge tone="info">{RENEWAL_LABELS[d.renewalStatus]}</Badge><span className="cell-sub">{fmtTs(d.renewalAt)} · {names.name(d.renewalById)}</span></> : <span className="muted">لم يُرسل</span>}</td>
                  <td className="nowrap">{view !== "ended" && can(u, "decision") && <Link className="btn secondary small" href={`/decisions/new?renew=${d.id}`}>تسجيل قرار التجديد</Link>}</td>
                </tr>
              );
            })}
          </Table>
          {pages > 1 && (
            <div className="pager">
              <span className="muted">صفحة {page} من {pages} · {((page - 1) * PER + 1).toLocaleString("en-US")}–{Math.min(page * PER, all.length).toLocaleString("en-US")} من {all.length.toLocaleString("en-US")}</span>
              {page > 1 && <Link className="btn secondary small" href={`/renewal${qs({ m, view, end: endSel || undefined, page: String(page - 1) })}`}>السابق</Link>}
              {page < pages && <Link className="btn secondary small" href={`/renewal${qs({ m, view, end: endSel || undefined, page: String(page + 1) })}`}>التالي</Link>}
            </div>
          )}
        </div>
      </ActionForm>
      {view === "sent" && can(u, "renewal") && list.length > 0 && (
        <details className="box" style={{ marginTop: 14 }}><summary>تسجيل «لم يُجدد» لقرار</summary>
          <ActionForm action={markNotRenewed} className="inline">
            <select name="id" style={{ width: 280 }}>{list.map((d) => <option key={d.id} value={d.id}>{d.no} · {d.caseCode} · {d.case.name}</option>)}</select>
            <Submit className="btn secondary">حفظ</Submit>
          </ActionForm>
        </details>
      )}
    </>
  );
}
