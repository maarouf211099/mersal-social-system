import Link from "next/link";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/perms";
import { loadEnts } from "@/lib/entitlements";
import { getSettings } from "@/lib/settings";
import { userNames } from "@/lib/users";
import { fmtTs } from "@/lib/format";
import { fmtMonth } from "@/lib/months";
import { monthOf, monthOpts, one, qs, type SP } from "@/lib/page";
import { PAY_KINDS, PAY_RESULTS, bestRow, normCode, normId } from "@/lib/pay-reports";
import { loadPayIndex } from "@/lib/pay-reports-db";
import { uploadPayReport, deletePayReport } from "@/actions/pay-reports";
import { Badge, CaseLink, PageHead, Table } from "@/components/ui";
import { MonthSelect } from "@/components/client";
import { ActionForm, ConfirmSubmit, Submit } from "@/components/forms";

const KIND_LABEL = Object.fromEntries(PAY_KINDS);

/** تقارير الصرف: بترتفع لكل شهر، وبتتربط بالمتابعة (المالي بالرقم القومي للمستلم، والكارت بالكود) */
export default async function PayReportsPage({ searchParams }: { searchParams: SP }) {
  const u = await requirePageUser();
  const sp = await searchParams;
  const m = monthOf(sp), show = one(sp.show);
  const st = await getSettings();
  const [reports, idx, ents, names] = await Promise.all([
    prisma.payReport.findMany({ where: { month: m }, orderBy: { createdAt: "desc" } }),
    loadPayIndex([m]),
    loadEnts({ month: m, OR: [{ sentAt: { not: null } }, { legacySent: true }], line: { service: { kind: { in: ["financial", "card"] } } } }, st.followDays),
    userNames(),
  ]);
  // الربط في الاتجاهين: كل خدمة اتبعتت ← صفها في التقرير، وكل صف في التقرير ← اتربط بخدمة ولا لأ
  const used = new Set<string>();
  const entRows = ents.map((e) => { const rs = idx.of(e); rs.forEach((r) => used.add(r.id)); return { e, r: bestRow(rs) }; });
  const statOf = (kind: string) => {
    const list = entRows.filter((x) => x.e.kind === kind);
    return {
      sent: list.length, paid: list.filter((x) => x.r?.result === "paid").length, notpaid: list.filter((x) => x.r?.result === "notpaid").length,
      other: list.filter((x) => x.r && x.r.result === "other").length, none: list.filter((x) => !x.r).length,
      noId: kind === "financial" ? list.filter((x) => !normId(x.e.case.recvIdNo ?? "")).length : 0,
    };
  };
  const unmatched = idx.rows.filter((r) => !used.has(r.id));
  const repStat = new Map(reports.map((rep) => {
    const rs = idx.rows.filter((r) => r.reportId === rep.id);
    return [rep.id, { paid: rs.filter((r) => r.result === "paid").length, notpaid: rs.filter((r) => r.result === "notpaid").length, matched: rs.filter((r) => used.has(r.id)).length }];
  }));
  const canEdit = can(u, "follow");
  const notIn = show === "none" ? entRows.filter((x) => !x.r) : [];
  return (
    <>
      <PageHead title="تقارير الصرف" sub="ارفعي تقرير الصرف اللي جاي من الشركة في الشهر بتاعه: المالي بيتربط بالرقم القومي للمستلم، وكارت كازيون بالكود — وموقف الصرف بيظهر في «المتابعة» لنفس الشهر. لو الشركة بعتت تحديث: امسحي التقرير القديم وارفعي الجديد.">
        <MonthSelect value={m} options={monthOpts(m)} />
      </PageHead>
      <div className="toolbar"><Link className="btn secondary small" href={`/follow${qs({ m })}`}>← المتابعة ({fmtMonth(m)})</Link></div>

      {canEdit && (
        <div className="card">
          <div className="card-title"><h2>رفع تقرير لشهر {fmtMonth(m)}</h2></div>
          <ActionForm action={uploadPayReport} resetOnOk>
            <input type="hidden" name="month" value={m} />
            <div className="row" style={{ gap: 12, flexWrap: "wrap", alignItems: "flex-end" }}>
              <label className="field"><span>نوع التقرير</span>
                <select name="kind" defaultValue="financial">{PAY_KINDS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              </label>
              <label className="field grow"><span>الملف (Excel .xlsx أو CSV)</span><input type="file" name="file" accept=".xlsx,.csv" required /></label>
              <Submit pendingText="جارٍ الرفع…">رفع التقرير</Submit>
            </div>
          </ActionForm>
          <p className="muted" style={{ marginBottom: 0 }}>
            <b>المالي:</b> لازم فيه عمود «الرقم القومي» أو «رقم البطاقة» + «موقف الصرف»، واختياري: الاسم المحوّل بيه · تاريخ الصرف · الفرع.
            {" "}<b>كارت كازيون:</b> «الكود» + «موقف الصرف»، واختياري: تاريخ الصرف. العناوين ممكن تكون في أي صف من أول 30 صف.
            {" "}«تم الصرف» / «مصروف» = اتصرف، و«لم يتم» / «مرتجع» / «مرفوض» = ماتصرفش، والباقي بيظهر زي ما هو.
          </p>
        </div>
      )}

      <div className="grid cards-2" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 12 }}>
        {PAY_KINDS.map(([k, l]) => {
          const s = statOf(k);
          return (
            <div className="card" key={k} style={{ margin: 0 }}>
              <div className="card-title"><h2>{l}</h2></div>
              <div className="muted">خدمات {k === "financial" ? "مالية" : "كارت"} اتبعتت في {fmtMonth(m)}: <b className="num">{s.sent}</b></div>
              <div className="row" style={{ gap: 6, flexWrap: "wrap", marginTop: 6 }}>
                <Badge tone="ok">تم الصرف {s.paid}</Badge><Badge tone="bad">لم يتم {s.notpaid}</Badge>{s.other > 0 && <Badge tone="warn">موقف تاني {s.other}</Badge>}
                <Link href={`/follow/reports${qs({ m, show: "none" })}#none`}><Badge>مش في التقرير {s.none}</Badge></Link>
                {s.noId > 0 && <Badge tone="bad">من غير رقم قومي للمستلم {s.noId}</Badge>}
              </div>
            </div>
          );
        })}
      </div>

      <div className="card">
        <div className="card-title"><h2>التقارير المرفوعة لشهر {fmtMonth(m)}</h2></div>
        <Table wide heads={["النوع", "الملف", "الصفوف", "موقف الصرف في التقرير", "اتربط بخدمة", "رفعه", ""]} empty="لسه مفيش تقارير للشهر ده.">
          {reports.map((rep) => {
            const s = repStat.get(rep.id)!;
            return (
              <tr key={rep.id}>
                <td className="nowrap">{KIND_LABEL[rep.kind] ?? rep.kind}</td>
                <td>{rep.fileName}</td>
                <td className="num">{rep.rowsCount}</td>
                <td className="nowrap"><Badge tone="ok">تم {s.paid}</Badge> <Badge tone="bad">لم يتم {s.notpaid}</Badge>{rep.rowsCount - s.paid - s.notpaid > 0 && <> <Badge tone="warn">تاني {rep.rowsCount - s.paid - s.notpaid}</Badge></>}</td>
                <td className="nowrap num">{s.matched}/{rep.rowsCount}</td>
                <td className="nowrap">{names.name(rep.uploadedById)}<span className="cell-sub">{fmtTs(rep.createdAt)}</span></td>
                <td>{canEdit && (
                  <ActionForm action={deletePayReport} className="inline">
                    <input type="hidden" name="id" value={rep.id} />
                    <ConfirmSubmit confirmText={`مسح «${rep.fileName}»؟ موقف الصرف اللي جاي منه هيختفي من المتابعة لحد ما ترفعي نسخة جديدة.`}>مسح</ConfirmSubmit>
                  </ActionForm>
                )}</td>
              </tr>
            );
          })}
        </Table>
      </div>

      {unmatched.length > 0 && (
        <div className="card">
          <div className="card-title"><h2>صفوف في التقارير مش لاقيين لها خدمة اتبعتت في {fmtMonth(m)} ({unmatched.length})</h2></div>
          <p className="muted" style={{ marginTop: 0 }}>المالي بيتطابق مع «الرقم القومي» في بيانات استلام الخدمة (أو تعديل الشهر ده)، والكارت مع كود الحالة. لو الرقم مكتوب غلط في السيستم صحّحيه من الحالة.</p>
          <Table wide heads={["النوع", "الرقم القومي / الكود", "الاسم في التقرير", "موقف الصرف", "التاريخ", "الفرع"]}>
            {unmatched.slice(0, 300).map((r) => (
              <tr key={r.id}>
                <td className="nowrap">{KIND_LABEL[r.kind] ?? r.kind}</td>
                <td className="num nowrap">{r.kind === "card" ? <CaseLink code={normCode(r.caseCode)} /> : r.idNo}</td>
                <td>{r.name || "—"}</td>
                <td><Badge tone={PAY_RESULTS[r.result]?.tone}>{r.status || "—"}</Badge></td>
                <td className="num nowrap">{r.payDate || "—"}</td>
                <td>{r.branch || "—"}</td>
              </tr>
            ))}
          </Table>
          {unmatched.length > 300 && <p className="muted">ظاهر أول 300.</p>}
        </div>
      )}

      {show === "none" && (
        <div className="card" id="none">
          <div className="card-title"><h2>خدمات اتبعتت ومش في أي تقرير ({notIn.length})</h2><Link className="btn ghost small" href={`/follow/reports${qs({ m })}`}>إخفاء</Link></div>
          <Table wide heads={["الحالة", "الخدمة", "الرقم القومي للمستلم"]} empty="كل الخدمات اللي اتبعتت ليها صف في التقارير.">
            {notIn.slice(0, 500).map(({ e }) => (
              <tr key={e.id}>
                <td><CaseLink code={e.caseCode} name={e.case.name} /></td>
                <td>{e.serviceName}</td>
                <td className="num">{e.kind === "financial" ? (e.case.recvIdNo || <span className="miss">مش مسجل</span>) : "—"}</td>
              </tr>
            ))}
          </Table>
        </div>
      )}
    </>
  );
}
