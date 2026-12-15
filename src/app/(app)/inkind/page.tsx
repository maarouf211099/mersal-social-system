import Link from "next/link";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getSettings } from "@/lib/settings";
import { daysLeft, decisionState, itemInclude, itemWhere, syncInKind, totals } from "@/lib/inkind";
import { isAvailable } from "@/lib/inkind-const";
import { money } from "@/lib/format";
import { flat, qs, type SP } from "@/lib/page";
import { AutoSubmitSelect } from "@/components/client";
import { Badge, Kpi, PageHead, Seg, Table } from "@/components/ui";
import { D, DaysLeft, DecisionCell, InKindTabs, ItemCase, ItemName, SourceBadge, StageBadgeIK, StatusBadge } from "@/components/InKind";
import { Icon } from "@/components/icons";
import { CopyCode } from "@/components/client";

const PER = 100;

/** ماستر العيني: كل البنود (من القرارات + الطلبات بدون قرار) بموقفها — أو مجمّعة بالحالة */
export default async function InKindMaster({ searchParams }: { searchParams: SP }) {
  await requirePageUser();
  await syncInKind().catch((e) => console.error("[inkind]", e));
  const sp = flat(await searchParams);
  const st = await getSettings();
  const view = sp.view === "cases" ? "cases" : "items";
  const f = { q: sp.q, cat: sp.cat, src: sp.src, st: sp.st || (view === "items" ? "open" : ""), dec: sp.dec };
  const where = itemWhere(f, st.inkindDays);
  const page = Math.max(1, Number(sp.page) || 1);
  const all = await prisma.inKindItem.findMany({ where, select: { id: true, caseCode: true, caseName: true, decisionId: true, noDecision: true, qty: true, status: true, source: true, donStage: true, purStage: true, cost: true, updatedAt: true } });
  const T = totals(all);
  const decCases = new Set(all.filter((i) => !i.noDecision).map((i) => i.caseCode)).size;
  const manual = all.filter((i) => i.noDecision && i.status !== "cancelled").length;
  const keep = { q: sp.q, cat: sp.cat, src: sp.src, st: sp.st, dec: sp.dec };
  return (
    <>
      <PageHead title="ماستر العيني" sub="كل الحالات اللي ليها قرارات عينية (مرة واحدة) + الطلبات العينية من غير قرار. القرار بيتقسم لبنود، وكل بند بيمشي لوحده (تبرع أو شراء)، والقرار بيفضل مفتوح لحد ما كل بنوده تتسلم — ومدة القرار هي المدة المتاحة لتوفير الأصناف.">
        <a className="btn secondary" href={`/api/inkind/export${qs({ view: "master", ...keep })}`}><Icon.download /> تصدير Excel</a>
      </PageHead>
      <InKindTabs current="master" />
      <div className="kpis">
        <Kpi v={T.qty} l="المطلوب (كمية)" s={`${T.items} بند`} />
        <Kpi v={T.available} l="المتوفر" tone="info" />
        <Kpi v={T.received} l="المسلّم" tone="ok" s={`تبرع ${T.byDonation} · شراء ${T.byPurchase}`} />
        <Kpi v={T.remaining} l="المتبقي" tone="warn" s={`تبرعات ${T.inDonation} · شراء ${T.inPurchase}`} />
        <Kpi v={decCases} l="حالات بقرارات عينية" />
        <Kpi v={manual} l="طلبات بدون قرار" />
        <Kpi v={money(T.cost)} l="التكلفة المسجلة (جنيه)" />
      </div>
      <form className="toolbar">
        <input type="hidden" name="view" value={view} />
        <label className="field"><span>الموقف</span>
          <AutoSubmitSelect name="st" defaultValue={f.st}><option value="">الكل</option><option value="open">جاري التنفيذ</option><option value="received">تم الاستلام</option><option value="cancelled">ملغي</option></AutoSubmitSelect>
        </label>
        <label className="field"><span>نوع الخدمة</span>
          <AutoSubmitSelect name="cat" defaultValue={sp.cat ?? ""}><option value="">الكل</option>{st.inkindCats.map((c) => <option key={c}>{c}</option>)}</AutoSubmitSelect>
        </label>
        <label className="field"><span>الدورة</span>
          <AutoSubmitSelect name="src" defaultValue={sp.src ?? ""}><option value="">الكل</option><option value="donation">تخصيص التبرعات</option><option value="purchase">الشراء</option></AutoSubmitSelect>
        </label>
        <label className="field"><span>المصدر</span>
          <AutoSubmitSelect name="dec" defaultValue={sp.dec ?? ""}><option value="">الكل</option><option value="1">من قرار</option><option value="0">طلب بدون قرار</option></AutoSubmitSelect>
        </label>
        <label className="field grow"><span>بحث</span><input type="search" name="q" defaultValue={sp.q ?? ""} placeholder="كود، اسم، صنف، متبرع، رقم البند" /></label>
        <button className="btn secondary auto">بحث</button>
      </form>
      <div style={{ marginBottom: 10 }}>
        <Seg current={view} items={[{ key: "items", label: "بالبنود", href: `/inkind${qs({ ...keep, view: "items" })}` }, { key: "cases", label: "بالحالات", href: `/inkind${qs({ ...keep, view: "cases" })}` }]} />
      </div>
      {view === "items" ? await ItemsView({ where, page, keep, days: st.inkindDays, total: all.length }) : CasesView({ all, page, keep })}
    </>
  );
}

async function ItemsView({ where, page, keep, days, total }: { where: object; page: number; keep: Record<string, string | undefined>; days: number; total: number }) {
  const rows = await prisma.inKindItem.findMany({ where, include: { ...itemInclude, decision: { select: { no: true, text: true, issueDate: true, status: true, inKind: { select: { status: true } } } } }, orderBy: [{ caseCode: "asc" }, { no: "asc" }], skip: (page - 1) * PER, take: PER });
  const known = new Set((await prisma.case.findMany({ where: { code: { in: [...new Set(rows.map((r) => r.caseCode))] } }, select: { code: true } })).map((c) => c.code));
  const pages = Math.ceil(total / PER);
  return (
    <div className="card">
      <Table wide heads={["الحالة", "الصنف والتفاصيل", "نص القرار", "موقف القرار", "مصدر التوفير", "المرحلة الحالية", "حالة التنفيذ", "الاستلام", "التكلفة"]} empty="مفيش بنود بالفلاتر دي.">
        {rows.map((it) => (
          <tr key={it.id}>
            <td className="nowrap"><ItemCase it={it} known={known.has(it.caseCode)} /></td>
            <td><ItemName it={it} /></td>
            <td className="clip"><DecisionCell d={it.decision} line={it.line} /></td>
            <td className="nowrap">{it.decision ? decisionState(it.decision.inKind) : <span className="muted">—</span>}</td>
            <td className="nowrap"><SourceBadge it={it} /></td>
            <td className="nowrap"><StageBadgeIK it={it} /><DaysLeft n={daysLeft(it, days)} /></td>
            <td className="nowrap"><StatusBadge s={it.status} />{isAvailable(it) && it.status === "open" && <span className="cell-sub"><Badge tone="info" plain>متوفر</Badge></span>}</td>
            <td className="nowrap"><D d={it.receivedAt} /></td>
            <td className="nowrap">{Number(it.cost) ? money(it.cost) : <span className="muted">—</span>}</td>
          </tr>
        ))}
      </Table>
      {pages > 1 && (
        <div className="pager">
          <span className="muted">صفحة {page} من {pages} · {total} بند</span>
          {page > 1 && <Link className="btn secondary small" href={`/inkind${qs({ ...keep, page: String(page - 1) })}`}>السابق</Link>}
          {page < pages && <Link className="btn secondary small" href={`/inkind${qs({ ...keep, page: String(page + 1) })}`}>التالي</Link>}
        </div>
      )}
    </div>
  );
}

type Lite = { caseCode: string; caseName: string; decisionId: string | null; noDecision: boolean; qty: number; status: "open" | "received" | "cancelled"; source: "donation" | "purchase"; donStage: string; purStage: string; cost: unknown; updatedAt: Date };
function CasesView({ all, page, keep }: { all: Lite[]; page: number; keep: Record<string, string | undefined> }) {
  const by = new Map<string, Lite[]>();
  for (const i of all) by.set(i.caseCode, [...(by.get(i.caseCode) ?? []), i]);
  const cases = [...by.entries()].map(([code, list]) => ({ code, name: list[0].caseName, list, t: totals(list), decs: new Set(list.map((i) => i.decisionId).filter(Boolean)).size, manual: list.filter((i) => i.noDecision).length, last: list.reduce((a, i) => (i.updatedAt > a ? i.updatedAt : a), list[0].updatedAt) }))
    .sort((a, b) => b.t.remaining - a.t.remaining || a.code.localeCompare(b.code, "en", { numeric: true }));
  const pages = Math.ceil(cases.length / PER);
  const rows = cases.slice((page - 1) * PER, page * PER);
  return (
    <div className="card">
      <Table wide heads={["الحالة", "قرارات", "طلبات بدون قرار", "المطلوب", "المتوفر", "المسلّم", "المتبقي", "في التبرعات", "في الشراء", "التكلفة", "الموقف"]} empty="مفيش حالات بالفلاتر دي.">
        {rows.map((c) => (
          <tr key={c.code}>
            <td className="nowrap"><span className="code-line"><Link href={`/inkind/case/${encodeURIComponent(c.code)}`} className="strong"><span className="num">{c.code}</span></Link><CopyCode code={c.code} /></span><Link href={`/inkind/case/${encodeURIComponent(c.code)}`} className="cell-sub">{c.name}</Link></td>
            <td>{c.decs || "—"}</td>
            <td>{c.manual || "—"}</td>
            <td className="num">{c.t.qty}</td>
            <td className="num">{c.t.available}</td>
            <td className="num" style={{ color: "var(--ok)" }}>{c.t.received}</td>
            <td className="num" style={{ color: c.t.remaining ? "var(--warn)" : undefined }}><b>{c.t.remaining}</b></td>
            <td className="num">{c.t.inDonation}</td>
            <td className="num">{c.t.inPurchase}</td>
            <td className="nowrap">{c.t.cost ? money(c.t.cost) : "—"}</td>
            <td className="nowrap">{decisionState(c.list)}</td>
          </tr>
        ))}
      </Table>
      {pages > 1 && (
        <div className="pager">
          <span className="muted">صفحة {page} من {pages} · {cases.length} حالة</span>
          {page > 1 && <Link className="btn secondary small" href={`/inkind${qs({ ...keep, view: "cases", page: String(page - 1) })}`}>السابق</Link>}
          {page < pages && <Link className="btn secondary small" href={`/inkind${qs({ ...keep, view: "cases", page: String(page + 1) })}`}>التالي</Link>}
        </div>
      )}
    </div>
  );
}
