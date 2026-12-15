import Link from "next/link";
import { Badge, Seg } from "./ui";
import { fmtDate } from "@/lib/format";
import { fmtMonth } from "@/lib/months";
import { SOURCE_LABELS, STATUS_LABELS, stageLabel, type InKindSrc, type InKindStat } from "@/lib/inkind-const";
import { CopyCode } from "./client";

export function InKindTabs({ current }: { current: string }) {
  return (
    <div style={{ marginBottom: 14 }}>
      <Seg current={current} items={[
        { key: "master", href: "/inkind", label: "ماستر العيني" },
        { key: "donation", href: "/inkind/donation", label: "تخصيص التبرعات" },
        { key: "purchase", href: "/inkind/purchase", label: "الشراء" },
        { key: "reports", href: "/inkind/reports", label: "التقارير" },
      ]} />
    </div>
  );
}

type It = { id: string; no: number; caseCode: string; caseName: string; noDecision: boolean; source: InKindSrc; donStage: string; purStage: string; status: InKindStat; category: string; item: string; details: string; qty: number };

/** الكود والاسم: الكود المش مسجل بيظهر من غير لينك لملف الحالة */
export function ItemCase({ it, known = true }: { it: { caseCode: string; caseName: string }; known?: boolean }) {
  return known
    ? <span className="case-link"><span className="code-line"><Link href={`/inkind/case/${encodeURIComponent(it.caseCode)}`} className="strong"><span className="num">{it.caseCode}</span></Link><CopyCode code={it.caseCode} /></span><Link href={`/inkind/case/${encodeURIComponent(it.caseCode)}`} className="cell-sub">{it.caseName}</Link></span>
    : <span className="strong"><span className="code-line"><span className="num">{it.caseCode}</span><CopyCode code={it.caseCode} /></span><span className="cell-sub">{it.caseName} · <Badge tone="warn" plain>كود مش مسجل</Badge></span></span>;
}

export function ItemName({ it }: { it: It }) {
  return (
    <Link href={`/inkind/item/${it.id}`} className="strong" style={{ display: "block", minWidth: 140 }}>
      {it.item}{it.qty > 1 && <span className="num"> × {it.qty}</span>}
      <span className="cell-sub"><Badge plain>{it.category}</Badge> <span className="num muted">#{it.no}</span></span>
      {it.details && <span className="cell-sub">{it.details}</span>}
    </Link>
  );
}

export function SourceBadge({ it }: { it: It }) {
  if (it.noDecision) return <><Badge tone="info">{SOURCE_LABELS.donation}</Badge><span className="cell-sub">طلب بدون قرار</span></>;
  return <Badge tone={it.source === "purchase" ? "gold" : "info"}>{SOURCE_LABELS[it.source]}</Badge>;
}

export function StageBadgeIK({ it }: { it: It }) {
  const tone = it.status === "received" ? "ok" : it.status === "cancelled" ? "bad" : (it.source === "purchase" ? it.purStage : it.donStage) === "pending" ? "warn" : "info";
  return <Badge tone={tone}>{stageLabel(it, true)}</Badge>;
}

export function StatusBadge({ s }: { s: InKindStat }) {
  return <Badge tone={s === "received" ? "ok" : s === "cancelled" ? "bad" : "warn"} plain>{STATUS_LABELS[s]}</Badge>;
}

/** الأيام الباقية من مدة التخصيص قبل التحويل للشراء */
export function DaysLeft({ n }: { n: number | null }) {
  if (n === null) return null;
  return <span className="cell-sub" style={{ color: n <= 7 ? "var(--bad)" : n <= 14 ? "var(--warn)" : undefined }}>{n > 0 ? `باقي ${n} يوم قبل الشراء` : "هيتحول للشراء"}</span>;
}

export function DecisionCell({ d, line }: { d: { no: string; text: string } | null; line: { startMonth: string; endMonth: string } | null }) {
  if (!d) return <span className="muted">بدون قرار</span>;
  return (
    <div style={{ minWidth: 180 }}>
      <div className="clamp" title={d.text || undefined}>{d.text || "—"}</div>
      <span className="cell-sub"><span className="num">{d.no}</span>{line && <> · {fmtMonth(line.startMonth)} ← {fmtMonth(line.endMonth)}</>}</span>
    </div>
  );
}

export const D = ({ d }: { d: Date | null }) => (d ? <span className="num">{fmtDate(d)}</span> : <span className="muted">—</span>);
