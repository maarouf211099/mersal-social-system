import Link from "next/link";
import type { StaffRow } from "@/lib/metrics";
import { fmtDur, pct } from "@/lib/format";
import { Badge, Table } from "./ui";

export function StaffTable({ rows, names, m, refunds }: { rows: StaffRow[]; names: { name: (id?: string | null) => string }; m: string; refunds?: Map<string, { voided: boolean }[]> }) {
  const max = Math.max(1, ...rows.map((r) => r.weight));
  return (
    <Table heads={["الموظف", "مهام مسندة", "المسند المكتمل", "نسبة الإنجاز", "نفّذ بنفسه", "العمليات", "المكتمل منها", "متوسط زمن التنفيذ", "متأخرة", "أُرجعت للتصحيح", "الإنتاجية (بالأوزان)", ...(refunds ? ["استردادات بسبب الموظف"] : [])]} empty="لا يوجد نشاط للموظفين في هذا الشهر.">
      {rows.map((r) => (
        <tr key={r.uid}>
          <td><Link className="strong" href={`/reports?view=staff&staff=${r.uid}&m=${m}`}>{names.name(r.uid)}</Link></td>
          <td>{r.assigned}</td><td>{r.assignedDone}</td><td>{pct(r.assignedDone, r.assigned)}</td><td>{r.doneBy}</td>
          <td>{r.ops}</td><td>{pct(r.opsDone, r.ops)}</td><td className="nowrap">{fmtDur(r.avgMs)}</td>
          <td>{r.late ? <Badge tone="bad">{r.late}</Badge> : 0}</td><td>{r.returned ? <Badge tone="warn">{r.returned}</Badge> : 0}</td>
          <td><div className="bar-cell"><div className="track"><i style={{ width: `${Math.round((r.weight / max) * 100)}%` }} /></div><b>{r.weight}</b></div></td>
          {refunds && <td>{(() => { const l = (refunds.get(r.uid) ?? []).filter((x) => !x.voided).length; return l ? <Link href={`/refunds?m=${m}&staff=${r.uid}`}><Badge tone="bad">{l}</Badge></Link> : 0; })()}</td>}
        </tr>
      ))}
    </Table>
  );
}
