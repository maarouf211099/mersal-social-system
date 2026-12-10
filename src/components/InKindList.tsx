import Link from "next/link";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/perms";
import type { AppUser } from "@/lib/auth";
import { getSettings } from "@/lib/settings";
import { daysLeft, itemInclude, itemWhere, type ItemFilter } from "@/lib/inkind";
import { DON_LABELS, DON_SHORT, PUR_LABELS, PUR_SHORT, stageLabel } from "@/lib/inkind-const";
import { money } from "@/lib/format";
import { todayISO } from "@/lib/months";
import { qs } from "@/lib/page";
import { bulkInKind, addInKind } from "@/actions/inkind";
import { ActionForm, Submit } from "./forms";
import { AutoSubmitSelect, GroupSelect, SelectAll } from "./client";
import { InKindBulk } from "./InKindBulk";
import { Badge, Table } from "./ui";
import { D, DaysLeft, DecisionCell, InKindTabs, ItemCase } from "./InKind";
import { fmtDate } from "@/lib/format";
import { Icon } from "./icons";

const PER = 100;

/** قائمة دورة (تخصيص التبرعات أو الشراء): تابات بالمرحلة + فلاتر + الإجراء على المحدد */
export async function InKindList({ source, u, sp }: { source: "donation" | "purchase"; u: AppUser; sp: Record<string, string> }) {
  const st = await getSettings();
  const stages = source === "donation" ? (["pending", "allocated", "dispatched", "received"] as const) : (["pending", "ordered", "dispatched", "received"] as const);
  const short: Record<string, string> = source === "donation" ? DON_SHORT : PUR_SHORT;
  const long: Record<string, string> = source === "donation" ? DON_LABELS : PUR_LABELS;
  const stage = (stages as readonly string[]).includes(sp.stage) ? sp.stage : "pending";
  const f: ItemFilter = { q: sp.q, cat: sp.cat, dec: sp.dec, late: sp.late };
  const page = Math.max(1, Number(sp.page) || 1);
  const base: Prisma.InKindItemWhereInput = { AND: [itemWhere(f, st.inkindDays), { source }] };
  const stageWhere = (s: string): Prisma.InKindItemWhereInput => s === "received"
    ? { status: "received" }
    : { status: "open", [source === "donation" ? "donStage" : "purStage"]: s };
  const where: Prisma.InKindItemWhereInput = { AND: [base, stageWhere(stage)] };
  const [counts, total, rows, sum] = await Promise.all([
    Promise.all(stages.map((s) => prisma.inKindItem.count({ where: { AND: [base, stageWhere(s)] } }))),
    prisma.inKindItem.count({ where }),
    prisma.inKindItem.findMany({ where, include: itemInclude, orderBy: stage === "received" ? [{ receivedAt: "desc" }, { no: "desc" }] : [{ startedAt: "asc" }, { decisionId: "asc" }, { no: "asc" }], skip: (page - 1) * PER, take: PER }),
    prisma.inKindItem.aggregate({ where, _sum: { qty: true, cost: true } }),
  ]);
  const groups = new Map<string, typeof rows>();
  for (const r of rows) { const k = r.decisionId ?? `c:${r.caseCode}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
  const decIds = [...new Set(rows.map((r) => r.decisionId).filter((x): x is string => !!x))];
  const rest = decIds.length ? await prisma.inKindItem.findMany({
    where: { decisionId: { in: decIds }, id: { notIn: rows.map((r) => r.id) }, status: { not: "cancelled" } },
    select: { id: true, no: true, item: true, qty: true, source: true, donStage: true, purStage: true, status: true, decisionId: true }, orderBy: { no: "asc" },
  }) : [];
  const known = new Set((await prisma.case.findMany({ where: { code: { in: [...new Set(rows.map((r) => r.caseCode))] } }, select: { code: true } })).map((c) => c.code));
  const pages = Math.ceil(total / PER);
  const keep = { q: sp.q, cat: sp.cat, dec: sp.dec, late: sp.late };
  const path = source === "donation" ? "/inkind/donation" : "/inkind/purchase";
  const i = (stages as readonly string[]).indexOf(stage);
  const next = stage !== "received" ? stages[i + 1] : null;
  const editable = can(u, "inkind") && stage !== "received";
  const today = todayISO();
  return (
    <>
      <InKindTabs current={source} />
      {source === "donation" && can(u, "inkind") && (
        <details className="box" id="new" style={{ marginBottom: 14 }} open={sp.new === "1"}>
          <summary>+ طلب عيني بدون قرار (تبرعات بس)</summary>
          <NewRequestForm cats={st.inkindCats} />
        </details>
      )}
      <div className="tabs" role="tablist">
        {stages.map((s, k) => <Link key={s} role="tab" href={`${path}${qs({ ...keep, stage: s })}`} aria-current={stage === s ? "page" : undefined}>{short[s]}<span className="tab-count">{counts[k]}</span></Link>)}
      </div>
      <form className="toolbar">
        <input type="hidden" name="stage" value={stage} />
        <label className="field"><span>نوع الخدمة</span>
          <AutoSubmitSelect name="cat" defaultValue={sp.cat ?? ""}><option value="">الكل</option>{st.inkindCats.map((c) => <option key={c}>{c}</option>)}</AutoSubmitSelect>
        </label>
        {source === "donation" && (
          <label className="field"><span>المصدر</span>
            <AutoSubmitSelect name="dec" defaultValue={sp.dec ?? ""}><option value="">الكل</option><option value="1">من قرار</option><option value="0">طلب بدون قرار</option></AutoSubmitSelect>
          </label>
        )}
        {source === "donation" && stage === "pending" && (
          <label className="field"><span>المدة</span>
            <AutoSubmitSelect name="late" defaultValue={sp.late ?? ""}><option value="">الكل</option><option value="1">قرب يتحول للشراء</option></AutoSubmitSelect>
          </label>
        )}
        <label className="field grow"><span>بحث</span><input type="search" name="q" defaultValue={sp.q ?? ""} placeholder="كود، اسم، صنف، متبرع، رقم طلب شراء، رقم البند" /></label>
        <button className="btn secondary auto">بحث</button>
        <span className="spacer" />
        <a className="btn secondary auto" href={`/api/inkind/export${qs({ view: source, ...keep, stage })}`}><Icon.download /> تصدير Excel</a>
      </form>
      <ActionForm action={bulkInKind}>
        <div className="card">
          <div className="toolbar" style={{ marginBottom: 6 }}>
            <span className="muted"><b>{long[stage]}</b> · {total} صنف في {groups.size}{pages > 1 ? "+" : ""} {source === "donation" ? "قرار/طلب" : "قرار"} · الكمية {sum._sum.qty ?? 0}{Number(sum._sum.cost ?? 0) > 0 && <> · التكلفة {money(sum._sum.cost)} جنيه</>}</span>
          </div>
          {editable && rows.length > 0 && (
            <InKindBulk nextLabel={next ? `${long[next]} للمحدد` : null} stage={next ?? ""} source={source} today={today}
              canPurchase={source === "donation" && (stage === "pending" || stage === "allocated")} canRest={source === "donation" && stage === "pending"}
              canDonation={source === "purchase"} needReview={source === "purchase" && stage !== "pending"} canReview={can(u, "inkind.review")} />
          )}
          <Table wide heads={[...(editable ? [<SelectAll key="a" name="ids" />] : []), "الحالة", "القرار", "الأصناف (علّم اللي هتنفذه)", "باقي أصناف القرار"]}
            empty="مفيش بنود في المرحلة دي.">
            {[...groups.entries()].map(([k, items]) => {
              const first = items[0];
              const others = first.decisionId ? rest.filter((r) => r.decisionId === first.decisionId) : [];
              return (
                <tr key={k}>
                  {editable && <td>{items.length > 1 && <GroupSelect name="ids" />}</td>}
                  <td className="nowrap"><ItemCase it={first} known={known.has(first.caseCode)} /></td>
                  <td className="clip"><DecisionCell d={first.decision} line={first.line} /></td>
                  <td>
                    <div className="ik-todo">
                      {items.map((it) => {
                        const dates = source === "donation"
                          ? [["التخصيص", it.allocAt], ["مع الحركة", it.donDispAt], ["الاستلام", it.receivedAt]]
                          : [["طلب الشراء", it.orderAt], ["مع الحركة", it.purDispAt], ["الاستلام", it.receivedAt]];
                        const Tag = editable ? "label" : "div";
                        return (
                          <Tag key={it.id} className="ik-todo-item">
                            {editable && <input type="checkbox" name="ids" value={it.id} aria-label={`تحديد ${it.item}`} />}
                            <div style={{ flex: 1 }}>
                              <Link href={`/inkind/item/${it.id}`} className="strong">{it.item}{it.qty > 1 && <span className="num"> × {it.qty}</span>}</Link>
                              <div className="ik-meta">
                                <Badge plain>{it.category}</Badge><span className="num">#{it.no}</span>
                                {it.autoPurchase && source === "purchase" && <Badge tone="warn" plain>تحويل تلقائي</Badge>}
                                {source === "donation" && it.donor && <span>المتبرع: {it.donor}</span>}
                                {source === "purchase" && it.purchaseRef && <span>طلب الشراء: <span className="num">{it.purchaseRef}</span></span>}
                                {dates.filter(([, d]) => d).map(([l, d]) => <span key={l as string}>{l as string}: <span className="num">{fmtDate(d as Date)}</span></span>)}
                                {Number(it.cost) > 0 && <span>التكلفة: <span className="num">{money(it.cost)}</span></span>}
                              </div>
                              {it.details && <div className="ik-meta">{it.details}</div>}
                              <DaysLeft n={daysLeft(it, st.inkindDays)} />
                            </div>
                          </Tag>
                        );
                      })}
                    </div>
                  </td>
                  <td className="ik-rest">
                    {others.length ? others.map((o) => (
                      <div key={o.id}><Link href={`/inkind/item/${o.id}`}>{o.item}{o.qty > 1 ? ` × ${o.qty}` : ""}</Link> — {o.status === "received" ? "✓ اتسلم" : stageLabel(o, true)}</div>
                    )) : <span className="muted">—</span>}
                  </td>
                </tr>
              );
            })}
          </Table>
          {pages > 1 && (
            <div className="pager">
              <span className="muted">صفحة {page} من {pages}</span>
              {page > 1 && <Link className="btn secondary small" href={`${path}${qs({ ...keep, stage, page: String(page - 1) })}`}>السابق</Link>}
              {page < pages && <Link className="btn secondary small" href={`${path}${qs({ ...keep, stage, page: String(page + 1) })}`}>التالي</Link>}
            </div>
          )}
        </div>
      </ActionForm>
    </>
  );
}

/** طلب عيني بدون قرار (أو كود مش مسجل) */
export function NewRequestForm({ cats, code = "", name = "" }: { cats: string[]; code?: string; name?: string }) {
  return (
    <ActionForm action={addInKind} resetOnOk>
      <div className="fgrid" style={{ marginTop: 10 }}>
        <label className="field"><span>كود الحالة *</span><input name="caseCode" required defaultValue={code} dir="ltr" /></label>
        <label className="field"><span>اسم الحالة (لو الكود مش مسجل)</span><input name="caseName" defaultValue={name} /></label>
        <label className="field"><span>نوع الخدمة *</span><select name="category" required defaultValue=""><option value="">اختار</option>{cats.map((c) => <option key={c}>{c}</option>)}</select></label>
        <label className="field"><span>الخدمة المطلوبة (الصنف) *</span><input name="item" required placeholder="مثال: ثلاجة 16 قدم" /></label>
        <label className="field"><span>الكمية</span><input type="number" name="qty" min={1} max={1000} defaultValue={1} /></label>
        <label className="field"><span>التكلفة التقديرية</span><input type="number" name="cost" min={0} step="0.01" /></label>
      </div>
      <label className="field"><span>التفاصيل</span><textarea name="details" rows={2} placeholder="المقاس، اللون، الحالة، أي تفاصيل" /></label>
      <div className="inline"><Submit>تسجيل الطلب</Submit><span className="muted">الطلب اللي من غير قرار بيتوفر بالتبرعات بس — مابيتحولش للشراء.</span></div>
    </ActionForm>
  );
}
