"""
تحويل شيت القرارات السنوي (master) لملف رفع منظّف + تقرير مراجعة.

  python3 tools/convert-decisions-xlsx.py <الملف.xlsx> <فولدر-المخرجات>

المخرجات:
  decisions-import.json  — يترفع من النظام: «استيراد البيانات» ← «سجل القرارات (Excel منظّف)»
  review-report.xlsx     — كل مشكلة برقم الصف في الإكسيل الأصلي وإزاي اتعاملت معاها

⚠️ الملفات دي فيها بيانات مستفيدين — ماتترفعش على GitHub.
"""
import collections
import datetime as dt
import difflib
import hashlib
import json
import re
import sys

import openpyxl

SRC, OUT = sys.argv[1], sys.argv[2]
TODAY = dt.date.today()

# ───────── قواعد التوحيد ─────────
SERVICES = {
    "كارت سند": ("كارت سند", "card", "monthly", True),
    "بدل حفاضات": ("بدل حفاضات", "financial", "monthly", True),
    "شهري": ("كفالة شهرية", "financial", "monthly", True),
    "فوط صحيه": ("فوط صحية", "in_kind", "monthly", True),
    "شهري فلسطيني": ("كفالة شهرية (فلسطيني)", "financial", "monthly", True),
    "كفاله ايجاريه": ("كفالة إيجارية", "financial", "monthly", True),
    "بدل انتقالات": ("بدل انتقالات", "financial", "monthly", True),
    "كارت فلسطيني": ("كارت (فلسطيني)", "card", "monthly", True),
    "عيني تبرع": ("تبرعات عينية", "in_kind", "once", True),
    "كفاله دراسيه": ("كفالة دراسية", "financial", "monthly", True),
    "مره واحده": ("مساعدة مالية مرة واحدة", "financial", "once", True),
    "بدل حفاضات فلسطيني": ("بدل حفاضات (فلسطيني)", "financial", "monthly", True),
    "دار رعايه": ("سكن / دار رعاية", "service", "coverage", True),
    "كفالة دعم فلسطيني": ("كفالة دعم (فلسطيني)", "financial", "monthly", True),
}
# موقف الخدمة → (حالة القرار، سبب، تحتاج لتبرع)
STATUS = {
    "مستمره": ("active", "", False),
    "مستمره فوط": ("active", "", False),
    "مستمره+تحتاج لتبرع": ("active", "", True),
    "تحتاج الي تبرع": ("active", "", True),
    "تمت": ("ended", "تمت", False),
    "متوقفه": ("stopped", "متوقفة", False),
    "غلق": ("closed", "غلق", False),
    "استبعاد": ("withdrawn", "استبعاد", False),
}
GOVS = ["القاهرة", "الجيزة", "القليوبية", "الإسكندرية", "الشرقية", "الدقهلية", "الغربية", "المنوفية", "البحيرة", "كفر الشيخ", "دمياط", "بورسعيد",
        "الإسماعيلية", "السويس", "الفيوم", "بني سويف", "المنيا", "أسيوط", "سوهاج", "قنا", "الأقصر", "أسوان", "البحر الأحمر", "مطروح",
        "الوادي الجديد", "شمال سيناء", "جنوب سيناء"]
GOV_ALIASES = {"حلوان": ("القاهرة", "حلوان"), "الزقازيق": ("الشرقية", "الزقازيق")}
NAT = {"مصرى": "مصري", "مصري": "مصري", "سوداني": "سوداني", "سودانى": "سوداني", "سواني": "سوداني", "فلسطيني": "فلسطيني", "فلسطينى": "فلسطيني",
       "اريتري": "إريتري", "إريتريا": "إريتري", "إريترى": "إريتري", "ااريتريا": "إريتري", "يمني": "يمني", "سوري": "سوري", "سورى": "سوري",
       "اثيوبي": "إثيوبي", "صومالي": "صومالي", "عراقي": "عراقي", "تشادي": "تشادي", "جنوب افريقي": "جنوب أفريقي", "نيجيري": "نيجيري",
       "افريقي وسطي": "أفريقي وسطى", "بوروندي": "بوروندي", "اردني": "أردني", "سورينامي": "سورينامي", "جيبوتي": "جيبوتي", "غيني": "غيني"}
RECV = {"البريد": "البريد", "بريد": "البريد", "sms": "SMS", "بريد مندوب": "بريد مندوب", "المعادي": "المعادي", "فيزا": "فيزا",
        "مندوب مالي": "مندوب مالي", "مندوب حفاضات": "مندوب حفاضات", "مندوب عيني": "مندوب عيني", "اسكندريه": "إسكندرية", "مندوب اسكندريه": "مندوب إسكندرية"}
RESID = {"مصري": "مصري", "بدون اقامه": "بدون إقامة", "بدون اقامة": "بدون إقامة", "لها اقامه": "لها إقامة", "لها اقامة": "لها إقامة",
         "فيزا": "فيزا", "دار رعايه": "دار رعاية", "استثناء من الاقامة": "استثناء من الإقامة", "ليس اقامه": "بدون إقامة",
         "الخدمة خارج الاقامة": "الخدمة خارج الإقامة", "الخدمه خارج الاقامه": "الخدمة خارج الإقامة", "فلسطيني": "فلسطيني", "فلسطينى": "فلسطيني",
         "فلسطينى بدون اقامه": "فلسطيني بدون إقامة", "فلسطيني بدون اقامه": "فلسطيني بدون إقامة"}

issues = []  # (رقم الصف، الكود، النوع، التفاصيل، المعالجة)
def issue(row, code, kind, detail, action):
    issues.append((row, code, kind, detail, action))

def s(v):
    if v is None:
        return ""
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    t = str(v).replace("‏", "").replace("‬", "").replace("⁩", "").replace("‎", "").strip()
    return "" if t in ("#VALUE!", "#REF!", "#N/A", "#NUM!", "0") and not isinstance(v, int) else t

def ar_norm(t):
    t = re.sub(r"[\s.]+", "", t)
    t = re.sub("[إأآ]", "ا", t)
    t = re.sub("ى", "ي", t)
    t = re.sub("ه$", "ة", t)
    return t.replace("اا", "ا")

GOV_N = {ar_norm(g): g for g in GOVS}
GOV_N.update({ar_norm(g)[2:]: g for g in GOVS if g.startswith("ال")})
def gov(raw, row, code):
    t = s(raw)
    if not t:
        return "", ""
    if t in GOV_ALIASES:
        return GOV_ALIASES[t]
    n = ar_norm(t)
    n2 = n[2:] if n.startswith("ال") else n
    for cand in (n, n2):
        if cand in GOV_N:
            return GOV_N[cand], ""
    m = difflib.get_close_matches(n, list(GOV_N), n=1, cutoff=0.8)
    if m:
        return GOV_N[m[0]], ""
    issue(row, code, "محافظة غير معروفة", t[:80], "اتسابت فاضية")
    return "", ""

def phone(raw, row, code):
    t = re.sub(r"\D", "", s(raw))
    if not t:
        return ""
    if len(t) == 12 and t.startswith("20"):
        return "0" + t[2:]
    if len(t) == 13 and t.startswith("200"):
        return t[2:]
    if len(t) == 14 and t.startswith("0020"):
        return "0" + t[4:]
    if len(t) == 10 and t.startswith("1"):
        return "0" + t
    if len(t) == 11 and t.startswith("01"):
        return t
    issue(row, code, "رقم هاتف غير مكتمل", s(raw), "اتحفظ زي ما هو")
    return t

def ident(raw):
    t = s(raw).replace(" ", "")
    if not t or re.fullmatch(r"0+", t):
        return "", ""
    if re.fullmatch(r"\d{3}-\d{2}[-cC]\d+", t):
        return "", t.upper()          # رقم مفوضية
    return t, ""                      # رقم قومي / باسبور / غيره

def as_date(v):
    if isinstance(v, dt.datetime):
        return v.date()
    t = s(v)
    m = re.fullmatch(r"(\d{1,2})[-/\\](\d{1,2})[-/\\](\d{4})", t)
    if m:
        d, mo, y = map(int, m.groups())
        if 1900 <= y <= TODAY.year + 1:
            try:
                return dt.date(y, mo, d)
            except ValueError:
                return None
    return None

def ymd(d):
    return d.isoformat() if d else ""

def month(d):
    return d.strftime("%Y-%m")

def span(a, b):
    return (int(b[:4]) * 12 + int(b[5:])) - (int(a[:4]) * 12 + int(a[5:])) + 1

# ───────── القراءة ─────────
wb = openpyxl.load_workbook(SRC, read_only=True, data_only=True)
ws = wb.worksheets[0]
rows = []
header = ()
for i, r in enumerate(ws.iter_rows(values_only=True), start=1):
    if i == 1:
        header = r
        continue
    if r and r[0] not in (None, ""):
        rows.append((i, r))

# الأعمدة بتتعرف من اسمها في أول صف (الشيتات بتختلف في الترتيب)، ولو الاسم مش موجود: ترتيب الشيت السنوي القديم
FIELDS = {  # الحقل: (أسماء ممكنة بعد التوحيد، رقم العمود في الشيت القديم)
    "code": (["الكود", "كود"], 0), "name": (["اسمالحالة", "الاسم"], 1), "age": (["السن"], 2), "birth": (["تاريخالميلاد"], 3),
    "diaper": (["تصنيفصرفالحفاضة", "تصنيف"], 4), "desc": (["الوصف", "وصفالحالة"], 6), "nat": (["الجنسية"], 7), "rel": (["الديانة"], 8),
    "gov": (["المحافظة"], 10), "addr": (["العنوان"], 11), "area": (["المنطقة"], 12), "donor": (["المتبرع"], 13),
    "issue": (["تاريخسحبالقرار", "تاريخالقرار"], 14), "text": (["القرار", "نصالقرار"], 15), "months": (["المدة"], 16),
    "start": (["بدايةالقرار"], 17), "end": (["نهايةالقرار"], 18), "method": (["طريقةالاستلام"], 21), "recvname": (["اسمالمستلم"], 22),
    "nid": (["رقمالقومي", "الرقمالقومي"], 23), "phone": (["رقمهاتفثابت", "رقمالهاتف", "الهاتف"], 24), "idexp": (["تاريخانتهاءالرقمالقومي"], 25),
    "res": (["موقفالاقامة"], 26), "resexp": (["تاريخانتهاءالاقامة"], 27), "service": (["نوعالخدمة"], 28), "amount": (["قيمةالكفالة", "القيمة"], 29),
    "status": (["موقفالخدمةمنالصرف", "الموقف"], 30), "inkind": (["تفصيلالعيني"], 34), "notes": (["ملاحظات"], 37), "resp": (["المسؤول"], 38),
}
def hn(t):  # توحيد أسماء الأعمدة: من غير مسافات، ة=ه، أ/إ/آ=ا، ى=ي
    t = re.sub(r"[\s._\-]+", "", str(t or ""))
    t = re.sub("[إأآ]", "ا", t).replace("ى", "ي").replace("ة", "ه")
    return re.sub("ا+", "ا", t)
HN = [hn(h) for h in header]
C = {}
for f, (names, old_idx) in FIELDS.items():
    hit = next((i for n in names for i, h in enumerate(HN) if h == hn(n)), None)
    C[f] = hit if hit is not None else (old_idx if len(header) > 32 else None)
missing_cols = [f for f in ("code", "name", "start", "end", "service", "status") if C[f] is None]
if missing_cols:
    sys.exit(f"أعمدة أساسية مش موجودة في الشيت: {missing_cols}")
print("الأعمدة:", {f: (header[i] if i is not None else None) for f, i in C.items()}, file=sys.stderr)
def g(r, f):
    i = C.get(f)
    return r[i] if i is not None and i < len(r) else None

by_code = collections.defaultdict(list)
for i, r in rows:
    code = re.sub(r"\s+", "", s(g(r, "code")))
    if not re.fullmatch(r"\d+", code):
        issue(i, code, "كود غير صالح", s(g(r, "code")), "الصف اتشال")
        continue
    by_code[code].append((i, r))

cases, decisions, used_services = [], [], {}
dec_seq = 0
skipped_rows = 0
for code, items in by_code.items():
    items.sort(key=lambda x: (g(x[1], "start") or dt.datetime.min))
    names = collections.Counter(s(g(r, "name")) for _, r in items if s(g(r, "name")))
    latest = items[-1][1]
    # بيانات الحالة: آخر قيمة مش فاضية
    def last(idx, fn=s):
        for _, r in reversed(items):
            v = fn(g(r, idx))
            if v:
                return v
        return ""
    row0 = items[-1][0]
    recv_name = last("recvname")
    if len(names) == 1:
        case_name = next(iter(names))
    else:
        case_name = recv_name or s(g(latest, "name"))
        issue(row0, code, "أكثر من مستفيد على نفس الكود", " · ".join(names), f"الملف باسم «{case_name}» وكل خدمة باسم مستفيدها")
    gv, area_from_gov = "", ""
    for i, r in reversed(items):
        if s(g(r, "gov")):
            gv, area_from_gov = gov(g(r, "gov"), i, code)
            if gv:
                break
    nat_raw = last("nat")
    nat = NAT.get(nat_raw, "")
    if nat_raw and not nat:
        issue(row0, code, "جنسية غير معروفة", nat_raw, "اتسابت فاضية")
    rel = last("rel")
    rel = rel if rel in ("مسلم", "غير مسلم", "مسيحي") else ""
    method_raw = last("method")
    method = RECV.get(method_raw.lower().replace("  ", " ").strip(), RECV.get(method_raw.strip(), ""))
    if method_raw and not method:
        issue(row0, code, "طريقة استلام غير معروفة", method_raw, "اتسابت فاضية")
    nid, unhcr = "", ""
    for _, r in reversed(items):
        a, b = ident(g(r, "nid"))
        nid, unhcr = nid or a, unhcr or b
    ph = ""
    for i, r in reversed(items):
        if s(g(r, "phone")):
            ph = phone(g(r, "phone"), i, code)
            break
    age = 0
    for _, r in reversed(items):
        if isinstance(g(r, "age"), int) and 0 < g(r, "age") < 120:
            age = g(r, "age")
            break
    birth = ""
    for _, r in reversed(items):
        d = as_date(g(r, "birth"))
        if d and d.year > 1900:
            birth = ymd(d)
            break
    res_raw = last("res")
    res = RESID.get(res_raw, "فوق 60 عام" if "60" in res_raw else res_raw)
    if res_raw and res_raw not in RESID and "60" not in res_raw:
        issue(row0, code, "موقف إقامة غير معتاد", res_raw, "اتحفظ زي ما هو")
    desc = last("desc")
    served = any(STATUS.get(s(g(r, "status")), ("",))[0] in ("active", "ended", "stopped") for _, r in items)
    cases.append({
        "code": code, "name": case_name, "age": age or None, "birthDate": birth, "nationality": nat, "religion": rel,
        "governorate": gv, "address": last("addr"), "area": last("area") or area_from_gov, "description": desc,
        "phone": ph, "unhcr": unhcr, "recvMethod": method, "recvName": recv_name, "recvPhone": ph if method == "SMS" else "",
        "recvIdNo": nid or unhcr, "idExpiry": ymd(as_date(g(latest, "idexp"))) or s(g(latest, "idexp")), "residencyStatus": res,
        "residencyExpiry": ymd(as_date(g(latest, "resexp"))) or s(g(latest, "resexp")), "dataConfirmed": served,
    })

    # القرارات: الصفوف اللي ليها نفس النص وتاريخ البداية والموقف = قرار واحد بأكثر من خدمة
    groups = collections.OrderedDict()
    for i, r in items:
        st_raw = s(g(r, "status"))
        svc_raw = s(g(r, "service"))
        if svc_raw not in SERVICES:
            issue(i, code, "نوع خدمة فاضي/غير معروف", svc_raw or "فاضي", "الصف اتشال")
            skipped_rows += 1
            continue
        if st_raw not in STATUS:
            issue(i, code, "موقف غير معروف", st_raw or "فاضي", "الصف اتشال")
            skipped_rows += 1
            continue
        if not isinstance(g(r, "start"), dt.datetime) or not isinstance(g(r, "end"), dt.datetime):
            issue(i, code, "تاريخ بداية/نهاية ناقص", f"{s(g(r, "start"))} / {s(g(r, "end"))}", "الصف اتشال")
            skipped_rows += 1
            continue
        key = (s(g(r, "text")), month(g(r, "start")), st_raw, s(g(r, "issue")))
        groups.setdefault(key, []).append((i, r))
    for (text, _start, st_raw, issue_raw), grp in groups.items():
        status, reason, needs_donation = STATUS[st_raw]
        r0 = grp[0][1]
        start = month(g(r0, "start"))
        iss = as_date(g(r0, "issue"))
        text_out = text
        if not iss:
            if issue_raw:
                text_out = (text + f"\n(مرجع السحب: {issue_raw})").strip()
            iss = g(r0, "start").date()
        dec_seq += 1
        lines = []
        for i, r in grp:
            svc_name, kind, cycle, follow = SERVICES[s(g(r, "service"))]
            used_services[svc_name] = (kind, cycle, follow)
            st, en = month(g(r, "start")), month(g(r, "end"))
            if en < st:
                issue(i, code, "النهاية قبل البداية", f"{st} → {en}", "النهاية = البداية")
                en = st
            n = span(st, en)
            written = g(r, "months") if isinstance(g(r, "months"), int) and g(r, "months") > 0 else 0
            note_bits = []
            if written and written != n:
                note_bits.append(f"المدة المكتوبة {written} شهر والمحسوبة من التواريخ {n}")
            amt = g(r, "amount") if isinstance(g(r, "amount"), (int, float)) else None
            if amt is None:
                amt = 0
                if kind in ("financial", "card") and status == "active":
                    issue(i, code, "قيمة ناقصة لخدمة مستمرة", svc_name, "القيمة = 0 — لازم تتعدل قبل الصرف")
            beneficiary = s(g(r, "name"))
            extra = []
            if s(g(r, "inkind")):
                extra.append(f"تفصيل العيني: {s(g(r, "inkind"))}")
            if s(g(r, "notes")):
                extra.append(s(g(r, "notes")))
            c36 = s(g(r, "resp"))
            if c36:
                # كلمة واحدة قصيرة = اسم الموظفة المسؤولة، غير كده ملاحظة
                extra.append(f"المسؤول: {c36}" if re.fullmatch(r"[\u0600-\u06FF]{2,6}", c36) else c36)
            cat = s(g(r, "diaper"))
            cat = "مرضية" if cat in ("مرضيه", "مرضية") else "عادية" if cat in ("عاديه", "عادية") else ""
            # بيانات الاستلام بتاعة الصف ده (كل خدمة ليها طريقة استلام ومستلم وإقامة)
            r_method_raw = s(g(r, "method"))
            r_method = RECV.get(r_method_raw.lower().replace("  ", " ").strip(), RECV.get(r_method_raw.strip(), ""))
            r_nid, r_unhcr = ident(g(r, "nid"))
            n_iss = len(issues)
            r_phone = phone(g(r, "phone"), i, code) if s(g(r, "phone")) else ph
            del issues[n_iss:]  # مشكلة الهاتف اتسجلت مرة على مستوى الكود
            r_res_raw = s(g(r, "res"))
            r_res = RESID.get(r_res_raw, "فوق 60 عام" if "60" in r_res_raw else r_res_raw)
            recv = {
                "recvMethod": r_method, "recvName": s(g(r, "recvname")), "recvPhone": r_phone if r_method == "SMS" else "",
                "recvIdNo": r_nid or r_unhcr, "recvBranch": "", "idExpiry": ymd(as_date(g(r, "idexp"))) or s(g(r, "idexp")),
                "residencyStatus": r_res, "residencyExpiry": ymd(as_date(g(r, "resexp"))) or s(g(r, "resexp")),
            }
            lines.append({
                **recv,
                "service": svc_name, "beneficiary": "" if beneficiary == case_name else beneficiary, "amount": amt,
                "months": written or n, "start": st, "end": en, "mismatchNote": " · ".join(note_bits), "category": cat,
                "note": " · ".join(extra), "row": i,
            })
        decisions.append({
            # مفتاح ثابت من محتوى القرار: إعادة الرفع ما بتكررش القرارات
            "key": "xlsx:" + hashlib.md5("|".join([code, start, text, st_raw, issue_raw] + sorted(l["service"] + "/" + l["beneficiary"] + "/" + l["end"] for l in lines)).encode()).hexdigest()[:20],
            "no": f"ق-{dec_seq:05d}", "code": code, "issueDate": ymd(iss), "text": text_out, "donor": s(g(r0, "donor")),
            "status": status, "stopReason": reason, "needsDonation": needs_donation, "sourceStatus": st_raw, "lines": lines,
        })

# تعارض: خدمات مستمرة لنفس الكود ونفس الخدمة ونفس المستفيد ومتداخلة
act = collections.defaultdict(list)
for d in decisions:
    if d["status"] != "active":
        continue
    for l in d["lines"]:
        act[(d["code"], l["service"], l["beneficiary"])].append((l["start"], l["end"], d["no"], l["row"]))
for (code, svc, ben), v in act.items():
    v.sort()
    for a, b in zip(v, v[1:]):
        if b[0] <= a[1]:
            issue(b[3], code, "قرارين مستمرين متداخلين", f"{svc}{' · ' + ben if ben else ''}: {a[2]} ({a[0]}←{a[1]}) و {b[2]} ({b[0]}←{b[1]})", "اترفعوا الاتنين — راجع وأوقف القديم")

services_out = [{"name": k, "kind": v[0], "cycle": v[1], "needsFollow": v[2]} for k, v in used_services.items()]
out = {"format": "mersal-social-decisions/1", "generatedAt": dt.datetime.now().isoformat(timespec="seconds"),
       "services": services_out, "cases": cases, "decisions": decisions}
with open(f"{OUT}/decisions-import.json", "w", encoding="utf-8") as f:
    json.dump(out, f, ensure_ascii=False, separators=(",", ":"))

# ───────── تقرير المراجعة ─────────
st_count = collections.Counter(d["status"] for d in decisions)
ln_count = collections.Counter(d["sourceStatus"] for d in decisions for _ in d["lines"])
svc_count = collections.Counter(l["service"] for d in decisions for l in d["lines"])
rep = openpyxl.Workbook()
w = rep.active
w.title = "ملخص"
w.sheet_view.rightToLeft = True
summary = [
    ("صفوف بيانات في الشيت", len(rows)), ("أكواد (حالات)", len(cases)), ("قرارات", len(decisions)),
    ("خدمات داخل القرارات", sum(len(d["lines"]) for d in decisions)), ("صفوف اتشالت", skipped_rows),
    ("حالات بياناتها مؤكدة (اتخدمت قبل كده)", sum(1 for c in cases if c["dataConfirmed"])),
    ("قرارات مستمرة", st_count["active"]), ("منها «تحتاج لتبرع»", sum(1 for d in decisions if d["needsDonation"])),
    ("قرارات منتهية (تمت)", st_count["ended"]), ("قرارات موقوفة (متوقفة/غلق)", st_count["stopped"]), ("قرارات مسحوبة (استبعاد)", st_count["withdrawn"]),
    ("", ""), ("الخدمة", "عدد"),
] + sorted(svc_count.items(), key=lambda x: -x[1]) + [("", ""), ("الموقف في الشيت", "عدد الخدمات")] + sorted(ln_count.items(), key=lambda x: -x[1]) \
  + [("", ""), ("نوع المشكلة", "عدد")] + collections.Counter(x[2] for x in issues).most_common()
for row in summary:
    w.append(list(row))
w.column_dimensions["A"].width = 44
w2 = rep.create_sheet("المشاكل")
w2.sheet_view.rightToLeft = True
w2.append(["رقم الصف في الإكسيل", "الكود", "نوع المشكلة", "التفاصيل", "اتعاملت معاها إزاي"])
for x in sorted(issues, key=lambda x: (x[2], x[0])):
    w2.append(list(x))
for col, wd in zip("ABCDE", (14, 10, 30, 70, 45)):
    w2.column_dimensions[col].width = wd
w2.auto_filter.ref = f"A1:E{len(issues) + 1}"
rep.save(f"{OUT}/review-report.xlsx")
print(json.dumps({"rows": len(rows), "cases": len(cases), "decisions": len(decisions),
                  "lines": sum(len(d["lines"]) for d in decisions), "skipped": skipped_rows,
                  "issues": dict(collections.Counter(x[2] for x in issues)), "services": dict(svc_count), "status": dict(st_count)}, ensure_ascii=False, indent=1))
