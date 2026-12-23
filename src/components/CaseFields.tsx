import type { Case } from "@prisma/client";
import { GOVS, NATS, RECV_METHODS, RELIGIONS, RESIDENCY } from "@/lib/constants";
import { isoDate } from "@/lib/format";

const Sel = ({ name, label, list, v }: { name: string; label: string; list: string[]; v?: string }) => (
  <label className="field"><span>{label}</span>
    <select name={name} defaultValue={v ?? ""}><option value="">—</option>{list.map((x) => <option key={x}>{x}</option>)}</select>
  </label>
);
const Inp = ({ name, label, v, type = "text", ltr }: { name: string; label: string; v?: string | number | null; type?: string; ltr?: boolean }) => (
  <label className="field"><span>{label}</span><input type={type} name={name} defaultValue={v ?? ""} dir={ltr ? "ltr" : undefined} /></label>
);

/** تاريخ بالكاليندر: القيمة المخزنة نص (ممكن تكون قديمة زي «لا يوجد») — لو مش تاريخ بتفضل محفوظة لحد ما يتختار تاريخ */
const toISO = (v?: string | null) => {
  const t = (v ?? "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  const m = t.match(/^(\d{1,2})[-/\\.](\d{1,2})[-/\\.](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : "";
};
const DateInp = ({ name, label, v }: { name: string; label: string; v?: string | null }) => {
  const iso = toISO(v);
  const raw = (v ?? "").trim();
  return (
    <label className="field"><span>{label}</span>
      <input type="date" name={name} defaultValue={iso} />
      {raw && !iso && <><input type="hidden" name={`${name}__raw`} value={raw} /><small className="muted">المسجل: «{raw}» — بيفضل زي ما هو لحد ما تختار تاريخ</small></>}
    </label>
  );
};

/** حقول بيانات الحالة — part: basic | contact (الهواتف) | all */
export function CaseFields({ c, part = "all", withCode }: { c?: Partial<Case>; part?: "basic" | "contact" | "all"; withCode?: boolean }) {
  return (
    <>
      {(part === "basic" || part === "all") && (
        <>
          <h3 className="section-title" style={{ marginTop: 4 }}><span>البيانات الأساسية</span></h3>
          <div className="fgrid">
            {withCode && <label className="field"><span>كود الحالة *</span><input name="code" required inputMode="numeric" dir="ltr" /></label>}
            <label className="field"><span>اسم الحالة *</span><input name="name" required defaultValue={c?.name ?? ""} /></label>
            <Inp name="birthDate" label="تاريخ الميلاد" type="date" v={isoDate(c?.birthDate ?? null)} />
            <Sel name="gender" label="النوع" list={["ذكر", "أنثى"]} v={c?.gender} />
            <Sel name="nationality" label="الجنسية" list={[...new Set([...NATS, c?.nationality ?? ""].filter(Boolean))]} v={c?.nationality} />
            <Inp name="age" label="السن (لو تاريخ الميلاد مش معروف)" type="number" v={c?.age} />
            <Sel name="religion" label="الديانة" list={RELIGIONS} v={c?.religion} />
            <Inp name="familySize" label="عدد الأفراد" type="number" v={c?.familySize} />
            <Sel name="governorate" label="المحافظة" list={GOVS} v={c?.governorate} />
            <Inp name="area" label="المنطقة" v={c?.area} />
            <Inp name="address" label="العنوان" v={c?.address} />
            <Inp name="unhcr" label="رقم المفوضية" v={c?.unhcr} ltr />
            <Inp name="phone" label="هاتف" v={c?.phone} type="tel" ltr />
            <Inp name="phone2" label="هاتف بديل" v={c?.phone2} type="tel" ltr />
          </div>
          <label className="field" style={{ marginTop: 12 }}><span>وصف الحالة</span><textarea name="description" defaultValue={c?.description ?? ""} /></label>
        </>
      )}
      {part === "contact" && (
        <div className="fgrid">
          <Inp name="phone" label="هاتف" v={c?.phone} type="tel" ltr />
          <Inp name="phone2" label="هاتف بديل" v={c?.phone2} type="tel" ltr />
        </div>
      )}
      {part === "all" && <label className="field" style={{ marginTop: 12 }}><span>ملاحظات</span><textarea name="notes" defaultValue={c?.notes ?? ""} /></label>}
    </>
  );
}

type RecvV = { recvMethod?: string; recvName?: string; recvPhone?: string; recvIdNo?: string; recvBranch?: string; idExpiry?: string; residencyStatus?: string; residencyExpiry?: string };
type Kind = "financial" | "card" | "in_kind" | "service";

/** الخانات اللي بتظهر لكل نوع خدمة (والمطلوب منها بنجمة) — غيرها مابيظهرش ومابيتلمسش */
const KIND_FIELDS: Record<Kind, { show: string[]; req: string[] }> = {
  financial: { show: ["recvMethod", "recvName", "recvPhone", "recvIdNo", "idExpiry", "residencyStatus", "residencyExpiry", "recvBranch"], req: ["recvName", "recvIdNo", "residencyStatus"] },
  card: { show: ["recvMethod", "recvName", "recvPhone"], req: [] },
  in_kind: { show: ["recvMethod", "recvName", "recvPhone", "recvBranch"], req: ["recvName"] },
  service: { show: ["recvMethod", "recvName", "recvPhone", "recvBranch"], req: ["recvName"] },
};

/** بيانات الاستلام لخدمة واحدة (prefix لما الفورم فيه أكتر من خدمة).
 *  kind: نوع الخدمة ← الخانات الخاصة بيها بس · methods: طرق الاستلام المتاحة للخدمة (فاضية = كل الطرق) */
export function RecvFields({ v, prefix = "", kind, methods }: { v?: RecvV; prefix?: string; kind?: Kind | string; methods?: string[] }) {
  const n = (k: string) => prefix + k;
  const cfg = KIND_FIELDS[(kind as Kind)] ?? KIND_FIELDS.financial;
  const on = (k: string) => !kind || cfg.show.includes(k);
  const lbl = (k: string, t: string) => (kind && cfg.req.includes(k) ? `${t} *` : t);
  const list = [...new Set([...(methods?.length ? methods : RECV_METHODS), v?.recvMethod ?? ""].filter(Boolean))];
  return (
    <div className="fgrid">
      {on("recvMethod") && <Sel name={n("recvMethod")} label={lbl("recvMethod", "طريقة الاستلام")} list={list} v={v?.recvMethod} />}
      {on("recvName") && <Inp name={n("recvName")} label={lbl("recvName", "اسم المستلم")} v={v?.recvName} />}
      {on("recvPhone") && <Inp name={n("recvPhone")} label={kind === "card" ? "رقم الاستلام (الكارت)" : kind && kind !== "financial" ? "رقم تليفون الاستلام" : "رقم الاستلام / المحفظة"} v={v?.recvPhone} ltr />}
      {on("recvIdNo") && <Inp name={n("recvIdNo")} label={lbl("recvIdNo", "الرقم القومي / إثبات الشخصية")} v={v?.recvIdNo} ltr />}
      {on("idExpiry") && <DateInp name={n("idExpiry")} label="انتهاء الرقم القومي" v={v?.idExpiry} />}
      {on("residencyStatus") && <Sel name={n("residencyStatus")} label={lbl("residencyStatus", "موقف الإقامة")} list={[...new Set([...RESIDENCY, v?.residencyStatus ?? ""].filter(Boolean))]} v={v?.residencyStatus} />}
      {on("residencyExpiry") && <DateInp name={n("residencyExpiry")} label="انتهاء الإقامة (لو لها إقامة / فيزا)" v={v?.residencyExpiry} />}
      {on("recvBranch") && <Inp name={n("recvBranch")} label={kind && kind !== "financial" ? "مكان الاستلام / الفرع" : "الفرع / مكتب البريد"} v={v?.recvBranch} />}
    </div>
  );
}
