"use client";

import { useActionState, useEffect, useRef, useState, startTransition } from "react";
import { useFormStatus } from "react-dom";
import { Icon } from "./icons";

const TOAST_KEY = "pending-toast";

export type State = { error?: string; ok?: string; tempPassword?: string } | undefined;
type Action = (prev: State, form: FormData) => Promise<State>;

export function Submit({ children, className = "btn primary", pendingText = "جارٍ الحفظ…", name, value, disabled }: { children: React.ReactNode; className?: string; pendingText?: string; name?: string; value?: string; disabled?: boolean }) {
  const { pending } = useFormStatus();
  return <button className={className} disabled={pending || disabled} name={name} value={value}>{pending ? pendingText : children}</button>;
}

/** زرار حفظ بيسأل الأول (للحذف) */
export function ConfirmSubmit({ children, confirmText, className = "btn danger small", pendingText = "…" }: { children: React.ReactNode; confirmText: string; className?: string; pendingText?: string }) {
  const { pending } = useFormStatus();
  return <button className={className} disabled={pending} onClick={(e) => { if (!confirm(confirmText)) e.preventDefault(); }}>{pending ? pendingText : children}</button>;
}

export function Feedback({ state, tempPwLabel = "كلمة المرور المؤقتة (تظهر مرة واحدة):" }: { state: State; tempPwLabel?: string }) {
  if (!state) return null;
  return (
    <>
      {state.error && <div className="alert bad" role="alert"><Icon.alert />{state.error}</div>}
      {state.ok && <div className="alert ok" role="status"><Icon.check />{state.ok}</div>}
      {state.tempPassword && <div className="secret">{tempPwLabel}<code>{state.tempPassword}</code></div>}
    </>
  );
}

/**
 * فورم مربوط بـ server action. ما بيمسحش اللي اتكتب لو السيرفر رفض (عشان الموظف مايعيدش الكتابة)،
 * وبيمسح الفورم بعد النجاح لو resetOnOk. زرار الإرسال (name/value) بيتبعت مع البيانات.
 */
export function ActionForm({ action, children, className = "stack", resetOnOk, id, feedbackTop = true }: {
  action: Action; children: React.ReactNode; className?: string; resetOnOk?: boolean; id?: string; feedbackTop?: boolean;
}) {
  // الإشعار يتبعت لحظة رد السيرفر — قبل ما الصفحة تتحدث والفورم يختفي
  const answered = useRef(0);
  const okMsg = useRef("");
  const [state, dispatch, pending] = useActionState(async (prev: State, fd: FormData) => {
    answered.current = 0;
    let r: State;
    try { r = await action(prev, fd); }
    catch (e) {
      // التحويل (redirect) بتاع Next بيعدّي زي ما هو
      const d = String((e as { digest?: string })?.digest ?? "") + String((e as Error)?.message ?? "");
      if (/NEXT_REDIRECT|NEXT_NOT_FOUND|NEXT_HTTP_ERROR/.test(d)) throw e;
      // كان بيطلّع «Application error» وبيمسح الصفحة — دلوقتي رسالة واضحة إن الحفظ ماتمّش، واللي اتكتب بيفضل
      const skew = /Server Action|older or newer deployment|unexpected response|ChunkLoad|Loading chunk/i.test(d);
      return { error: skew
        ? "ماتحفظش ❌ — النظام اتحدّث والصفحة دي مفتوحة من قبل التحديث. انسخي اللي كتبتيه لو طويل، واعملي تحديث للصفحة (F5) وسجّلي تاني."
        : "ماتحفظش ❌ — حصلت مشكلة في الاتصال بالسيرفر. اتأكدي من النت وجرّبي تاني، ولو اتكررت اعملي تحديث للصفحة." };
    }
    answered.current = Date.now();
    okMsg.current = r?.ok && !r.tempPassword ? r.ok : "";
    if (okMsg.current) window.dispatchEvent(new CustomEvent("app-toast", { detail: okMsg.current }));
    return r;
  }, undefined);
  // السيرفر رد وحفظ، بس تحديث الصفحة بعدها ممكن يعلّق (مشكلة في Next) فالزرار يفضل «جارٍ…» —
  // لو فضل معلّق بعد الرد بـ6 ثواني: نفتح الصفحة من جديد (والإشعار بيظهر بعد الفتح)
  useEffect(() => {
    if (!pending) return undefined;
    const t = setInterval(() => {
      if (!answered.current || Date.now() - answered.current < 6000) return;
      clearInterval(t);
      // الإشعار يظهر تاني بعد الفتح
      if (okMsg.current) try { sessionStorage.setItem(TOAST_KEY, okMsg.current); } catch {}
      window.location.reload();
    }, 1000);
    return () => clearInterval(t);
  }, [pending]);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok && resetOnOk) ref.current?.reset();
  }, [state, resetOnOk]);
  return (
    <form ref={ref} id={id} className={className} aria-busy={pending} data-guard=""
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget, (e.nativeEvent as SubmitEvent).submitter as HTMLElement | null);
        startTransition(() => dispatch(fd));
      }}>
      {feedbackTop && <Feedback state={state?.tempPassword ? state : state?.error ? { error: state.error } : undefined} />}
      {children}
      {!feedbackTop && <Feedback state={state?.error ? { error: state.error } : undefined} />}
    </form>
  );
}

/** إشعارات النجاح — في الـlayout عشان تفضل ظاهرة بعد تحديث الصفحة */
export function Toaster() {
  const [msgs, setMsgs] = useState<{ id: number; text: string }[]>([]);
  useEffect(() => {
    // إشعار عملية اتحفظت قبل ما الصفحة تتفتح من جديد (حماية التعليق)
    try {
      const left = sessionStorage.getItem(TOAST_KEY);
      if (left) { sessionStorage.removeItem(TOAST_KEY); setTimeout(() => window.dispatchEvent(new CustomEvent("app-toast", { detail: left })), 50); }
    } catch {}
  }, []);
  useEffect(() => {
    const on = (e: Event) => {
      const id = Date.now() + Math.random();
      setMsgs((m) => [...m.slice(-2), { id, text: String((e as CustomEvent).detail) }]);
      setTimeout(() => setMsgs((m) => m.filter((x) => x.id !== id)), 6000);
    };
    window.addEventListener("app-toast", on);
    return () => window.removeEventListener("app-toast", on);
  }, []);
  return <div className="toaster" aria-live="polite">{msgs.map((m) => <div key={m.id} className="alert ok toast-msg" role="status"><Icon.check />{m.text}</div>)}</div>;
}
