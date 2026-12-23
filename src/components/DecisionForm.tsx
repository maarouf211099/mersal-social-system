"use client";

import { useEffect, useMemo, useState } from "react";
import { createDecision } from "@/actions/decisions";
import { ActionForm, Submit } from "./forms";
import { CaseFields, RecvFields } from "./CaseFields";
import { RECV_KEYS } from "@/lib/recv";
import { todayISO } from "@/lib/months";

// نفس اختيارات الفلتر برا
const DEC_STATUSES: [string, string][] = [["active", "مستمرة"], ["stopped", "متوقفة"], ["ended", "تمت"], ["withdrawn", "استبعاد"], ["closed", "غلق"]];

type Svc = { id: string; name: string; kind: string; cycle: string };
type Running = { serviceId: string; start: string; end: string; no: string; beneficiary: string };
type Line = { svc: string; amount: string; months: number; start: string; end: string; note: string; touchedEnd: boolean; beneficiary: string; status: string; item: string };

const MN = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"];
const toIdx = (m: string) => { const [y, mo] = m.split("-").map(Number); return y * 12 + mo - 1; };
const fromIdx = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
const add = (m: string, n: number) => fromIdx(toIdx(m) + n);
const span = (s: string, e: string) => toIdx(e) - toIdx(s) + 1;
const fmt = (m: string) => (m ? `${MN[Number(m.slice(5)) - 1]} ${m.slice(0, 4)}` : "—");
const suggest = (iso: string) => { if (!iso) return ""; const [y, m, d] = iso.split("-").map(Number); return add(`${y}-${String(m).padStart(2, "0")}`, d <= 18 ? 1 : 2); };

export function DecisionForm({ services, cases, init, canOverride, inkindItems = [] }: {
  services: Svc[]; cases: { code: string; name: string }[];
  init: { code?: string; renewOf?: string; donor?: string; text?: string; startAfter?: string; lines?: { svc: string; amount: string; months: number; beneficiary?: string; item?: string }[] };
  inkindItems?: string[];
  canOverride: boolean;
}) {
  const today = todayISO();
  const [code, setCode] = useState(init.code ?? "");
  const [issue, setIssue] = useState(today);
  const base = init.startAfter ? add(init.startAfter, 1) : suggest(today);
  const mk = (svc: string, amount: string, months: number, start = base, beneficiary = "", item = ""): Line => ({ svc, amount, months, start, end: add(start, Math.max(1, months) - 1), note: "", touchedEnd: false, beneficiary, status: "active", item });
  const [lines, setLines] = useState<Line[]>(init.lines?.length ? init.lines.map((l) => mk(l.svc, l.amount, l.months, base, l.beneficiary ?? "", l.item ?? "")) : [mk(services[0]?.id ?? "", "", 6)]);
  // بيانات الحالة (والقرارات السارية للتعارض) بتتجاب من السيستم أول ما الكود يتكتب — مش محمّلة كلها في الصفحة
  const [lookup, setLookup] = useState(code.trim());
  useEffect(() => { const t = setTimeout(() => setLookup(code.trim()), 250); return () => clearTimeout(t); }, [code]);
  const info = useCaseInfo(lookup);
  const found = info && info !== "loading" && info.code === code.trim() ? info : null;
  const [editing, setEditing] = useState(false);
  useEffect(() => setEditing(false), [found?.code]);
  const set = (i: number, p: Partial<Line>) => setLines((ls) => ls.map((l, j) => {
    if (j !== i) return l;
    const n = { ...l, ...p };
    const s = services.find((x) => x.id === n.svc);
    if (p.svc && s?.cycle === "once") { n.months = 1; n.end = n.start; }
    if ((p.months !== undefined || p.start) && !n.touchedEnd) n.end = add(n.start, Math.max(1, n.months) - 1);
    return n;
  }));
  const months = useMemo(() => { const out: string[] = []; const c = suggest(today); for (let i = -24; i <= 36; i++) out.push(add(c, i)); return out; }, [today]);
  const conflicts = lines.map((l) => l.status === "active" && found?.running.find((r) => r.serviceId === l.svc && r.beneficiary === l.beneficiary.trim() && !(l.end < r.start || l.start > r.end)));
  return (
    <ActionForm action={createDecision}>
      <input type="hidden" name="renewOf" value={init.renewOf ?? ""} />
      <div className="fgrid">
        <label className="field"><span>كود الحالة *</span><input name="code" list="caseCodes" value={code} onChange={(e) => setCode(e.target.value)} required dir="ltr" inputMode="numeric" /></label>
        <label className="field"><span>اسم الحالة {found ? "" : "*"}</span>{found ? <input key="found" value={found.name} disabled readOnly /> : <input key="new" name="name" placeholder="كود جديد: اكتب الاسم لتسجيل الحالة" />}</label>
        <label className="field"><span>تاريخ القرار</span><input type="date" name="issueDate" value={issue} onChange={(e) => {
          setIssue(e.target.value); const s = suggest(e.target.value);
          if (s && !init.startAfter) setLines((ls) => ls.map((l) => ({ ...l, start: s, end: l.touchedEnd ? l.end : add(s, Math.max(1, l.months) - 1) })));
        }} /></label>
        <label className="field"><span>رقم القرار</span><input name="no" placeholder="تلقائي لو فاضي" /></label>
        <label className="field"><span>المتبرع</span><input name="donor" defaultValue={init.donor} /></label>
      </div>
      {(found || info === "loading") && <CaseInfo info={info} />}
      {found && !editing && <div><button type="button" className="btn secondary small" onClick={() => setEditing(true)}>تعديل بيانات الحالة / الاستلام</button></div>}
      {found && editing && (
        <div className="case-edit" key={found.code}>
          <input type="hidden" name="editData" value="1" />
          <div className="ci-head"><b>تعديل بيانات الحالة</b><button type="button" className="btn secondary small" onClick={() => setEditing(false)}>إلغاء التعديل</button></div>
          <CaseFields c={{ ...found, birthDate: found.birthDate ? new Date(found.birthDate) : null }} part="basic" />
          <h3 className="section-title"><span>بيانات الاستلام للخدمات اللي في القرار ده</span></h3>
          <RecvFields v={found.recv[0]} prefix="nr_" />
          {RECV_KEYS.map((k) => <input key={k} type="hidden" name={`nr0_${k}`} value={String(found.recv[0]?.[k] ?? "")} />)}
          <p className="muted">تعديل بيانات الحالة بيتسجل في سجل التعديلات. اللي تغيّره من بيانات الاستلام دي بيتسجل على كل خدمات القرار الجديد بس (الباقي بياخد بيانات نفس الخدمة أو نوعها — الكارت لوحده) (الخدمات القديمة زي ما هي — تتعدل من «تعديل البيانات» في ملف الحالة).</p>
        </div>
      )}
      {found && (
        <fieldset className="confirm-choice">
          <legend>بيانات الاستلام للقرار ده</legend>
          <label className="check"><input type="radio" name="confirmCall" value="1" defaultChecked /> الحالة تنزل «استكمال البيانات» لمكالمة تأكيد <span className="muted">(البيانات الحالية بتفضل زي ما هي، ومش هتتبعت للصرف لحد ما تتأكد)</span></label>
          <label className="check"><input type="radio" name="confirmCall" value="0" /> البيانات مؤكدة — مش محتاجة مكالمة <span className="muted">(تطلع للصرف على طول لو مكتملة)</span></label>
        </fieldset>
      )}
      <datalist id="inkindItems">{inkindItems.map((x) => <option key={x} value={x} />)}</datalist>
      <datalist id="caseCodes">{cases.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</datalist>
      <div className="alert">بداية الصرف المقترحة من تاريخ القرار: <b>{fmt(suggest(issue))}</b> (القرار من 19 إلى 18 يبدأ صرفه أول الشهر التالي). لا يُنشأ أي استحقاق بعد شهر النهاية.</div>
      <label className="field"><span>نص القرار (اختياري)</span><textarea name="text" defaultValue={init.text} /></label>
      <h3 className="section-title" style={{ margin: "6px 0 0" }}><span>الخدمات في القرار</span></h3>
      {lines.map((l, i) => {
        const n = span(l.start, l.end), mis = l.months > 0 && n !== l.months, s = services.find((x) => x.id === l.svc);
        return (
          <div className="line-box stack-sm" key={i}>
            <div className="fgrid">
              <label className="field"><span>نوع الخدمة</span><select name="svc" value={l.svc} onChange={(e) => set(i, { svc: e.target.value })}>{services.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
              <label className="field"><span>{s?.kind === "financial" ? "القيمة الشهرية (جنيه)" : "القيمة / التكلفة (جنيه)"}</span><input type="number" min={0} name="amount" value={l.amount} onChange={(e) => set(i, { amount: e.target.value })} required /></label>
              <label className="field"><span>مدة القرار (شهر)</span><input type="number" min={0} name="months" value={l.months} onChange={(e) => set(i, { months: Math.max(0, Math.floor(Number(e.target.value) || 0)) })} /></label>
              <label className="field"><span>حالة الخدمة</span><select name="lineStatus" value={l.status} onChange={(e) => set(i, { status: e.target.value })}>{DEC_STATUSES.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></label>
              <label className="field"><span>من شهر</span><select name="start" value={l.start} onChange={(e) => set(i, { start: e.target.value })}>{months.map((m) => <option key={m} value={m}>{fmt(m)}</option>)}</select></label>
              <label className="field"><span>المستفيد (لو غير صاحب الملف)</span><input name="beneficiary" list={`bens-${i}`} value={l.beneficiary} onChange={(e) => set(i, { beneficiary: e.target.value })} placeholder="مثال: اسم الطفل" /><datalist id={`bens-${i}`}>{(found?.beneficiaries ?? []).map((b) => <option key={b} value={b} />)}</datalist></label>
              <label className="field"><span>إلى شهر</span><select name="end" value={l.end} onChange={(e) => set(i, { end: e.target.value, touchedEnd: true })}>{months.map((m) => <option key={m} value={m}>{fmt(m)}</option>)}</select></label>
            </div>
            {s?.kind === "in_kind" && s.cycle === "once" ? (
              <label className="field inkind-item"><span>الصنف المطلوب (عيني) *</span>
                <input name="item" list="inkindItems" required value={l.item} onChange={(e) => set(i, { item: e.target.value })} placeholder="مثال: مرتبة / سرير / ثلاجة — لو أكتر من صنف: سرير + مرتبة" maxLength={80} />
                <small className="muted">بيظهر بالاسم ده في «تخصيص التبرعات»، ولو كتبتي أكتر من صنف بـ«+» كل صنف بيبقى بند لوحده.</small>
              </label>
            ) : <input type="hidden" name="item" value="" />}
            {mis ? <><div className="muted" style={{ color: "var(--bad)" }}>المدة المكتوبة {l.months} شهر والمحسوبة من التواريخ {n} شهر. اكتب ملاحظة توضح السبب.</div><textarea name="note" value={l.note} onChange={(e) => set(i, { note: e.target.value })} placeholder="سبب الاختلاف" /></>
              : <><input type="hidden" name="note" value="" /><div className="muted">{n} شهر</div></>}
            {conflicts[i] && <div className="alert bad" style={{ margin: 0 }}>تعارض: الخدمة سارية للحالة في قرار {conflicts[i]!.no} ({fmt(conflicts[i]!.start)} ← {fmt(conflicts[i]!.end)}).</div>}
            {lines.length > 1 && <div><button type="button" className="btn danger small" onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}>حذف الخدمة</button></div>}
          </div>
        );
      })}
      <div><button type="button" className="btn secondary small" onClick={() => setLines((ls) => [...ls, mk(services[0]?.id ?? "", "", 6, suggest(issue))])}>+ إضافة خدمة</button></div>
      {lines.some((l) => l.status !== "active") && (
        <>
          <div className="alert warn">الخدمات اللي حالتها غير «مستمرة» هتتسجل في القرار ومش هيطلع لها صرف.</div>
          <label className="field"><span>سبب الحالة (للخدمات غير المستمرة)</span><input name="stopReason" placeholder="اختياري" /></label>
        </>
      )}
      {conflicts.some(Boolean) && (canOverride
        ? <label className="field"><span>مراجعة التعارض (مشرف): سبب اعتماد قرار متداخل</span><input name="override" placeholder="مثال: زيادة قيمة الكفالة بقرار لجنة" /></label>
        : <div className="alert warn">يوجد تعارض مع قرار ساري. أوقف القرار القديم أولاً أو اطلب مراجعة المشرف.</div>)}
      <div><Submit>حفظ القرار</Submit></div>
    </ActionForm>
  );
}

type RecvInfo = { service: string; beneficiary: string; recvName: string; recvIdNo: string; recvMethod: string; recvPhone: string; recvBranch: string; idExpiry: string; residencyStatus: string; residencyExpiry: string; missing: string[] };
type Info = { code: string; name: string; gender: string; birthDate: string | null; religion: string; familySize: number | null; nationality: string; governorate: string; area: string; address: string;
  phone: string; phone2: string; age: number | null; unhcr: string; description: string; recv: RecvInfo[]; running: Running[]; beneficiaries: string[] };

/** البيانات الأولية بتتجاب من السيستم أول ما الكود يتكتب */
function useCaseInfo(code?: string) {
  const [info, setInfo] = useState<Info | null | "loading">(null);
  useEffect(() => {
    if (!code) { setInfo(null); return; }
    let live = true;
    setInfo("loading");
    fetch(`/api/cases/${encodeURIComponent(code)}`).then((r) => r.json()).then((j) => { if (live) setInfo(j.found ? j : null); }).catch(() => live && setInfo(null));
    return () => { live = false; };
  }, [code]);
  return info;
}

function CaseInfo({ info }: { info: Info | null | "loading" }) {
  if (info === "loading") return <div className="case-info loading">جارٍ تحميل بيانات الحالة…</div>;
  if (!info) return null;
  const v = (x: React.ReactNode) => x || <span className="muted">—</span>;
  return (
    <div className="case-info">
      <div className="ci-head"><b>بيانات الحالة من السيستم</b></div>
      <div className="kv">
        <div><span>الاسم</span>{info.name}</div>
        <div><span>الجنسية</span>{v(info.nationality)}</div>
        <div><span>المحافظة / المنطقة</span>{v([info.governorate, info.area].filter(Boolean).join(" · "))}</div>
        <div><span>الهاتف</span>{v(<span className="num">{info.phone}</span>)}</div>
        <div><span>السن</span>{v(info.age)}</div>
      </div>
      {info.recv.length > 0 && (
        <div className="ci-recv">
          <b>بيانات الاستلام الحالية لكل خدمة</b>
          {info.recv.map((r, i) => (
            <div key={i} className="ci-recv-row">
              <span className="strong">{r.service}{r.beneficiary && ` · ${r.beneficiary}`}</span>
              <span>{[r.recvMethod, r.recvName, r.recvIdNo, r.residencyStatus && `${r.residencyStatus}${r.residencyExpiry ? ` حتى ${r.residencyExpiry}` : ""}`].filter(Boolean).join(" · ") || "—"}</span>
              <span className={`badge ${r.missing.length ? "warn" : "ok"}`}>{r.missing.length ? `ناقص: ${r.missing.join("، ")}` : "مكتملة"}</span>
            </div>
          ))}
        </div>
      )}
      <p className="muted">كل خدمة جديدة بتاخد بيانات استلام آخر خدمة من نفس النوع للحالة (لو موجودة)، وبعدين بتتأكد أو تتعدل في مكالمة استكمال البيانات.</p>
    </div>
  );
}
