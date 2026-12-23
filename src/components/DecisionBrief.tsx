import Link from "next/link";
import { fmtMonth } from "@/lib/months";
import { fmtDate, money } from "@/lib/format";

type L = {
  amount: unknown; months: number; startMonth: string; endMonth: string; beneficiary?: string | null;
  service: { name: string }; decision: { id: string; no: string; issueDate: Date; text?: string | null; status?: string };
};

/** القرار اللي بتستكملي له البيانات — قدامك وإنتي بتكلّمي الحالة */
export function DecisionBrief({ l, month, full }: { l: L; month?: string; full?: boolean }) {
  return (
    <div className="dec-brief">
      <div><b>قرار <Link href={`/decisions/${l.decision.id}`} className="num">{l.decision.no}</Link></b> <span className="muted">بتاريخ <span className="num">{fmtDate(l.decision.issueDate)}</span></span></div>
      <div>{l.service.name}{l.beneficiary ? ` · المستفيد: ${l.beneficiary}` : ""} · <b className="num">{money(Number(l.amount))}</b> ج{l.months > 1 ? ` شهريًا · ${l.months} شهر` : l.months === 1 ? " · شهر واحد" : " · مرة واحدة"}</div>
      <div className="muted">المدة: {fmtMonth(l.startMonth)} ← {fmtMonth(l.endMonth)}{month ? <> · الشهر ده: <b>{fmtMonth(month)}</b></> : null}</div>
      {full && l.decision.text && <div className="pre muted" style={{ marginTop: 4 }}>{l.decision.text}</div>}
    </div>
  );
}
