import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/perms";
import { getSettings } from "@/lib/settings";
import { userNames } from "@/lib/users";
import { daysLeft, decisionState, itemInclude, syncInKind, totals } from "@/lib/inkind";
import { ACTION_LABELS, SOURCE_LABELS } from "@/lib/inkind-const";
import { fmtDate, fmtTs, money } from "@/lib/format";
import { fmtMonth } from "@/lib/months";
import { Kpi, PageHead, Table } from "@/components/ui";
import { D, DaysLeft, InKindTabs, ItemName, SourceBadge, StageBadgeIK, StatusBadge } from "@/components/InKind";
import { NewRequestForm } from "@/components/InKindList";
import { CopyCode } from "@/components/client";

/** العيني لحالة واحدة: المخطط / المنفذ / المتبقي + جدول البنود بمصدر التوفير والمرحلة وحالة التنفيذ + السجل */
export default async function InKindCase({ params }: { params: Promise<{ code: string }> }) {
  const u = await requirePageUser();
  await syncInKind().catch((e) => console.error("[inkind]", e));
  const code = decodeURIComponent((await params).code);
  const [items, c, st, names] = await Promise.all([
    prisma.inKindItem.findMany({ where: { caseCode: code }, include: itemInclude, orderBy: [{ decisionId: "asc" }, { no: "asc" }] }),
    prisma.case.findUnique({ where: { code }, select: { code: true, name: true, phone: true } }),
    getSettings(), userNames(),
  ]);
  if (!items.length && !c) notFound();
  const events = items.length ? await prisma.inKindEvent.findMany({ where: { itemId: { in: items.map((i) => i.id) } }, orderBy: { createdAt: "desc" }, take: 60 }) : [];
  const T = totals(items);
  const name = c?.name ?? items[0]?.caseName ?? "";
  const groups = new Map<string, typeof items>();
  for (const it of items) { const k = it.decisionId ?? "_manual"; groups.set(k, [...(groups.get(k) ?? []), it]); }
  const itemOf = new Map(items.map((i) => [i.id, i]));
  return (
    <>
      <PageHead title={`العيني · ${name}`} sub={<><span className="code-line"><span className="num">{code}</span><CopyCode code={code} /></span>{c?.phone && <> · <span className="num">{c.phone}</span></>}{!c && " · كود مش مسجل في النظام"}</>}>
        {c && <Link className="btn secondary" href={`/cases/${encodeURIComponent(code)}`}>ملف الحالة</Link>}
      </PageHead>
      <InKindTabs current="master" />
      <div className="kpis">
        <Kpi v={T.qty} l="المخطط (المطلوب)" s={`${T.items} بند`} />
        <Kpi v={T.received} l="المنفذ (اتسلم)" tone="ok" s={`تبرع ${T.byDonation} · شراء ${T.byPurchase}`} />
        <Kpi v={T.remaining} l="المتبقي" tone="warn" s={`تبرعات ${T.inDonation} · شراء ${T.inPurchase}`} />
        <Kpi v={T.available} l="المتوفر" tone="info" />
        <Kpi v={money(T.cost)} l="التكلفة (جنيه)" />
      </div>
      {[...groups.entries()].map(([k, list]) => {
        const d = list[0].decision, line = list[0].line;
        return (
          <div key={k} className="card">
            <div className="card-title">
              <h2>{d ? <>قرار <span className="num">{d.no}</span></> : "طلبات بدون قرار"}</h2>
              <span className="muted">{d ? `${line ? `${fmtMonth(line.startMonth)} ← ${fmtMonth(line.endMonth)} · ` : ""}${decisionState(list)}` : "تبرعات بس"}</span>
            </div>
            {d?.text && <p className="muted" style={{ marginBottom: 10 }}>{d.text}</p>}
            <Table heads={["الخدمة", "مصدر التوفير", "المرحلة الحالية", "حالة التنفيذ", "تاريخ الاستلام", "التكلفة"]}>
              {list.map((it) => (
                <tr key={it.id}>
                  <td><ItemName it={it} /></td>
                  <td className="nowrap"><SourceBadge it={it} /></td>
                  <td className="nowrap"><StageBadgeIK it={it} /><DaysLeft n={daysLeft(it, st.inkindDays)} /></td>
                  <td className="nowrap"><StatusBadge s={it.status} />{it.cancelReason && <span className="cell-sub">{it.cancelReason}</span>}</td>
                  <td className="nowrap"><D d={it.receivedAt} /></td>
                  <td className="nowrap">{Number(it.cost) ? money(it.cost) : "—"}</td>
                </tr>
              ))}
            </Table>
          </div>
        );
      })}
      {can(u, "inkind") && (
        <details className="box" style={{ margin: "14px 0" }}>
          <summary>+ طلب عيني بدون قرار للحالة دي</summary>
          <NewRequestForm cats={st.inkindCats} code={code} name={name} />
        </details>
      )}
      {events.length > 0 && <>
        <div className="section-title"><h2>آخر الحركات</h2></div>
        <div className="card">
          <Table heads={["التاريخ", "البند", "الحركة", "الدورة", "التفاصيل", "بواسطة", "وقت التسجيل"]}>
            {events.map((e) => { const it = itemOf.get(e.itemId)!; return (
              <tr key={e.id}>
                <td className="nowrap"><span className="num">{fmtDate(e.date)}</span></td>
                <td><Link href={`/inkind/item/${it.id}`}>{it.item} <span className="num muted">#{it.no}</span></Link></td>
                <td>{ACTION_LABELS[e.action] ?? e.action}</td>
                <td>{SOURCE_LABELS[e.source]}</td>
                <td>{e.note}</td>
                <td className="nowrap">{e.userId ? names.name(e.userId) : <span className="muted">تلقائي</span>}</td>
                <td className="nowrap">{fmtTs(e.createdAt)}</td>
              </tr>
            ); })}
          </Table>
        </div>
      </>}
    </>
  );
}
