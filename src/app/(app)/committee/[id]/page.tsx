import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePageUser } from "@/lib/auth";
import { can } from "@/lib/perms";
import { prisma } from "@/lib/prisma";
import { userNames } from "@/lib/users";
import { fmtMonth } from "@/lib/months";
import { fmtDate, fmtTs, money } from "@/lib/format";
import { LOCAL_ROWS, STATUS_LABELS, cleanLines, cleanSnap, daysSince, dueMonth, lineText, noSourceLines, snapOf, committeeBack, type Snapshot } from "@/lib/committee";
import { planOf } from "@/lib/committee-plan";
import { DEC_STATUS_LABELS, RENEWAL_LABELS } from "@/lib/constants";
import { confirmCommittee, dismissCommittee, undismissCommittee, fixLineAction, handleSourceChange, requestCorrection, setLocalLines, setResponsible } from "@/actions/committee";
import { Badge, CaseLink, PageHead, Table } from "@/components/ui";
import { ActionForm, ConfirmSubmit, Submit } from "@/components/forms";
import { RecvFields } from "@/components/CaseFields";
import { recvMethodsMap } from "@/lib/recv-methods";

const EVENT_LABELS: Record<string, string> = {
  committee_pulled: "اتسحب من مرسال", committee_updated: "اتسحبت نسخة معدّلة", committee_cancelled: "اتلغى في مرسال",
  committee_source_changed: "اتعدّل في المصدر بعد التأكيد", committee_confirmed: "اتأكد", committee_correction: "طلب تصحيح للجنة", committee_dismissed: "إلغاء — غير تابع للإدارة", committee_undismissed: "رجوع عن الإلغاء",
  committee_change_handled: "تم التعامل مع تعديل المصدر", committee_responsible: "تغيير المسؤول", committee_local_lines: "اختيار / إضافة خدمات من نص القرار", committee_fix_action: "تصحيح الإجراء (صرف / استبعاد)", committee_exclude_backfill: "تسجيل الاستبعاد كقرار في السيستم",
};

/** خانات اللجنة للقراءة بس (مفيش ولا خانة منهم في الفورم) */
function SnapView({ s }: { s: Snapshot }) {
  return (
    <dl className="ckv">
      <div><dt>الحالة</dt><dd>{s.caseCode} — {s.caseName || "—"}</dd></div>
      <div><dt>تاريخ القرار</dt><dd className="num">{s.decisionDate ?? "—"}</dd></div>
      <div><dt>نوع اللجنة</dt><dd>{s.committeeType || "—"}</dd></div>
      <div><dt>الوضع العام</dt><dd>{s.generalStatus || "—"}</dd></div>
      <div><dt>الخدمات</dt><dd>{s.lines.length ? s.lines.map((l, i) => <div key={i}>{lineText(l)}</div>) : <Badge tone="warn">اللجنة ماحددتش خدمات في مرسال</Badge>}</dd></div>
      <div><dt>نص القرار</dt><dd className="pre">{s.decisionText || "—"}</dd></div>
      {s.deleted && <div><dt>في مرسال</dt><dd><Badge tone="bad">اتمسح</Badge></dd></div>}
    </dl>
  );
}

export default async function CommitteeDecisionPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const u = await requirePageUser();
  const { id } = await params;
  const sp = await searchParams;
  const back = committeeBack(typeof sp.back === "string" ? sp.back : "");
  const cd = await prisma.committeeDecision.findUnique({ where: { id } });
  if (!cd) notFound();
  const [plan, names, events, decision, services, methodsMap] = await Promise.all([
    cd.status === "pending" || cd.status === "correction" ? planOf(cd) : Promise.resolve(null),
    userNames(),
    prisma.auditLog.findMany({ where: { action: { startsWith: "committee_" }, meta: { path: ["ref"], equals: cd.committeeRef } }, orderBy: { createdAt: "desc" }, take: 50 }),
    cd.decisionId ? prisma.decision.findUnique({ where: { id: cd.decisionId }, select: { id: true, no: true, status: true } }) : Promise.resolve(null),
    prisma.service.findMany({ where: { isActive: true }, orderBy: { sort: "asc" }, select: { id: true, name: true } }),
    recvMethodsMap(),
  ]);
  const caseDecs = await prisma.decision.findMany({ where: { caseCode: cd.caseCode, ...(cd.decisionId ? { id: { not: cd.decisionId } } : {}) }, orderBy: { issueDate: "desc" }, take: 8,
    select: { id: true, no: true, status: true, renewalStatus: true, issueDate: true, lines: { select: { id: true, startMonth: true, endMonth: true, status: true, stoppedAt: true, beneficiary: true, service: { select: { name: true } } } } } });
  const noLines = noSourceLines(cd);
  const local = cleanLines(cd.localLines).filter((l) => !l.fix);
  // نص القرار فيه «استبعاد» وفيه سطر «صرف» من اللجنة ← غالبًا اللجنة سمّعت الاستبعاد «صرف»
  const saysExclude = /است?بعاد|يستبعد|استبعد/.test(cd.decisionText);
  // اختيار الخدمات: القرار جه من غير خدمات — أو جه بخدمات وفيه خدمة في نص القرار ناقصة من السطور (الفريق بيضيفها)
  const pickable = cd.status === "pending" || cd.status === "correction";
  const editable = can(u, "decision");
  const now = snapOf(cd);
  const due = dueMonth(cd.decisionDate);
  const days = daysSince(cd.decisionDate);
  const respSelect = (def: string) => (
    <label className="field"><span>المسؤول *</span>
      <select name="responsible" defaultValue={def} required>
        {names.active.map((x) => <option key={x.id} value={x.id}>{x.name}{x.team ? ` — ${x.team}` : ""}</option>)}
      </select>
    </label>
  );
  return (
    <>
      <PageHead title={`قرار لجنة #${cd.committeeRef}`} sub={<>من مرسال الأونلاين · آخر نسخة اتسحبت <span className="num">{fmtTs(cd.pulledAt)}</span> (إصدار المصدر <span className="num">{cd.sourceVersion}</span>)</>}>
        <Link className="btn secondary small" href={`/committee${back ? `?${back}` : ""}`}>رجوع للقايمة</Link>
      </PageHead>
      <div className="card stack">
        <div className="inline">
          <Badge tone={cd.status === "confirmed" ? "ok" : cd.status === "pending" ? "warn" : cd.status === "cancelled" || cd.status === "dismissed" ? "" : "bad"}>{STATUS_LABELS[cd.status]}</Badge>
          <CaseLink code={cd.caseCode} name={cd.caseName} />
          {days != null && <span className="muted">من صدوره: <b>{days}</b> يوم</span>}
          {due && <span className="muted">شهر التنفيذ المستحق: <b>{fmtMonth(due)}</b></span>}
          {decision && <span>القرار في السيستم: <Link href={`/decisions/${decision.id}`}>{decision.no}</Link></span>}
        </div>
        {cd.status !== "source_changed" && <SnapView s={now} />}
      </div>
      {caseDecs.length > 0 && (
        <div className="card stack">
          <h3 className="section-title"><span>قرارات الحالة المتسجلة في السيستم ({caseDecs.length})</span></h3>
          <Table heads={["القرار", "التاريخ", "الوضع", "الخدمات"]}>
            {caseDecs.map((d) => (
              <tr key={d.id}>
                <td><Link href={`/decisions/${d.id}`}>{d.no}</Link></td>
                <td className="num">{fmtDate(d.issueDate)}</td>
                <td><Badge tone={d.status === "active" ? "ok" : ""}>{DEC_STATUS_LABELS[d.status]}</Badge>{d.renewalStatus !== "none" && <span className="cell-sub">{RENEWAL_LABELS[d.renewalStatus]}</span>}</td>
                <td>{d.lines.map((l) => <div key={l.id}>{l.service.name}{l.beneficiary ? ` (${l.beneficiary})` : ""} · <span className="num">{fmtMonth(l.startMonth)} ← {fmtMonth(l.endMonth)}</span>{(l.status !== "active" || l.stoppedAt) && <span className="muted"> · {DEC_STATUS_LABELS[l.status]}</span>}</div>)}</td>
              </tr>
            ))}
          </Table>
        </div>
      )}

      {plan && (
        <div className="card stack">
          <h3 className="section-title"><span>{noLines ? "الخدمات اللي هتتنفذ (اتختارت هنا من نص القرار)" : "الخدمات زي ما اللجنة قررت (للقراءة بس)"}</span></h3>
          {plan.problems.length > 0 && <div className="alert bad" role="alert">{plan.problems.map((p, i) => <div key={i}>{p}</div>)}</div>}
          <Table heads={["الخدمة", "الإجراء", "القيمة", "الكمية", "المدة", "التنفيذ", "ملاحظة"]}>
            {plan.lines.map((l) => (
              <tr key={l.i}>
                <td>{l.service}{l.local && !l.fixedFrom && !noLines && <span className="cell-sub"><Badge tone="info">مضافة هنا من نص القرار</Badge></span>}{!l.svc && <span className="cell-sub"><Badge tone="bad">مش موجودة في السيستم</Badge></span>}{l.overlap && <span className="cell-sub"><Badge tone="info">{l.overlap}</Badge></span>}{l.renews && <span className="cell-sub"><Badge tone="ok">{`تجديد لقرار ${l.renews.decisionNo}`} ({fmtMonth(l.renews.startMonth)} ← {fmtMonth(l.renews.endMonth)}{l.renews.renewalStatus === "sent" ? " · اتبعت للتجديد" : l.renews.status !== "active" ? " · متوقف" : " · خلص"}) — هيبقى «تم التجديد»</Badge></span>}</td>
                <td>
                  {l.action === "exclude" ? <Badge tone="bad">استبعاد</Badge> : "صرف"}
                  {l.fixedFrom && <span className="cell-sub"><Badge tone="info">اتصحّح هنا — اللجنة بعتتها «{l.fixedFrom === "exclude" ? "استبعاد" : "صرف"}»</Badge></span>}
                  {!l.fixedFrom && !l.local && l.action === "grant" && saysExclude && <span className="cell-sub"><Badge tone="warn">نص القرار فيه «استبعاد» — راجعي</Badge></span>}
                  {editable && (!l.local || l.fixedFrom) && (
                    <ActionForm action={fixLineAction} className="inline" feedbackTop={false}>
                      <input type="hidden" name="id" value={cd.id} /><input type="hidden" name="ver" value={cd.sourceVersion} /><input type="hidden" name="service" value={l.service} />
                      <Submit className="btn secondary small" pendingText="…">{l.fixedFrom ? "رجّعيها زي اللجنة" : l.action === "grant" ? "دي استبعاد مش صرف" : "دي صرف مش استبعاد"}</Submit>
                    </ActionForm>
                  )}
                </td>
                <td className="num">{l.amount != null ? money(l.amount) : "—"}</td>
                <td className="num">{l.qty ?? "—"}</td>
                <td>{l.months === 0 ? "مرة واحدة" : `${l.months} شهر`}</td>
                <td className="nowrap">{l.action === "exclude" ? <>بتقف من {plan.due ? fmtMonth(plan.due) : "—"}</> : l.start ? <>{fmtMonth(l.start)}{l.end !== l.start && <> ← {fmtMonth(l.end!)}</>}</> : "—"}</td>
                <td>{l.note || "—"}</td>
              </tr>
            ))}
          </Table>
        </div>
      )}

      {pickable && (
        <ActionForm action={setLocalLines}>
          <div className="card stack">
            <h3 className="section-title"><span>{noLines ? "🧩 اختيار الخدمات — القرار جه من اللجنة من غير خدمات اجتماعية" : "➕ خدمة ناقصة؟ — خدمة في نص القرار ومش في سطور اللجنة"}</span>{local.length > 0 ? <Badge tone="ok">{local.length} خدمة {noLines ? "متختارة" : "مضافة"}</Badge> : noLines ? <Badge tone="warn">ناقص الخدمات</Badge> : null}</h3>
            {noLines
              ? <div className="alert warn">اللجنة كتبت نوع الخدمة «اجتماعي» من غير ما تحدد الخدمات في مرسال الأونلاين. اقري نص القرار فوق واختاري الخدمة والقيمة والمدة — أو اطلبي تصحيح للجنة. لو اللجنة كتبت الخدمات في مرسال بعدين، هي اللي هتتنفذ واللي هنا هيتشال.</div>
              : <div className="muted">لو نص القرار فيه خدمة (صرف أو استبعاد) مش موجودة في الجدول اللي فوق، ضيفيها هنا وهتتنفذ مع خدمات اللجنة. لو اللجنة ضافتها في مرسال بعدين، سطر اللجنة هو اللي بيتنفذ.</div>}
            {cd.localLinesAt && <div className="muted">آخر اختيار: {names.name(cd.localLinesById)} · <span className="num">{fmtTs(cd.localLinesAt)}</span></div>}
            {editable ? (
              <>
                <input type="hidden" name="id" value={cd.id} />
                <input type="hidden" name="ver" value={cd.sourceVersion} />
                <div className="table-wrap flat">
                  <table>
                    <thead><tr><th>الخدمة</th><th>الإجراء</th><th>القيمة (ج)</th><th>الكمية</th><th>المدة بالشهور</th><th>الصنف (للعيني) / ملاحظة</th></tr></thead>
                    <tbody>
                      {Array.from({ length: Math.min(LOCAL_ROWS, Math.max(local.length + 2, noLines ? 3 : 2)) }, (_, i) => local[i]).map((l, i) => (
                        <tr key={i}>
                          <td style={{ minWidth: 200 }}><select name={`l${i}_service`} defaultValue={l?.service ?? ""}><option value="">—</option>{services.map((x) => <option key={x.id} value={x.name}>{x.name}</option>)}</select></td>
                          <td><select name={`l${i}_action`} defaultValue={l?.action ?? "grant"}><option value="grant">صرف</option><option value="exclude">استبعاد</option></select></td>
                          <td><input name={`l${i}_amount`} inputMode="decimal" defaultValue={l?.amount ?? ""} style={{ width: 110 }} /></td>
                          <td><input name={`l${i}_qty`} inputMode="numeric" defaultValue={l?.qty ?? ""} style={{ width: 80 }} /></td>
                          <td><input name={`l${i}_months`} inputMode="numeric" defaultValue={l?.months ?? ""} placeholder="0 = مرة واحدة" style={{ width: 120 }} /></td>
                          <td><input name={`l${i}_note`} defaultValue={l?.note ?? ""} placeholder="للعيني: مرتبة / سرير / ثلاجة…" /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="inline"><Submit className="btn secondary">حفظ الخدمات</Submit><span className="muted">محتاجة سطور أكتر؟ احفظي وهيظهر سطرين فاضيين كمان.</span></div>
              </>
            ) : <div className="muted">اختيار الخدمات لصاحب صلاحية القرارات.</div>}
          </div>
        </ActionForm>
      )}
      {cd.status === "pending" && plan && editable && (
        <ActionForm action={confirmCommittee}>
          <div className="card stack">
            <h3 className="section-title"><span>البيانات التشغيلية (إنتي بتكمّليها)</span></h3>
            <input type="hidden" name="id" value={cd.id} />
            <input type="hidden" name="back" value={back} />
            <input type="hidden" name="ver" value={cd.sourceVersion} />
            {plan.lines.filter((l) => l.action === "grant").map((l) => (
              <fieldset key={l.i} className="line-box stack-sm">
                <legend>بيانات الاستلام — {l.service}</legend>
                {l.replaces.length > 0 && (
                  <fieldset className="confirm-choice">
                    <legend>للحالة قرار ساري بنفس الخدمة ({[...new Set(l.replaces.map((x) => x.decisionNo))].join("، ")})</legend>
                    <label className="check"><input type="radio" name={`keep${l.i}`} value="0" defaultChecked /> القرار الجديد <b>بدل</b> القديم <span className="muted">(القديم يتقفل على آخر شهر اتبعت{l.start !== l.start0 && l.start ? ` والجديد يبدأ ${fmtMonth(l.start)}` : ""})</span></label>
                    <label className="check"><input type="radio" name={`keep${l.i}`} value="1" /> خدمة <b>إضافية</b> — القديم يفضل زي ما هو <span className="muted">(مثلًا كارت تاني للأسرة؛ الجديد {l.start0 ? `${fmtMonth(l.start0)} ← ${fmtMonth(l.end0!)}` : ""})</span></label>
                  </fieldset>
                )}
                <RecvFields v={l.recv ?? undefined} prefix={`r${l.i}_`} kind={l.svc?.kind} methods={l.svc ? methodsMap.get(l.svc.id) : undefined} />
              </fieldset>
            ))}
            {plan.caseExists && plan.lines.some((l) => l.action === "grant") && (
              <fieldset className="confirm-choice">
                <legend>الحالة مسجلة قبل كده — بيانات الاستلام القديمة</legend>
                <label className="check"><input type="radio" name="confirmCall" value="1" defaultChecked /> تنزل «استكمال البيانات» لمكالمة تأكيد <span className="muted">(البيانات القديمة بتفضل زي ما هي، ومش هتتبعت للصرف قبل المكالمة)</span></label>
                <label className="check"><input type="radio" name="confirmCall" value="0" /> البيانات مؤكدة — مش محتاجة مكالمة <span className="muted">(تطلع للصرف على طول لو مكتملة)</span></label>
              </fieldset>
            )}
            <div className="fgrid">{respSelect(u.id)}</div>
            
            <div className="inline"><Submit disabled={plan.problems.length > 0} pendingText="جارٍ التأكيد…">تأكيد</Submit></div>
          </div>
        </ActionForm>
      )}
      {cd.status === "pending" && editable && (
        <ActionForm action={requestCorrection}>
          <div className="card stack">
            <h3 className="section-title"><span>فيه غلط في القرار؟</span></h3>
            <input type="hidden" name="id" value={cd.id} />
            <label className="field"><span>سبب طلب التصحيح *</span><textarea name="reason" required placeholder="مثلاً: القيمة مش مطابقة للبحث / الخدمة غلط / المدة ناقصة" /></label>
            <div className="inline"><Submit className="btn danger">طلب تصحيح للجنة</Submit></div>
          </div>
        </ActionForm>
      )}
      {(cd.status === "pending" || cd.status === "correction") && editable && (
        <ActionForm action={dismissCommittee}>
          <div className="card stack">
            <h3 className="section-title"><span>القرار مش تبع الإدارة الاجتماعية؟</span></h3>
            <input type="hidden" name="id" value={cd.id} />
            <input type="hidden" name="back" value={back} />
            <label className="field"><span>السبب (اختياري)</span><input name="reason" placeholder="غير تابع للإدارة" /></label>
            <div className="inline"><ConfirmSubmit className="btn danger" confirmText={`إلغاء قرار اللجنة #${cd.committeeRef} — غير تابع للإدارة؟ القرار مش هيتسحب في «الحالات والقرارات» ومحدش هيشتغل عليه (وتقدري ترجّعيه من تاب «غير تابع للإدارة»).`}>إلغاء — غير تابع للإدارة</ConfirmSubmit>
              <span className="muted">مابيتسحبش في الحالات والقرارات ومحدش يشتغل عليه.</span></div>
          </div>
        </ActionForm>
      )}
      {cd.status === "dismissed" && (
        <div className="alert warn inline">
          <span>اتلغى — <b>{cd.dismissReason || "غير تابع للإدارة"}</b> ({names.name(cd.dismissedById)} · <span className="num">{fmtTs(cd.dismissedAt)}</span>) — مش متسحب في الحالات والقرارات.</span>
          {editable && <ActionForm action={undismissCommittee} className="inline" feedbackTop={false}><input type="hidden" name="id" value={cd.id} /><Submit className="btn secondary small">رجّعيه «في انتظار التأكيد»</Submit></ActionForm>}
        </div>
      )}
      {cd.status === "correction" && (
        <div className="alert warn">طلب تصحيح للجنة ({names.name(cd.correctionById)} · <span className="num">{fmtTs(cd.correctionAt)}</span>): <b>{cd.correctionReason}</b> — القرار معلّق لحد ما يتعدّل في مرسال الأونلاين ويتسحب تاني.</div>
      )}

      {cd.status === "source_changed" && (
        <div className="card stack">
          <div className="alert bad">القرار اتعدّل{cd.deleted ? " واتمسح" : ""} في مرسال بعد ما اتأكد (<span className="num">{fmtTs(cd.sourceChangedAt)}</span>). السيستم ماغيّرش التنفيذ — راجعي النسختين وعدّلي القرار {decision && <Link href={`/decisions/${decision.id}`}>{decision.no}</Link>} بنفسك لو محتاج.</div>
          <div className="cmp">
            <div><h3 className="section-title"><span>النسخة اللي اتأكدت</span></h3><SnapView s={cleanSnap(cd.confirmedSnapshot)} /></div>
            <div><h3 className="section-title"><span>النسخة الجديدة في مرسال</span></h3><SnapView s={now} /></div>
          </div>
          {editable && (
            <ActionForm action={handleSourceChange}>
              <input type="hidden" name="id" value={cd.id} />
              <input type="hidden" name="ver" value={cd.sourceVersion} />
              <label className="field"><span>إيه اللي اتعمل في التنفيذ؟ *</span><textarea name="note" required placeholder="مثلاً: عدّلت القيمة في القرار ق-12 من شهر … / أوقفت الخدمة / مش محتاج تغيير لأن …" /></label>
              <div className="inline"><Submit>تم التعامل — اعتماد النسخة الجديدة</Submit></div>
            </ActionForm>
          )}
        </div>
      )}

      {(cd.status === "confirmed" || cd.status === "source_changed") && (
        <div className="card stack">
          <div className="muted">اتأكد بواسطة <b>{names.name(cd.confirmedById)}</b> · <span className="num">{fmtTs(cd.confirmedAt)}</span> · المسؤول: <b>{names.name(cd.responsibleId)}</b>
            {cd.changeHandledAt && <> · آخر تعديل في المصدر اتعامل معاه {names.name(cd.changeHandledById)} (<span className="num">{fmtTs(cd.changeHandledAt)}</span>): {cd.changeNote}</>}</div>
          {editable && (
            <ActionForm action={setResponsible} className="toolbar">
              <input type="hidden" name="id" value={cd.id} />
              {respSelect(cd.responsibleId ?? u.id)}
              <div className="auto"><Submit className="btn secondary">تغيير المسؤول</Submit></div>
            </ActionForm>
          )}
        </div>
      )}

      <div className="card">
        <h3 className="section-title"><span>سجل القرار</span></h3>
        <Table heads={["الوقت", "الحدث", "مين", "تفاصيل"]} empty="مفيش أحداث.">
          {events.map((e) => {
            const m = (e.meta ?? {}) as Record<string, unknown>;
            return (
              <tr key={String(e.id)}>
                <td className="nowrap num">{fmtTs(e.createdAt)}</td>
                <td>{EVENT_LABELS[e.action] ?? e.action}</td>
                <td>{e.userId ? names.name(e.userId) : "السيستم"}</td>
                <td className="muted">{[m.reason, m.note, m.decision && `القرار ${m.decision}`, m.version && `إصدار ${m.version}`].filter(Boolean).join(" · ")}</td>
              </tr>
            );
          })}
        </Table>
      </div>
    </>
  );
}
