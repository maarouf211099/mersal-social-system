import Link from "next/link";
import { requirePageUser } from "@/lib/auth";
import { userNames } from "@/lib/users";
import { syncConfirmTasks } from "@/lib/confirm-tasks";
import { ALL_MONTHS, dataFilter, dataList } from "@/lib/data-list";
import { fmtMonth } from "@/lib/months";
import { fmtDate, fmtTs, money } from "@/lib/format";
import { monthOf, monthOpts, one, qs, type SP } from "@/lib/page";
import { CaseLink, PageHead, Table } from "@/components/ui";
import { AutoSubmitSelect, MonthSelect } from "@/components/client";
import { MultiSelect } from "@/components/MultiSelect";
import { Icon } from "@/components/icons";

const TRIES: [string, string][] = [["0", "ولا محاولة"], ["1", "محاولة واحدة"], ["2", "محاولتين"], ["3", "3 محاولات أو أكتر"], ["any", "أي محاولة (1 أو أكتر)"]];
const VIEWS = [{ key: "missing", label: "محتاجة استكمال" }, { key: "noans", label: "3 محاولات بدون رد" }, { key: "all", label: "الكل" }];

/** فريق البيانات: يكلّم الحالات ويكمّل بيانات الاستلام كل شهر — لحد ما تكمل مش بتتبعت ولا بتنزل المتابعة */
export default async function DataPage({ searchParams }: { searchParams: SP }) {
  await requirePageUser();
  const sp = await searchParams;
  const isAll = one(sp.m) === ALL_MONTHS;
  const m = isAll ? ALL_MONTHS : monthOf(sp), view = one(sp.view) || "missing", q = one(sp.q).trim(), who = one(sp.who), svc = one(sp.svc), tries = one(sp.tries);
  await syncConfirmTasks().catch((e) => console.error("[confirm-tasks]", e));
  const [all, names] = await Promise.all([dataList(m), userNames()]);
  const svcs = [...new Set(all.flatMap((r) => r.ents.map((e) => e.serviceName)))].sort((a, b) => a.localeCompare(b, "ar"));
  const base = dataFilter(all, { who, svc, tries, q });
  const count = (k: string) => dataFilter(base, { view: k }).length;
  const rows = dataFilter(base, { view });
  const keep = { m, who, svc, tries, q };
  return (
    <>
      <PageHead title="استكمال البيانات" sub="الحالات اللي عندها صرف الشهر ده (أو مؤجل) وناقصها بيانات أساسية حسب نوع الخدمة — الكروت: الهاتف بس · العيني والفوط والخدمات: الهاتف واسم المستلم · المالي: الهاتف واسم المستلم والرقم القومي وموقف الإقامة وانتهاؤها. مش بتتبعت ولا بتنزل المتابعة لحد ما تكمل.">
        <MonthSelect value={m} options={[{ v: ALL_MONTHS, l: "كل الشهور" }, ...monthOpts(isAll ? monthOf({}) : m)]} />
      </PageHead>
      <div className="tabs" role="tablist">
        {VIEWS.map((v) => <Link key={v.key} role="tab" href={`/data${qs({ ...keep, view: v.key })}`} aria-current={view === v.key ? "page" : undefined}>{v.label}<span className="tab-count">{count(v.key)}</span></Link>)}
      </div>
      <form className="toolbar">
        <input type="hidden" name="m" value={m} /><input type="hidden" name="view" value={view} />
        <div className="field"><span>المسؤول</span>
          <MultiSelect name="who" defaultValue={who}><option value="">الكل</option>{names.active.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}<option value="_none">غير مسندة</option></MultiSelect>
        </div>
        <div className="field"><span>الخدمة</span>
          <MultiSelect name="svc" defaultValue={svc}><option value="">كل الخدمات</option>{svcs.map((x) => <option key={x} value={x}>{x}</option>)}</MultiSelect>
        </div>
        <label className="field"><span>محاولات الاتصال</span>
          <AutoSubmitSelect name="tries" defaultValue={tries}><option value="">الكل</option>{TRIES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</AutoSubmitSelect>
        </label>
        <label className="field grow"><span>بحث</span><input type="search" name="q" defaultValue={q} placeholder="كود، اسم، هاتف" /></label>
        <button className="btn secondary auto">بحث</button>
        <span className="spacer" />
        <a className="btn secondary auto" href={`/api/export/data${qs({ ...keep, view, format: "xlsx" })}`}><Icon.download /> تصدير Excel</a>
      </form>
      <div className="card">
        <Table wide heads={["الحالة", "رقم الهاتف", "الناقص", "القرار والخدمة", "محاولات الاتصال", "المسؤول", ""]} empty="مفيش حالات في القائمة دي.">
          {rows.map((r) => (
            <tr key={r.code}>
              <td className="nowrap"><CaseLink code={r.code} name={r.name} /></td>
              <td>{r.phone ? <span className="num">{r.phone}</span> : <span className="miss">ناقص</span>}</td>
              <td>{r.missing.map((x) => <span key={x} className="miss" style={{ margin: "0 0 3px 4px" }}>{x}</span>)}</td>
              <td>{r.ents.map((e) => (
                <span key={e.id} className="dec-cell">
                  <b>{e.serviceName}</b>{e.line.beneficiary ? ` · ${e.line.beneficiary}` : ""} · <span className="num">{money(Number(e.line.amount))}</span> ج{isAll ? <small className="muted"> · {fmtMonth(e.month)}</small> : e.month !== m && <small className="muted"> · مؤجل من {fmtMonth(e.month)}</small>}
                  <small className="muted" style={{ display: "block" }}>قرار <Link href={`/decisions/${e.line.decision.id}`} className="num">{e.line.decision.no}</Link> · {fmtDate(e.line.decision.issueDate)} · {fmtMonth(e.line.startMonth)} ← {fmtMonth(e.line.endMonth)}</small>
                </span>
              ))}</td>
              <td className="nowrap"><b style={{ color: r.tries >= 3 ? "var(--bad)" : undefined }}>{r.tries}/3</b> بدون رد{r.lastTry && <span className="cell-sub">آخر محاولة {fmtTs(r.lastTry)}</span>}</td>
              <td>{r.assignee ? names.name(r.assignee) : <span className="muted">غير مسندة</span>}</td>
              <td className="nowrap"><Link className="btn primary small" href={`/cycle/${r.ents[0].id}`}><Icon.phone /> المكالمة واستكمال البيانات</Link></td>
            </tr>
          ))}
        </Table>
      </div>
    </>
  );
}
