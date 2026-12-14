import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { can } from "@/lib/perms";
import { getSettings } from "@/lib/settings";
import { userNames } from "@/lib/users";
import { daysLeft, itemInclude, syncInKind } from "@/lib/inkind";
import { ACTION_LABELS, DON_LABELS, DON_STAGES, PUR_LABELS, PUR_STAGES, SOURCE_LABELS, splitParts, stageLabel } from "@/lib/inkind-const";
import { fmtDate, fmtTs, money } from "@/lib/format";
import { fmtMonth, todayISO } from "@/lib/months";
import { advanceInKind, cancelInKind, editInKind, reopenInKind, stepBackInKind, toDonation, toPurchase, addInKind, splitInKind } from "@/actions/inkind";
import { ActionForm, Submit } from "@/components/forms";
import { Badge, PageHead, Table } from "@/components/ui";
import { DaysLeft, InKindTabs, SourceBadge, StageBadgeIK, StatusBadge } from "@/components/InKind";

const NEXT_DON: Record<string, string> = { pending: "allocated", allocated: "dispatched", dispatched: "received" };
const NEXT_PUR: Record<string, string> = { pending: "ordered", ordered: "dispatched", dispatched: "received" };

export default async function InKindItemPage({ params }: { params: Promise<{ id: string }> }) {
  const u = await requirePageUser();
  await syncInKind().catch((e) => console.error("[inkind]", e));
  const { id } = await params;
  const it = await prisma.inKindItem.findUnique({ where: { id }, include: { ...itemInclude, events: { orderBy: { createdAt: "asc" } } } });
  if (!it) notFound();
  const [st, names, known, siblings] = await Promise.all([
    getSettings(), userNames(),
    prisma.case.findUnique({ where: { code: it.caseCode }, select: { code: true } }),
    it.decisionId ? prisma.inKindItem.findMany({ where: { decisionId: it.decisionId, id: { not: it.id } }, orderBy: { no: "asc" } }) : Promise.resolve([]),
  ]);
  const edit = can(u, "inkind");
  const open = it.status === "open";
  const cur = it.source === "purchase" ? it.purStage : it.donStage;
  const next = open ? (it.source === "purchase" ? NEXT_PUR : NEXT_DON)[cur] : undefined;
  const nextLabel = next ? (it.source === "purchase" ? PUR_LABELS : DON_LABELS)[next as never] : null;
  const executed = it.source === "purchase" && it.purStage !== "pending";
  const today = todayISO();
  const parts = splitParts(it.item);
  const splitRows = [...(parts.length > 1 ? parts.map((x, k) => ({ ...x, first: k === 0 })) : [{ item: it.item, qty: it.qty, first: true }]), { item: "", qty: 1, first: false }, { item: "", qty: 1, first: false }];
  const cats = [...new Set([...st.inkindCats, it.category])];
  const stagesRow = (src: "donation" | "purchase") => {
    const list = src === "donation" ? DON_STAGES : PUR_STAGES;
    const labels: Record<string, string> = src === "donation" ? DON_LABELS : PUR_LABELS;
    const dates: Record<string, Date | null> = src === "donation"
      ? { pending: it.startedAt, allocated: it.allocAt, dispatched: it.donDispAt, received: it.source === "donation" ? it.receivedAt : null }
      : { pending: it.toPurchaseAt, ordered: it.orderAt, dispatched: it.purDispAt, received: it.source === "purchase" ? it.receivedAt : null };
    const at = src === "donation" ? it.donStage : it.purStage;
    const idx = (list as readonly string[]).indexOf(at);
    return (
      <ol className="ik-steps">
        {list.map((s, k) => (
          <li key={s} className={k < idx || (k === idx && s === "received") ? "done" : k === idx && it.source === src && open ? "cur" : ""}>
            <b>{labels[s]}</b><span className="num">{dates[s] ? fmtDate(dates[s]) : "—"}</span>
          </li>
        ))}
      </ol>
    );
  };
  return (
    <>
      <PageHead title={`${it.item}${it.qty > 1 ? ` × ${it.qty}` : ""}`} sub={<>بند عيني <span className="num">#{it.no}</span> · {it.category} · {known ? <Link href={`/inkind/case/${encodeURIComponent(it.caseCode)}`}><span className="num">{it.caseCode}</span> {it.caseName}</Link> : <><span className="num">{it.caseCode}</span> {it.caseName} (كود مش مسجل)</>}</>}>
        {known && <Link className="btn secondary" href={`/cases/${encodeURIComponent(it.caseCode)}`}>ملف الحالة</Link>}
      </PageHead>
      <InKindTabs current={it.source} />
      <div className="card">
        <div className="kv">
          <div><span>الحالة</span><StatusBadge s={it.status} /> <StageBadgeIK it={it} /><DaysLeft n={daysLeft(it, st.inkindDays)} /></div>
          <div><span>مصدر التوفير</span><SourceBadge it={it} />{it.autoPurchase && <span className="cell-sub">اتحول للشراء تلقائياً</span>}</div>
          <div><span>نوع الخدمة</span>{it.category}</div>
          <div><span>الصنف</span>{it.item} {it.qty > 1 && <span className="num">× {it.qty}</span>}</div>
          <div><span>التفاصيل</span>{it.details || "—"}</div>
          <div><span>التكلفة</span>{Number(it.cost) ? `${money(it.cost)} جنيه` : "—"}</div>
          <div><span>المتبرع</span>{it.donor || "—"}</div>
          <div><span>رقم طلب الشراء</span>{it.purchaseRef ? <span className="num">{it.purchaseRef}</span> : "—"}</div>
          <div><span>القرار</span>{it.decision ? <><span className="num">{it.decision.no}</span><span className="cell-sub">{it.decision.text}</span></> : "بدون قرار (طلب يدوي)"}</div>
          <div><span>مدة القرار (مدة توفير الأصناف)</span>{it.line ? `${fmtMonth(it.line.startMonth)} ← ${fmtMonth(it.line.endMonth)}` : "—"}</div>
          {it.cancelReason && <div><span>سبب الإلغاء</span>{it.cancelReason}</div>}
        </div>
      </div>

      <div className="grid2">
        <div className="card"><div className="card-title"><h2>دورة تخصيص التبرع</h2>{it.source === "donation" && open && <Badge tone="info">الدورة الحالية</Badge>}</div>{stagesRow("donation")}</div>
        {!it.noDecision && <div className="card"><div className="card-title"><h2>دورة الشراء</h2>{it.source === "purchase" && open && <Badge tone="gold">الدورة الحالية</Badge>}</div>{it.toPurchaseAt || it.source === "purchase" ? stagesRow("purchase") : <p className="muted">البند ماتحولش للشراء.</p>}</div>}
      </div>

      {edit && (
        <div className="card"><div className="card-title"><h2>الإجراءات</h2></div>
          <div className="stack">
            {next && (
              <details className="box" open>
                <summary>{nextLabel}</summary>
                <ActionForm action={advanceInKind}>
                  <input type="hidden" name="id" value={it.id} /><input type="hidden" name="stage" value={next} />
                  <div className="fgrid" style={{ marginTop: 10 }}>
                    <label className="field"><span>التاريخ</span><input type="date" name="date" defaultValue={today} max={today} /></label>
                    {it.source === "donation" && next === "allocated" && <label className="field"><span>المتبرع / الجهة</span><input name="donor" defaultValue={it.donor} /></label>}
                    {it.source === "purchase" && next === "ordered" && <label className="field"><span>رقم طلب الشراء</span><input name="ref" dir="ltr" defaultValue={it.purchaseRef} /></label>}
                    {next === "received" && <label className="check"><input type="checkbox" name="signed" value="1" /> إيصال استلام موقّع</label>}
                    {next === "received" && <label className="field"><span>مرجع الإيصال</span><input name="receiptRef" dir="ltr" /></label>}
                    <label className="field"><span>التكلفة (جنيه)</span><input type="number" name="cost" min={0} step="0.01" defaultValue={Number(it.cost) || ""} /></label>
                  </div>
                  <label className="field"><span>التفاصيل</span><textarea name="note" rows={2} placeholder="تفاصيل الإجراء: مين، فين، رقم إذن الحركة…" /></label>
                  <div><Submit>تسجيل: {nextLabel}</Submit></div>
                </ActionForm>
              </details>
            )}
            {open && it.source === "donation" && !it.noDecision && ["pending", "allocated"].includes(it.donStage) && (
              <details className="box"><summary>تحويل إلى دورة الشراء</summary>
                <ActionForm action={toPurchase} className="inline">
                  <input type="hidden" name="id" value={it.id} />
                  <input name="note" placeholder="السبب (اختياري)" style={{ minWidth: 220 }} />
                  <Submit className="btn secondary">تحويل للشراء</Submit>
                </ActionForm>
              </details>
            )}
            {open && it.source === "purchase" && (
              <details className="box"><summary>إرجاع إلى دورة تخصيص التبرع</summary>
                <ActionForm action={toDonation}>
                  <input type="hidden" name="id" value={it.id} />
                  <p className="muted" style={{ marginTop: 8 }}>البند بيرجع لمرحلة التبرع اللي كان فيها ({DON_LABELS[it.donStage as never] ?? it.donStage}) بمدة تخصيص جديدة، وسجل الشراء بيفضل في التاريخ.</p>
                  {executed && <p className="ik-warn">الشراء اتنفذ بالفعل ({PUR_LABELS[it.purStage as never]}) — الإرجاع محتاج مراجعة مشرف.</p>}
                  <label className="field"><span>سبب الإرجاع *</span><input name="note" required /></label>
                  {executed && <label className="field"><span>نتيجة المراجعة *</span><input name="review" placeholder="مثال: اتلغى طلب الشراء / المورد رجّع المبلغ" disabled={!can(u, "inkind.review")} /></label>}
                  <div><Submit className="btn secondary" disabled={executed && !can(u, "inkind.review")}>إرجاع للتبرعات</Submit></div>
                </ActionForm>
              </details>
            )}
            {it.status !== "cancelled" && (
              <details className="box" open={parts.length > 1 && open}><summary>تقسيم البند لأصناف (تودو ليست){parts.length > 1 && <Badge tone="info" plain>{parts.length} أصناف</Badge>}</summary>
                <ActionForm action={splitInKind}>
                  <input type="hidden" name="id" value={it.id} />
                  <p className="muted" style={{ marginTop: 8 }}>كل صنف بيبقى بند لوحده بيتعلّم لوحده. مثال: الثلاجة اتوفرت تبرع والغسالة لأ — خلّي الثلاجة «زي ما هو» وحوّل الغسالة للشراء. الصف الأول بيفضل البند ده نفسه، والصفوف الفاضية بتتساب.</p>
                  <div style={{ overflowX: "auto", margin: "8px 0" }}><table className="ik-split">
                    <thead><tr><th>الصنف</th><th>الكمية</th><th>نوع الخدمة</th><th>التكلفة</th><th>هيروح فين</th></tr></thead>
                    <tbody>
                      {splitRows.map((r, k) => (
                        <tr key={k}>
                          <td><input name={`item_${k}`} defaultValue={r.item} required={r.first} aria-label="الصنف" placeholder={r.first ? "" : "صنف إضافي (اختياري)"} /></td>
                          <td><input type="number" name={`qty_${k}`} min={1} max={1000} defaultValue={r.qty} aria-label="الكمية" style={{ width: 70 }} /></td>
                          <td><select name={`cat_${k}`} defaultValue={it.category} aria-label="نوع الخدمة">{cats.map((c) => <option key={c}>{c}</option>)}</select></td>
                          <td><input type="number" name={`cost_${k}`} min={0} step="0.01" defaultValue={r.first && Number(it.cost) ? Number(it.cost) : ""} aria-label="التكلفة" style={{ width: 100 }} /></td>
                          <td><select name={`dest_${k}`} defaultValue="same" aria-label="هيروح فين">
                            <option value="same">زي ما هو ({stageLabel(it, true)})</option>
                            {open && <option value="pending">بانتظار تخصيص التبرع</option>}
                            {open && !it.noDecision && <option value="purchase">تحويل للشراء</option>}
                          </select></td>
                        </tr>
                      ))}
                    </tbody>
                  </table></div>
                  <label className="field"><span>ملاحظة</span><input name="note" placeholder="اختياري" /></label>
                  <div><Submit>تقسيم البند</Submit></div>
                </ActionForm>
              </details>
            )}
            <details className="box"><summary>تعديل البند</summary>
              <ActionForm action={editInKind}>
                <input type="hidden" name="id" value={it.id} />
                <div className="fgrid" style={{ marginTop: 10 }}>
                  <label className="field"><span>نوع الخدمة</span><select name="category" defaultValue={it.category}>{[...new Set([...st.inkindCats, it.category])].map((c) => <option key={c}>{c}</option>)}</select></label>
                  <label className="field"><span>الصنف</span><input name="item" defaultValue={it.item} required /></label>
                  <label className="field"><span>الكمية</span><input type="number" name="qty" min={1} max={1000} defaultValue={it.qty} /></label>
                  <label className="field"><span>التكلفة</span><input type="number" name="cost" min={0} step="0.01" defaultValue={Number(it.cost) || ""} /></label>
                  <label className="field"><span>المتبرع</span><input name="donor" defaultValue={it.donor} /></label>
                  <label className="field"><span>رقم طلب الشراء</span><input name="ref" dir="ltr" defaultValue={it.purchaseRef} /></label>
                  {it.noDecision && !known && <label className="field"><span>اسم الحالة</span><input name="caseName" defaultValue={it.caseName} /></label>}
                </div>
                <label className="field"><span>التفاصيل</span><textarea name="details" rows={2} defaultValue={it.details} /></label>
                <label className="field"><span>سبب التعديل</span><input name="note" /></label>
                <div><Submit>حفظ التعديل</Submit></div>
              </ActionForm>
            </details>
            {it.status !== "cancelled" && (
              <details className="box"><summary>{it.decisionId ? "تقسيم القرار: إضافة صنف تاني لنفس القرار" : "إضافة صنف تاني لنفس الطلب"}</summary>
                <ActionForm action={addInKind} resetOnOk>
                  <input type="hidden" name="sibling" value={it.id} />
                  <p className="muted" style={{ marginTop: 8 }}>مثال: القرار «ثلاجة وغسالة» — عدّل البند ده لـ«ثلاجة» وضيف «غسالة» هنا. كل بند بيمشي لوحده (تبرع أو شراء) والقرار مابيتقفلش غير لما كل بنوده تتسلم.</p>
                  <div className="fgrid">
                    <label className="field"><span>نوع الخدمة *</span><select name="category" required defaultValue=""><option value="">اختار</option>{st.inkindCats.map((c) => <option key={c}>{c}</option>)}</select></label>
                    <label className="field"><span>الصنف *</span><input name="item" required /></label>
                    <label className="field"><span>الكمية</span><input type="number" name="qty" min={1} max={1000} defaultValue={1} /></label>
                    <label className="field"><span>التكلفة التقديرية</span><input type="number" name="cost" min={0} step="0.01" /></label>
                  </div>
                  <label className="field"><span>التفاصيل</span><textarea name="details" rows={2} /></label>
                  <div><Submit>إضافة الصنف</Submit></div>
                </ActionForm>
              </details>
            )}
            {it.status !== "cancelled" && cur !== "pending" && (
              <details className="box"><summary>رجوع خطوة (تصحيح)</summary>
                <ActionForm action={stepBackInKind} className="inline">
                  <input type="hidden" name="id" value={it.id} />
                  <input name="note" required placeholder="سبب الرجوع" style={{ minWidth: 220 }} />
                  <Submit className="btn secondary" disabled={it.status === "received" && !can(u, "inkind.review")}>رجوع خطوة</Submit>
                </ActionForm>
              </details>
            )}
            {open && (
              <details className="box"><summary>إلغاء البند</summary>
                <ActionForm action={cancelInKind} className="inline">
                  <input type="hidden" name="id" value={it.id} />
                  <input name="note" required placeholder="سبب الإلغاء" style={{ minWidth: 220 }} />
                  <Submit className="btn danger">إلغاء البند</Submit>
                </ActionForm>
              </details>
            )}
            {it.status === "cancelled" && (
              <ActionForm action={reopenInKind} className="inline">
                <input type="hidden" name="id" value={it.id} />
                <input name="note" placeholder="سبب إعادة الفتح" style={{ minWidth: 220 }} />
                <Submit className="btn secondary">إعادة فتح البند</Submit>
              </ActionForm>
            )}
          </div>
        </div>
      )}

      {siblings.length > 0 && (
        <>
          <div className="section-title"><h2>بنود تانية في نفس القرار</h2><span className="muted">القرار: {it.decision?.no}</span></div>
          <div className="card">
            <Table heads={["البند", "نوع الخدمة", "المصدر", "المرحلة"]}>
              {siblings.map((s) => <tr key={s.id}><td><Link href={`/inkind/item/${s.id}`} className="strong">{s.item}{s.qty > 1 ? ` × ${s.qty}` : ""} <span className="num muted">#{s.no}</span></Link></td><td>{s.category}</td><td>{SOURCE_LABELS[s.source]}</td><td>{stageLabel(s, true)}</td></tr>)}
            </Table>
          </div>
        </>
      )}

      <div className="section-title"><h2>سجل البند</h2><span className="muted">كل حركة بتاريخها وتفاصيلها ومين عملها — مابيتمسحش</span></div>
      <div className="card">
        <Table heads={["التاريخ", "الحركة", "الدورة / المرحلة بعدها", "التفاصيل", "بواسطة", "وقت التسجيل"]}>
          {it.events.map((e) => {
            const d = (e.data ?? {}) as Record<string, unknown>;
            const extra = [d.donor && `المتبرع: ${d.donor}`, d.ref && `طلب الشراء: ${d.ref}`, typeof d.cost === "number" && `التكلفة: ${money(d.cost)}`, d.review && `المراجعة: ${d.review}`,
              e.action === "edit" && Object.entries(d).map(([k, v]) => `${k}: ${(v as { old: unknown }).old} ← ${(v as { new: unknown }).new}`).join(" · ")].filter(Boolean).join(" · ");
            return (
              <tr key={e.id}>
                <td className="nowrap"><span className="num">{fmtDate(e.date)}</span></td>
                <td>{ACTION_LABELS[e.action] ?? e.action}</td>
                <td className="nowrap">{SOURCE_LABELS[e.source]} · {(e.source === "purchase" ? PUR_LABELS : DON_LABELS)[e.stage as never] ?? e.stage}</td>
                <td>{e.note}{extra && <span className="cell-sub">{extra}</span>}</td>
                <td className="nowrap">{e.userId ? names.name(e.userId) : <span className="muted">تلقائي</span>}</td>
                <td className="nowrap">{fmtTs(e.createdAt)}</td>
              </tr>
            );
          })}
        </Table>
      </div>
    </>
  );
}
