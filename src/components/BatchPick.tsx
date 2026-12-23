"use client";

import { useState } from "react";
import { Icon } from "./icons";

type B = { id: string; code: string; count: number; total: string; by: string; at: string };

/** جدول دفعات الشهر: تحديد أكتر من دفعة ← ملف Excel واحد (شيت مجمّع + شيت لكل دفعة) يتبعت للحسابات مرة واحدة */
export function BatchPick({ batches, base }: { batches: B[]; base: string }) {
  const [sel, setSel] = useState<string[]>([]);
  const all = sel.length === batches.length && batches.length > 0;
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const picked = batches.filter((b) => sel.includes(b.id));
  const n = picked.reduce((a, b) => a + b.count, 0);
  const href = (ids: string[]) => `${base}&batch=${encodeURIComponent(ids.join("|"))}`;
  if (!batches.length) return <div className="empty">لم تُرسل دفعات لهذا النوع في هذا الشهر بعد.</div>;
  return (
    <>
      <div className="toolbar" style={{ alignItems: "center", marginBottom: 8 }}>
        <label className="check"><input type="checkbox" checked={all} onChange={() => setSel(all ? [] : batches.map((b) => b.id))} /> تحديد كل الدفعات</label>
        <span className="spacer" />
        {picked.length > 0
          ? <a className="btn primary small" href={href(sel)}><Icon.download /> Excel واحد للمحدد ({picked.length} دفعة · {n} حالة)</a>
          : <span className="muted">حددي الدفعات اللي هتبعتيها للحسابات ← تنزل في ملف واحد</span>}
      </div>
      <div className="table-wrap">
        <table>
          <thead><tr><th style={{ width: 30 }} /><th>الدفعة</th><th>عدد الحالات</th><th>الإجمالي</th><th>أرسلها</th><th>الوقت</th><th /></tr></thead>
          <tbody>
            {batches.map((b) => (
              <tr key={b.id}>
                <td><input type="checkbox" checked={sel.includes(b.id)} onChange={() => toggle(b.id)} aria-label={`تحديد دفعة ${b.code}`} /></td>
                <td><span className="num strong">{b.code}</span></td>
                <td>{b.count}</td><td className="nowrap">{b.total} ج</td>
                <td>{b.by}</td><td className="nowrap">{b.at}</td>
                <td className="nowrap"><a className="btn secondary small" href={href([b.id])}><Icon.download /> Excel الدفعة</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
