"use server";
import { vals } from "@/lib/multi";
import { RECV_METHODS } from "@/lib/constants";
import { clearRecvMethods } from "@/lib/recv-methods";

import { syncInKind } from "@/lib/inkind";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { Prisma, type Role } from "@prisma/client";
import { ACTION_LABELS, PAGES } from "@/lib/perms";
import { prisma } from "@/lib/prisma";
import { fail, num, run, str, strs, type State } from "@/lib/action";
import { ActionError, requireAction } from "@/lib/auth";
import { revalidatePath } from "next/cache";
import { getSettings } from "@/lib/settings";
import { importV1 } from "@/lib/import-v1";
import { importDecisionsSheet } from "@/lib/import-decisions";
import { readXlsx } from "@/lib/xlsx-read";
import { applyRecvFix } from "@/lib/recv-fix";

const ROLES: Role[] = ["admin", "supervisor", "finance", "staff", "viewer"];
function tempPassword() {
  const abc = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(randomBytes(12), (b) => abc[b % abc.length]).join("");
}

export async function createUser(_p: State, f: FormData): Promise<State> {
  let pw = "";
  const r = await run("admin", async (u) => {
    const email = str(f, "email").toLowerCase(), name = str(f, "name"), role = str(f, "role") as Role;
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) fail("اكتب إيميل صحيح.");
    if (!name) fail("اكتب الاسم.");
    if (!ROLES.includes(role)) fail("اختار الدور.");
    if (await prisma.user.findUnique({ where: { email } })) fail("الإيميل مسجل من قبل.");
    pw = tempPassword();
    await prisma.user.create({ data: { email, name, role, team: str(f, "team"), passwordHash: await bcrypt.hash(pw, 12), mustChangePassword: true } });
    await prisma.auditLog.create({ data: { userId: u.id, action: "user_created", target: email, meta: { role } } });
    return `تمت إضافة ${name}. لو بيدخل من بوابة مرسال بنفس الإيميل مش محتاج كلمة المرور.`;
  });
  return r?.ok ? { ...r, tempPassword: pw } : r;
}

export async function updateUser(_p: State, f: FormData): Promise<State> {
  return run("admin", async (u) => {
    const id = str(f, "id"), role = str(f, "role") as Role, team = str(f, "team"), active = str(f, "active") === "1", name = str(f, "name");
    if (!ROLES.includes(role)) fail("اختار الدور.");
    const old = await prisma.user.findUniqueOrThrow({ where: { id } });
    if (id === u.id && (role !== "admin" || !active)) fail("لا يمكنك إلغاء صلاحية المدير عن نفسك أو إيقاف حسابك.");
    await prisma.user.update({ where: { id }, data: { role, team, isActive: active, name: name || old.name, ...(old.isActive && !active ? { sessionVersion: { increment: 1 } } : {}) } });
    await prisma.auditLog.create({ data: { userId: u.id, action: "user_updated", target: old.email, meta: { old: { role: old.role, team: old.team, active: old.isActive }, new: { role, team, active } } } });
    return "تم حفظ المستخدم.";
  });
}

export async function resetPassword(_p: State, f: FormData): Promise<State> {
  let pw = "";
  const r = await run("admin", async (u) => {
    const id = str(f, "id");
    pw = tempPassword();
    const t = await prisma.user.update({ where: { id }, data: { passwordHash: await bcrypt.hash(pw, 12), mustChangePassword: true, sessionVersion: { increment: 1 } } });
    await prisma.auditLog.create({ data: { userId: u.id, action: "password_reset", target: t.email } });
    return `كلمة مرور مؤقتة جديدة لـ ${t.name}:`;
  });
  return r?.ok ? { ...r, tempPassword: pw } : r;
}

export async function saveSettings(_p: State, f: FormData): Promise<State> {
  return run("admin", async (u) => {
    const old = await getSettings();
    const n = (k: string, min: number, max: number, d: number) => { const v = Math.floor(num(f, k)); return v >= min && v <= max ? v : d; };
    const policy = str(f, "policy");
    const value = {
      renewLead: n("renewLead", 1, 6, 2), confirmDays: n("confirmDays", 1, 60, 3), followDays: n("followDays", 0, 60, 3),
      actionDays: n("actionDays", 1, 60, 5), taskDays: n("taskDays", 1, 60, 3),
      policy: (["carry", "extend", "drop"].includes(policy) ? policy : "carry") as "carry",
      assign: { confirm: str(f, "assignConfirm"), follow: str(f, "assignFollow"), action: str(f, "assignAction") },
      inkindDays: n("inkindDays", 1, 365, 40),
      // الأنواع القديمة مابتتمسحش من البنود — الاسم بيفضل على البند زي ما هو
      inkindCats: [...new Set(str(f, "inkindCats").split(/[\n،,]+/).map((x) => x.trim()).filter(Boolean))].slice(0, 60),
    };
    await prisma.setting.upsert({ where: { key: "main" }, create: { key: "main", value, updatedById: u.id }, update: { value, updatedById: u.id } });
    await prisma.auditLog.create({ data: { userId: u.id, action: "settings_updated", target: "الإعدادات", meta: { old, new: value } } });
    return "تم حفظ الإعدادات.";
  });
}

export async function saveService(_p: State, f: FormData): Promise<State> {
  return run("admin", async (u) => {
    const id = str(f, "id"), name = str(f, "name");
    const kind = str(f, "kind") as any, cycle = str(f, "cycle") as any, needsFollow = str(f, "needsFollow") === "1", isActive = str(f, "isActive") !== "0";
    const recvMethods = vals(str(f, "recvMethods")).filter((m) => RECV_METHODS.includes(m));
    if (!["financial", "card", "in_kind", "service"].includes(kind) || !["monthly", "once", "coverage"].includes(cycle)) fail("اختار الفئة والدورة.");
    if (id) {
      const old = await prisma.service.findUniqueOrThrow({ where: { id } });
      await prisma.service.update({ where: { id }, data: { kind, cycle, needsFollow, isActive, ...(f.has("recvMethods") ? { recvMethods } : {}) } }); // الاسم لا يتغير حفاظاً على التاريخ
      await prisma.auditLog.create({ data: { userId: u.id, action: "service_updated", target: old.name, meta: { old, new: { kind, cycle, needsFollow, isActive, recvMethods } } } });
    } else {
      if (!name) fail("اكتب اسم الخدمة.");
      await prisma.service.create({ data: { name, kind, cycle, needsFollow, recvMethods, sort: 1000 } });
      await prisma.auditLog.create({ data: { userId: u.id, action: "service_created", target: name } });
    }
    clearRecvMethods();
    return "تم حفظ الخدمة.";
  });
}

export async function saveOpType(_p: State, f: FormData): Promise<State> {
  return run("admin", async (u) => {
    const id = str(f, "id"), name = str(f, "name"), team = str(f, "team"), weight = num(f, "weight"), scope = str(f, "scope") === "general" ? "general" : "case";
    if (!(weight > 0)) fail("الوزن لازم يكون أكبر من صفر.");
    if (id) await prisma.opType.update({ where: { id }, data: { team, weight, isActive: str(f, "isActive") !== "0" } });
    else { if (!name) fail("اكتب اسم العملية."); await prisma.opType.create({ data: { name, team: team || "عام", weight, scope, sort: 2000 } }); }
    await prisma.auditLog.create({ data: { userId: u.id, action: "optype_saved", target: name || id, meta: { team, weight } } });
    return "تم الحفظ.";
  });
}

export async function importData(_p: State, f: FormData): Promise<State> {
  try {
    const u = await requireAction("admin");
    const file = f.get("file");
    if (!(file instanceof File) || !file.size) return { error: "اختار ملف النسخة الاحتياطية (JSON)." };
    let data: any;
    try { data = JSON.parse(await file.text()); } catch { return { error: "الملف غير صالح (ليس JSON)." }; }
    // ملف شيت القرارات المنظّف، أو نسخة النظام السابق (HTML)
    const res = data?.format === "mersal-social-decisions/1" ? await importDecisionsSheet(data, u.id) : await importV1(data, u.id);
    await syncInKind(true).catch((e) => console.error("[inkind]", e));
    revalidatePath("/", "layout");
    return { ok: res };
  } catch (e) {
    if (e instanceof ActionError) return { error: e.message };
    console.error(e);
    return { error: `فشل الاستيراد ولم يُحفظ شيء: ${(e as Error).message}` };
  }
}

/** تصحيح بيانات الاستلام من شيت Excel (كود + خدمة ← بيانات الاستلام) — «مراجعة» الأول وبعدين «تطبيق» */
export async function importRecvFix(_p: State, f: FormData): Promise<State> {
  try {
    const u = await requireAction("case");
    const file = f.get("file");
    if (!(file instanceof File) || !file.size) return { error: "اختار ملف Excel (.xlsx)." };
    if (!/\.xlsx$/i.test(file.name)) return { error: "الملف لازم يكون Excel بامتداد .xlsx (لو .xls أو .csv احفظيه تاني كـ.xlsx)." };
    const apply = str(f, "mode") === "apply";
    const sheet = readXlsx(Buffer.from(await file.arrayBuffer()));
    const r = await applyRecvFix(sheet, u.id, apply);
    if (apply) revalidatePath("/", "layout");
    const parts = [
      `${r.rows} صف في الشيت`,
      `${r.matchedRows} صف اتطابق مع خدمة`,
      apply ? `${r.changedLines} خدمة اتعدلت بياناتها (${r.fields} خانة في ${r.cases} حالة)` : `${r.changedLines} خدمة هتتعدل (${r.fields} خانة في ${r.cases} حالة)`,
      r.lines - r.changedLines ? `${r.lines - r.changedLines} خدمة بياناتها مظبوطة أصلًا` : "",
      r.skipped ? `${r.skipped} صف من غير كود/خدمة أو من غير بيانات اتخطى` : "",
      r.masked ? `${r.masked} شهر عليه «تعديل للشهر ده بس» هيفضل بتعديله` : "",
    ].filter(Boolean);
    const warn = [
      r.notFound.length ? `مالقيناش الخدمة دي للكود (${r.notFound.length}): ${r.notFound.slice(0, 15).join("، ")}${r.notFound.length > 15 ? "…" : ""}` : "",
      r.badRes.length ? `موقف إقامة مش من القايمة — الصف اتخطى (${r.badRes.length}): ${r.badRes.slice(0, 10).join("، ")}${r.badRes.length > 10 ? "…" : ""}` : "",
      r.badMethod.length ? `طريقة استلام مش معروفة (${r.badMethod.length}): ${r.badMethod.slice(0, 10).join("، ")}${r.badMethod.length > 10 ? "…" : ""}` : "",
    ].filter(Boolean);
    const msg = `${apply ? "اتطبّق التصحيح" : "مراجعة (لسه ماتحفظش حاجة)"}: ${parts.join(" · ")}.${warn.length ? ` ${warn.join(" — ")}` : ""}${!apply && r.changedLines ? " دوسي «تطبيق التصحيح» عشان يتحفظ." : ""}${apply && r.changedLines ? " (لو حصل غلط: صفحة «العمليات» ← «تراجع كامل» بيرجّع الشيت كله)" : ""}`;
    return { ok: msg };
  } catch (e) {
    if (e instanceof ActionError) return { error: e.message };
    console.error(e);
    return { error: `ماتطبّقش التصحيح: ${(e as Error).message}` };
  }
}

/** صلاحيات موظف بعينه: يشوف أنهي صفحات ويعمل أنهي إجراءات (أو يرجع لصلاحيات دوره) */
export async function saveUserPerms(_p: State, f: FormData): Promise<State> {
  return run("admin", async (u) => {
    const id = str(f, "id");
    const target = await prisma.user.findUniqueOrThrow({ where: { id } });
    if (target.role === "admin") fail("المدير عنده كل الصلاحيات دايماً.");
    const reset = str(f, "reset") === "1";
    const pages = strs(f, "page").filter((k) => PAGES.some((p) => p.key === k));
    const actions = strs(f, "action").filter((k) => ACTION_LABELS.some(([p]) => p === k));
    const perms = reset ? null : { pages, actions };
    await prisma.user.update({ where: { id }, data: { perms: perms ?? Prisma.DbNull } });
    await prisma.auditLog.create({ data: { userId: u.id, action: "user_perms", target: target.email, meta: { old: (target.perms as object) ?? "role", new: perms ?? "role" } } });
    return reset ? `رجعت صلاحيات ${target.name} لصلاحيات دوره.` : `اتحفظت صلاحيات ${target.name}: ${pages.length} صفحة · ${actions.length} إجراء.`;
  });
}

/** تغيير كلمة مرور موظف مباشرة (من غير كلمة مؤقتة ومن غير ما يتطلب تغييرها) — بيسجّل خروجه من كل الأجهزة */
export async function setUserPassword(_p: State, f: FormData): Promise<State> {
  return run("admin", async (u) => {
    const id = str(f, "id"), pw = String(f.get("password") ?? ""), pw2 = String(f.get("password2") ?? "");
    if (pw.length < 10) fail("كلمة المرور لازم 10 حروف على الأقل.");
    if (pw !== pw2) fail("كلمتين المرور مش زي بعض.");
    const t = await prisma.user.findUniqueOrThrow({ where: { id } });
    if (t.deletedAt) fail("الحساب ده محذوف.");
    await prisma.user.update({ where: { id }, data: { passwordHash: await bcrypt.hash(pw, 12), mustChangePassword: false, isActive: true, sessionVersion: { increment: 1 } } });
    await prisma.auditLog.create({ data: { userId: u.id, action: "password_set", target: t.email } });
    return `اتغيرت كلمة مرور ${t.name}. يدخل بيها على طول.`;
  });
}

/** حذف مستخدم: مايقدرش يدخل تاني ومش بيظهر في القوائم، واسمه بيفضل على العمليات اللي عملها قبل كده */
export async function deleteUser(_p: State, f: FormData): Promise<State> {
  return run("admin", async (u) => {
    const id = str(f, "id");
    if (id === u.id) fail("مينفعش تحذف حسابك.");
    const t = await prisma.user.findUniqueOrThrow({ where: { id } });
    if (t.deletedAt) fail("الحساب محذوف بالفعل.");
    if (t.role === "admin" && (await prisma.user.count({ where: { role: "admin", isActive: true, deletedAt: null } })) <= 1) fail("ده آخر مدير نشط — مينفعش يتحذف.");
    await prisma.$transaction([
      // الإيميل بيتحرر عشان ينفع يتعمل بيه حساب جديد بعد كده
      prisma.user.update({ where: { id }, data: { deletedAt: new Date(), isActive: false, sessionVersion: { increment: 1 }, email: `${t.email}#deleted-${Date.now()}` } }),
      prisma.task.updateMany({ where: { assigneeId: id, status: { in: ["new", "in_progress", "stuck"] } }, data: { assigneeId: null } }),
      prisma.auditLog.create({ data: { userId: u.id, action: "user_deleted", target: t.email, meta: { name: t.name, role: t.role } } }),
    ]);
    return `اتحذف ${t.name}. المهام المفتوحة اللي كانت متسندة له بقت «غير مسندة».`;
  });
}
