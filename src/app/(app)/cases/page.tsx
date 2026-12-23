import { RecvFixUpload } from "@/components/RecvFixUpload";
import Link from "next/link";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/perms";
import { DEC_STATUS_LABELS, GOVS, NATS, RECV_METHODS, RESIDENCY } from "@/lib/constants";
import { fmtMonth, monthOptions } from "@/lib/months";
import { age, money } from "@/lib/format";
import { recvMissing } from "@/lib/recv";
import { RES_EXP_OPTIONS } from "@/lib/residency";
import { caseInclude, caseWhere, inOrder, lineStatus, NONE, orderedCaseCodes, paySummary, readCaseFilter } from "@/lib/cases-list";
import { one, qs, type SP } from "@/lib/page";
import { Badge, PageHead } from "@/components/ui";
import { AutoSubmitSelect, SelectAll } from "@/components/client";
import { MultiSelect } from "@/components/MultiSelect";
import { ActionForm, Submit } from "@/components/forms";
import { stopDecisions } from "@/actions/decisions";
import { Icon } from "@/components/icons";
import { CasesTabs } from "@/components/CasesTabs";
import { CopyCode } from "@/components/client";

const PER = 50;

/** الحالات والقرارات في بند واحد: البيانات الأساسية + بيانات الاستلام + كل خدمة في القرارات (النص، البداية، النهاية) + ملخص الصرف */
export default async function CasesPage({ searchParams }: { searchParams: SP }) {
  const u = await requirePageUser();
  const sp = await searchParams;
  const f = readCaseFilter((k) => one(sp[k]));
  const { q, gov, nat, data, status, svc, donation, start, end, res, recv, from, to, resexp } = f;
  const page = Math.max(1, Number(one(sp.page)) || 1);
  const sort = one(sp.sort) === "new" ? "new" : "";
  const { where, lineWhere, hasLineFilter, cm } = caseWhere(f);
  // الترتيب: بتاريخ القرار من الأقدم للأحدث (ونفس التاريخ ← اللي اتسجل الأول)
  const [codes, services] = await Promise.all([
    orderedCaseCodes(where, hasLineFilter ? lineWhere : undefined, sort === "new"),
    prisma.service.findMany({ orderBy: { sort: "asc" }, select: { id: true, name: true } }),
  ]);
  const total = codes.length;
  const pageCodes = codes.slice((page - 1) * PER, page * PER);
  const rows = inOrder(pageCodes, await prisma.case.findMany({ where: { code: { in: pageCodes } }, include: caseInclude(hasLineFilter ? lineWhere : undefined) }));
  const { byCase } = await paySummary(rows.map((c) => c.code));
  const pages = Math.ceil(total / PER);
  const filt = Object.fromEntries(Object.entries(f).filter(([, v]) => v)) as Record<string, string>;
  const months = monthOptions(cm, 36, 24);
  const anyFilter = Object.keys(filt).length > 0;

  return (
    <>
      <PageHead title="الحالات والقرارات" sub={`البيانات الأساسية وبيانات الاستلام وكل قرار بخدمته ونصه وبدايته ونهايته وملخص الصرف · ${sort === "new" ? "آخر قرار اتسجل فوق" : "مرتبة بتاريخ القرار من الأقدم للأحدث"}`}>
      </PageHead>
      <CasesTabs current="cases" />
      <form className="toolbar filters">
        <label className="field grow"><span>بحث</span><input type="search" name="q" defaultValue={q} placeholder="كود، اسم، هاتف، رقم قومي، اسم المستلم، رقم قرار" /></label>
        <label className="field"><span>بداية القرار</span><AutoSubmitSelect name="start" defaultValue={start}><option value="">الكل</option>{months.map((m) => <option key={m} value={m}>{fmtMonth(m)}</option>)}</AutoSubmitSelect></label>
        <label className="field"><span>نهاية القرار</span><AutoSubmitSelect name="end" defaultValue={end}><option value="">الكل</option>{months.map((m) => <option key={m} value={m}>{fmtMonth(m)}</option>)}</AutoSubmitSelect></label>
        <label className="field"><span>تاريخ القرار من</span><input type="date" name="from" defaultValue={from} /></label>
        <label className="field"><span>تاريخ القرار إلى</span><input type="date" name="to" defaultValue={to} /></label>
        <div className="field"><span>حالة القرار</span><MultiSelect name="status" defaultValue={status}><option value="">الكل</option>{Object.entries(DEC_STATUS_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</MultiSelect></div>
        <div className="field"><span>الخدمة</span><MultiSelect name="svc" defaultValue={svc}><option value="">الكل</option>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</MultiSelect></div>
        <div className="field"><span>موقف الإقامة</span><MultiSelect name="res" defaultValue={res}><option value="">الكل</option>{RESIDENCY.map((x) => <option key={x}>{x}</option>)}<option value={NONE}>غير مسجل</option></MultiSelect></div>
        <label className="field"><span>انتهاء الإقامة</span><AutoSubmitSelect name="resexp" defaultValue={resexp}><option value="">الكل</option>{RES_EXP_OPTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</AutoSubmitSelect></label>
        <div className="field"><span>طريقة الاستلام</span><MultiSelect name="recv" defaultValue={recv}><option value="">الكل</option>{RECV_METHODS.map((x) => <option key={x}>{x}</option>)}<option value={NONE}>غير مسجلة</option></MultiSelect></div>
        <label className="field"><span>بيانات الاستلام</span><AutoSubmitSelect name="data" defaultValue={data}><option value="">الكل</option><option value="missing">ناقصة</option><option value="ok">مكتملة</option></AutoSubmitSelect></label>
        <div className="field"><span>المحافظة</span><MultiSelect name="gov" defaultValue={gov}><option value="">الكل</option>{GOVS.map((g) => <option key={g}>{g}</option>)}</MultiSelect></div>
        <div className="field"><span>الجنسية</span><MultiSelect name="nat" defaultValue={nat}><option value="">الكل</option>{NATS.map((g) => <option key={g}>{g}</option>)}</MultiSelect></div>
        <label className="field"><span>الترتيب</span><AutoSubmitSelect name="sort" defaultValue={sort}><option value="">تاريخ القرار: الأقدم الأول</option><option value="new">آخر قرار اتسجل فوق</option></AutoSubmitSelect></label>
        <label className="field"><span>التمويل</span><AutoSubmitSelect name="donation" defaultValue={donation}><option value="">الكل</option><option value="1">تحتاج لتبرع</option></AutoSubmitSelect></label>
        <div className="auto inline">
          <button className="btn secondary">بحث</button>
          {anyFilter && <Link className="btn secondary" href={`/cases${qs({ sort: sort || undefined })}`}>مسح الفلاتر</Link>}
        </div>
      </form>
      <div className="toolbar" style={{ alignItems: "center" }}>
        <span className="muted"><b>{total.toLocaleString("en-US")}</b> حالة {anyFilter ? "بالفلاتر دي" : ""}</span>
        <span className="spacer" />
        {total > 0 && <a className="btn secondary" href={`/api/export/cases${qs({ ...filt, format: "xlsx" })}`} title="كل بيانات الحالة (حتى اللي مش ظاهرة هنا) + كل قرار وخدمة + ملخص الصرف"><Icon.download /> تصدير Excel (كل البيانات)</a>}
      </div>
      {can(u, "case") && (
        <details className="card" id="bulk-recv" style={{ marginBottom: 12 }}>
          <summary className="strong" style={{ cursor: "pointer" }}>تعديل جماعي من Excel — موقف الإقامة / بيانات الاستلام لمجموعة حالات مرة واحدة</summary>
          <div style={{ marginTop: 10 }}><RecvFixUpload exportHref={`/api/export/cases${qs({ ...filt, format: "xlsx" })}`} /></div>
        </details>
      )}
      <ActionForm action={stopDecisions} resetOnOk>
      <div className="card">
        {rows.length > 0 && can(u, "decision.stop") && (
          <div className="toolbar bulk-bar">
            <label className="check"><SelectAll name="ids" label="تحديد كل القرارات المستمرة في الصفحة" /> تحديد الكل</label>
            <label className="field"><span>الحالة الجديدة</span><select name="status" defaultValue="stopped"><option value="stopped">متوقفة</option><option value="ended">تمت</option><option value="withdrawn">استبعاد</option><option value="closed">غلق</option></select></label>
            <label className="field grow"><span>السبب *</span><input name="reason" placeholder="سبب تغيير حالة القرارات المحددة" /></label>
            <div className="auto"><Submit className="btn danger">إيقاف المحدد</Submit></div>
          </div>
        )}
        {rows.length === 0 ? <div className="empty">{total || anyFilter ? "لا نتائج بهذه الفلاتر." : "لا توجد حالات بعد. ابدأ بـ«تسجيل كود وقرار»."}</div> : (
          <div className="table-wrap wide">
            <table className="grouped">
              <thead><tr><th aria-label="تحديد"></th><th>الحالة</th><th>البيانات الأساسية</th><th>بيانات الاستلام (للخدمة)</th><th>الخدمة</th><th>نص القرار</th><th>القيمة</th><th>البداية</th><th>النهاية</th><th>حالة القرار</th><th>الصرف</th></tr></thead>
              {rows.map((c) => {
                const lines = c.decisions.flatMap((d) => d.lines.map((l) => ({ d, l })));
                const span = Math.max(1, lines.length);
                // بيانات الاستلام بتاعة كل خدمة لوحدها
                const recvCell = (l: (typeof lines)[number]["l"] | null) => {
                  if (!l) return <td className="info-cell muted">—</td>;
                  const miss = recvMissing({ phone: c.phone, ...l }, l.service.kind);
                  return (
                    <td className="info-cell">
                      {miss.length ? <Badge tone="warn">ناقصة</Badge> : <Badge tone="ok">مكتملة</Badge>}
                      <div>{l.recvName || <span className="miss">المستلم ناقص</span>}</div>
                      <div>{l.recvIdNo ? <span className="num">{l.recvIdNo}</span> : <span className="miss">الرقم القومي ناقص</span>}</div>
                      <div>{l.recvMethod || <span className="miss">طريقة الاستلام ناقصة</span>}{l.recvPhone && <span className="num muted"> · {l.recvPhone}</span>}</div>
                      <div>{l.residencyStatus || <span className="miss">الإقامة ناقصة</span>}{l.residencyExpiry && <span className="muted"> · حتى {l.residencyExpiry}</span>}</div>
                    </td>
                  );
                };
                const s = byCase.get(c.code);
                const ageV = c.birthDate ? age(c.birthDate) : c.age;
                const caseCells = (
                  <>
                    <td rowSpan={span} className="nowrap"><span className="code-line"><Link className="strong" href={`/cases/${encodeURIComponent(c.code)}`}><span className="num">{c.code}</span></Link><CopyCode code={c.code} /></span><Link href={`/cases/${encodeURIComponent(c.code)}`} className="cell-sub" style={{ color: "var(--text)" }}>{c.name}</Link>{c.dataConfirmed && <span className="cell-sub"><Badge tone="ok">مؤكدة</Badge></span>}</td>
                    <td rowSpan={span} className="info-cell">
                      <div>{[c.nationality, c.religion, c.gender, ageV != null && `${ageV} سنة`].filter(Boolean).join(" · ") || "—"}</div>
                      {(c.governorate || c.area) && <div>{[c.governorate, c.area].filter(Boolean).join(" · ")}</div>}
                      {c.address && <div className="muted clamp" title={c.address}>{c.address}</div>}
                      <div className="num">{[c.phone, c.phone2].filter(Boolean).join(" / ") || "بدون هاتف"}</div>
                      {(c.unhcr || c.familySize) && <div className="muted">{[c.unhcr && `مفوضية ${c.unhcr}`, c.familySize && `${c.familySize} أفراد`].filter(Boolean).join(" · ")}</div>}
                    </td>
                  </>
                );
                const tailCells = (
                  <td rowSpan={span} className="nowrap">{s?.n ? <>{s.n} مرة<span className="cell-sub">آخر صرف {fmtMonth(s.last)}</span>{s.tr > 0 && <span className="cell-sub">محوّل {money(s.tr)} ج</span>}</> : <span className="muted">لم يُصرف بعد</span>}</td>
                );
                return (
                  <tbody key={c.code}>
                    {lines.length === 0 ? (
                      <tr><td />{caseCells}{recvCell(null)}<td colSpan={6} className="muted">لا توجد قرارات{hasLineFilter ? " بهذه الفلاتر" : ""}</td>{tailCells}</tr>
                    ) : lines.map(({ d, l }, i) => {
                      const st = l.status !== "active" ? l.status : lineStatus(d.status, l.endMonth, cm);
                      return (
                        <tr key={l.id}>
                          <td>{lines.findIndex((x) => x.d.id === d.id) === i && d.status === "active" && can(u, "decision.stop") && <input type="checkbox" name="ids" value={d.id} aria-label={`تحديد قرار ${d.no}`} title={`قرار ${d.no}`} />}</td>
                          {i === 0 && caseCells}
                          {recvCell(l)}
                          <td className="nowrap">{l.service.name}{l.beneficiary && <span className="cell-sub">المستفيد: {l.beneficiary}</span>}{l.category && <span className="cell-sub">{l.category}</span>}{l.service.kind === "in_kind" && l.note && <span className="cell-sub">الصنف: {l.note}</span>}</td>
                          <td className="clip" title={d.text || undefined}><div className="clamp">{d.text || "—"}</div><span className="cell-sub"><Link href={`/decisions/${d.id}`}>قرار {d.no}</Link></span></td>
                          <td className="nowrap">{money(l.amount)} ج</td>
                          <td className="nowrap date-cell">{fmtMonth(l.startMonth)}</td>
                          <td className="nowrap date-cell">{fmtMonth(l.endMonth)}{l.extendedBy > 0 && <span className="cell-sub">مُدد {l.extendedBy}</span>}</td>
                          <td className="nowrap"><Badge tone={st === "active" ? "ok" : st === "ended" ? "" : "bad"}>{DEC_STATUS_LABELS[st]}</Badge>{d.needsDonation && <span className="cell-sub"><Badge tone="warn">تحتاج لتبرع</Badge></span>}</td>
                          {i === 0 && tailCells}
                        </tr>
                      );
                    })}
                  </tbody>
                );
              })}
            </table>
          </div>
        )}
      </div>
      </ActionForm>
      {pages > 1 && (
        <div className="pager">
          <span className="muted">صفحة {page} من {pages}</span>
          {page > 1 && <Link className="btn secondary small" href={`/cases${qs({ ...filt, sort: sort || undefined, page: String(page - 1) })}`}>السابق</Link>}
          {page < pages && <Link className="btn secondary small" href={`/cases${qs({ ...filt, sort: sort || undefined, page: String(page + 1) })}`}>التالي</Link>}
        </div>
      )}
    </>
  );
}
