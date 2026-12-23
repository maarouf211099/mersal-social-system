"use client";

import { Children, isValidElement, useMemo, useRef, useState, type ReactNode } from "react";
import { MULTI_SEP, vals } from "@/lib/multi";

type Opt = { value: string; label: string };
const textOf = (n: ReactNode): string => (n == null || typeof n === "boolean" ? "" : typeof n === "string" || typeof n === "number" ? String(n) : Array.isArray(n) ? n.map(textOf).join("") : isValidElement(n) ? textOf((n.props as { children?: ReactNode }).children) : "");
function readOptions(children: ReactNode): { opts: Opt[]; all: string } {
  const opts: Opt[] = []; let all = "الكل";
  const walk = (n: ReactNode) => Children.forEach(n, (c) => {
    if (!isValidElement(c)) return;
    const p = c.props as { value?: string | number; children?: ReactNode };
    if (c.type === "option") { const label = textOf(p.children); const value = p.value === undefined ? label : String(p.value); if (value === "") all = label || all; else opts.push({ value, label }); }
    else walk(p.children);
  });
  walk(children);
  return { opts, all };
}
const fold = (s: string) => s.replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").toLowerCase();

/** بديل AutoSubmitSelect: نفس الـ<option>، بس تختار أكتر من واحدة (checkboxes) — والفلتر بيتطبق لما القايمة تتقفل أو «تطبيق» */
export function MultiSelect({ name, defaultValue = "", children, className, autoSubmit = true }: { name: string; defaultValue?: string; children: ReactNode; className?: string; autoSubmit?: boolean }) {
  const { opts, all } = useMemo(() => readOptions(children), [children]);
  const [sel, setSel] = useState<string[]>(() => vals(defaultValue));
  const [q, setQ] = useState("");
  const start = useRef(vals(defaultValue).join(MULTI_SEP));
  const ref = useRef<HTMLDetailsElement>(null);
  const value = sel.join(MULTI_SEP);
  const submit = () => { if (autoSubmit && value !== start.current) { start.current = value; ref.current?.closest("form")?.requestSubmit(); } };
  const labels = sel.map((v) => opts.find((o) => o.value === v)?.label ?? v);
  const summary = !sel.length ? all : sel.length <= 2 ? labels.join(" + ") : `${labels[0]} + ${sel.length - 1} كمان`;
  const shown = q ? opts.filter((o) => sel.includes(o.value) || fold(o.label).includes(fold(q))) : opts;
  const toggle = (v: string) => setSel((s) => (s.includes(v) ? s.filter((x) => x !== v) : [...s, v]));
  return (
    <details ref={ref} className={`msel${sel.length ? " on" : ""}${className ? ` ${className}` : ""}`} onToggle={(e) => { if (!e.currentTarget.open) { setQ(""); submit(); } }}>
      <summary title={labels.join("، ")}><span className="msel-txt">{summary}</span>{sel.length > 0 && <b className="msel-n">{sel.length}</b>}</summary>
      <input type="hidden" name={name} value={value} />
      <div className="msel-pop">
        {opts.length > 8 && <input className="msel-q" placeholder="بحث…" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }} />}
        <div className="msel-list">
          {shown.map((o) => (
            <label key={o.value} className="msel-opt"><input type="checkbox" value={o.value} checked={sel.includes(o.value)} onChange={() => toggle(o.value)} /> <span>{o.label}</span></label>
          ))}
          {!shown.length && <span className="muted">مفيش نتايج</span>}
        </div>
        <div className="msel-foot">
          <button type="button" className="btn small" onClick={() => { if (ref.current) ref.current.open = false; }}>تطبيق</button>
          {sel.length > 0 && <button type="button" className="btn secondary small" onClick={() => setSel([])}>مسح</button>}
        </div>
      </div>
    </details>
  );
}
