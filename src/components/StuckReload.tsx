"use client";

import { useEffect } from "react";

/**
 * Next 15 أحياناً بيستلم الصفحة الجديدة (بعد الحفظ أو التنقل) ومايعرضهاش، ويفضل هيكل التحميل ظاهر للأبد.
 * لو هيكل التحميل فضل ظاهر أكتر من المهلة: نعيد تحميل الصفحة (العنوان بيكون اتغيّر للصفحة الجديدة خلاص) — مرة واحدة في الدقيقة لنفس العنوان (عشان صفحة بطيئة فعلاً ماتدخلش في لفّة).
 */
export function StuckReload({ ms = 15000 }: { ms?: number }) {
  useEffect(() => {
    const t = setTimeout(() => {
      const key = "stuck-reload:" + location.pathname + location.search;
      try {
        if (Date.now() - Number(sessionStorage.getItem(key) || 0) < 60000) return;
        sessionStorage.setItem(key, String(Date.now()));
      } catch {}
      location.reload();
    }, ms);
    return () => clearTimeout(t);
  }, [ms]);
  return null;
}
