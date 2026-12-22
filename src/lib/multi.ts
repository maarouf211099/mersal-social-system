// ☑️ فلاتر باختيار متعدد: القيم في نفس الـparam مفصولة بـ«|» (svc=a|b) — عشان اللينكات والصفحات والتصدير يفضلوا زي ما هم
export const MULTI_SEP = "|";
/** «a|b» ← ["a","b"] */
export const vals = (v?: string | null) => String(v ?? "").split(MULTI_SEP).map((s) => s.trim()).filter(Boolean);
/** الفلتر فاضي، أو القيمة واحدة من المختار */
export const inVals = (f: string | undefined | null, x: string | null | undefined) => { const a = vals(f); return !a.length || a.includes(String(x ?? "")); };
