import Link from "next/link";
import { requirePageUser } from "@/lib/auth";
import { inkindReport, syncInKind, type ReportRow } from "@/lib/inkind";
import { DON_SHORT, PUR_SHORT } from "@/lib/inkind-const";
import { money } from "@/lib/format";
import { fmtMonth } from "@/lib/months";
import { flat, qs, type SP } from "@/lib/page";
import { AutoSubmitSelect } from "@/components/client";
import { Kpi, PageHead, Table } from "@/components/ui";
import { InKindTabs } from "@/components/InKind";
import { Icon } from "@/components/icons";

const HEADS = ["بنود", "المطلوب", "المتوفر", "بالتبرع", "بالشراء", "المسلّم", "في التبرعات", "في الشراء", "المتبقي", "ملغي", "التكلفة", "متوسط تكلفة البند", "متوسط أيام التنفيذ"];
const Cells = ({ r }: { r: ReportRow }) => (
  <>
    <td className="num">{r.items}</td><td className="num"><b>{r.qty}</b></td><td className="num">{r.available}</td>
    <td className="num">{r.byDonation}</td><td className="num">{r.byPurchase}</td><td className="num" style={{ color: "var(--ok)" }}><b>{r.received}</b></td>
    <td className="num">{r.inDonation}</td><td className="num">{r.inPurchase}</td><td className="num" style={{ color: r.remaining ? "var(--warn)" : undefined }}><b>{r.remaining}</b></td>
    <td className="num">{r.cancelled || "—"}</td><td className="nowrap">{r.cost ? money(r.cost) : "—"}</td>
    <td className="nowrap">{r.cost && r.items ? money(r.cost / r.items) : "—"}</td><td className="num">{r.days ?? "—"}</td>
  </>
);

/** تقارير العيني: تفصيلي بكل نوع خدمة وكل صنف وكل تكلفة + بالحالة وبالشهر */
export default async function InKindReports({ searchParams }: { searchParams: SP }) {
  await requirePageUser();
  await syncInKind().catch((e) => console.error("[inkind]", e));
  const sp = flat(await searchParams);
  const f = { cat: sp.cat, src: sp.src, dec: sp.dec, st: sp.st, from: sp.from, to: sp.to, q: sp.q };
  const R = await inkindReport(f);
  const keep = { ...f };
  return (
    <>
      <PageHead title="تقارير العيني" sub="كل الأرقام بالكمية (البند ممكن يكون أكتر من قطعة). «المتوفر» = التبرع أو الشراء اتسلم ومع الحركة أو الحالة استلمت. الفترة بتاريخ تسجيل البند.">
        <a className="btn secondary" href={`/api/inkind/export${qs({ view: "report", ...keep })}`}><Icon.download /> تصدير Excel (كل الجداول)</a>
      </PageHead>
      <InKindTabs current="reports" />
      <form className="toolbar">
        <label className="field"><span>من</span><input type="date" name="from" defaultValue={sp.from ?? ""} /></label>
        <label className="field"><span>إلى</span><input type="date" name="to" defaultValue={sp.to ?? ""} /></label>
        <label className="field"><span>نوع الخدمة</span><AutoSubmitSelect name="cat" defaultValue={sp.cat ?? ""}><option value="">الكل</option>{R.cats.map((c) => <option key={c}>{c}</option>)}</AutoSubmitSelect></label>
        <label className="field"><span>الدورة الحالية</span><AutoSubmitSelect name="src" defaultValue={sp.src ?? ""}><option value="">الكل</option><option value="donation">تخصيص التبرعات</option><option value="purchase">الشراء</option></AutoSubmitSelect></label>
        <label className="field"><span>المصدر</span><AutoSubmitSelect name="dec" defaultValue={sp.dec ?? ""}><option value="">الكل</option><option value="1">من قرار</option><option value="0">طلب بدون قرار</option></AutoSubmitSelect></label>
        <label className="field"><span>الموقف</span><AutoSubmitSelect name="st" defaultValue={sp.st ?? ""}><option value="">الكل</option><option value="open">جاري التنفيذ</option><option value="received">تم الاستلام</option><option value="cancelled">ملغي</option></AutoSubmitSelect></label>
        <button className="btn secondary auto">عرض</button>
      </form>
      <div className="kpis">
        <Kpi v={R.T.qty} l="إجمالي المخطط" s={`${R.T.items} بند`} />
        <Kpi v={R.T.byDonation} l="اتوفر بالتبرع واتسلم" tone="ok" />
        <Kpi v={R.T.byPurchase} l="اتوفر بالشراء واتسلم" tone="ok" />
        <Kpi v={R.T.received} l="إجمالي المسلّم" tone="ok" />
        <Kpi v={R.T.inDonation} l="في تخصيص التبرعات" tone="info" />
        <Kpi v={R.T.inPurchase} l="في الشراء" tone="info" s={R.autoMoved ? `${R.autoMoved} اتحول تلقائي` : undefined} />
        <Kpi v={R.T.remaining} l="المتبقي" tone="warn" />
        <Kpi v={R.decCases} l="حالات بقرارات عينية" />
        <Kpi v={R.manual} l="طلبات بدون قرار" />
        <Kpi v={money(R.T.cost)} l="إجمالي التكلفة (جنيه)" />
      </div>

      <div className="section-title"><h2>حسب نوع الخدمة</h2></div>
      <div className="card">
        <Table wide heads={["نوع الخدمة", ...HEADS]} empty="مفيش بيانات.">
          {R.byCat.map((r) => <tr key={r.key}><td className="nowrap"><Link href={`/inkind/reports${qs({ ...keep, cat: r.key })}`} className="strong">{r.label}</Link></td><Cells r={r} /></tr>)}
          {R.byCat.length > 1 && <tr className="total-row"><td><b>الإجمالي</b></td><Cells r={{ key: "all", label: "", ...R.T, days: null }} /></tr>}
        </Table>
      </div>

      <div className="section-title"><h2>المراحل الحالية</h2><span className="muted">كمية البنود اللي لسه ما اتسلمتش في كل مرحلة</span></div>
      <div className="grid2">
        <div className="card"><div className="card-title"><h2>تخصيص التبرعات</h2></div>
          <Table heads={["المرحلة", "الكمية"]}>{(["pending", "allocated", "dispatched"] as const).map((s, i) => <tr key={s}><td><Link href={`/inkind/donation?stage=${s}`}>{DON_SHORT[s]}</Link></td><td className="num">{R.pipe.donation[i]}</td></tr>)}</Table>
        </div>
        <div className="card"><div className="card-title"><h2>الشراء</h2></div>
          <Table heads={["المرحلة", "الكمية"]}>{(["pending", "ordered", "dispatched"] as const).map((s, i) => <tr key={s}><td><Link href={`/inkind/purchase?stage=${s}`}>{PUR_SHORT[s]}</Link></td><td className="num">{R.pipe.purchase[i]}</td></tr>)}</Table>
        </div>
      </div>

      <div className="section-title"><h2>حسب الصنف (كل خدمة وتكلفتها)</h2></div>
      <div className="card">
        <Table wide heads={["الصنف", "نوع الخدمة", ...HEADS]} empty="مفيش بيانات.">
          {R.byItem.map((r) => <tr key={r.key}><td className="strong">{r.label}</td><td className="nowrap">{r.sub}</td><Cells r={r} /></tr>)}
        </Table>
      </div>

      <div className="section-title"><h2>المسلّم حسب الشهر</h2><span className="muted">بتاريخ الاستلام</span></div>
      <div className="card">
        <Table heads={["الشهر", "بنود", "الكمية", "بالتبرع", "بالشراء", "التكلفة", "متوسط أيام التنفيذ"]} empty="لسه مفيش استلام.">
          {R.byMonth.map((r) => <tr key={r.key}><td className="nowrap">{fmtMonth(r.key)}</td><td className="num">{r.items}</td><td className="num"><b>{r.received}</b></td><td className="num">{r.byDonation}</td><td className="num">{r.byPurchase}</td><td className="nowrap">{r.cost ? money(r.cost) : "—"}</td><td className="num">{r.days ?? "—"}</td></tr>)}
        </Table>
      </div>

      <div className="section-title"><h2>المتبقي لكل حالة</h2><span className="muted">{R.byCase.length} حالة{R.byCase.length > 200 ? " · أول 200 (الكل في الـExcel)" : ""}</span></div>
      <div className="card">
        <Table wide heads={["الحالة", ...HEADS]} empty="مفيش بيانات.">
          {R.byCase.slice(0, 200).map((r) => <tr key={r.key}><td className="nowrap"><Link href={`/inkind/case/${encodeURIComponent(r.key)}`} className="strong"><span className="num">{r.label}</span><span className="cell-sub">{r.sub}</span></Link></td><Cells r={r} /></tr>)}
        </Table>
      </div>
    </>
  );
}
