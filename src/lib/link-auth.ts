import "server-only";
import { timingSafeEqual } from "node:crypto";

/** السر المشترك بين الأنظمة (هيدر) — مقارنة ثابتة الوقت، والسر لازم 16 حرف على الأقل */
export function secretOk(got: string | null, envName: string) {
  const secret = String(process.env[envName] ?? "").trim();
  const g = String(got ?? "").trim();
  if (secret.length < 16 || !g) return false;
  const a = Buffer.from(secret), b = Buffer.from(g);
  return a.length === b.length && timingSafeEqual(a, b);
}
