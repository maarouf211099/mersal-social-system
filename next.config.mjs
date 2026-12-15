import path from "node:path";
import { fileURLToPath } from "node:url";

/** @type {import('next').NextConfig} */
const nextConfig = {
  // لو فيه package-lock.json في فولدر أعلى، Next بيفتكر إنه الـroot وبيحط standalone في فولدر فرعي
  // فالـdeploy ما يلاقيش server.js — بنثبّت الـroot على فولدر المشروع نفسه
  outputFileTracingRoot: path.dirname(fileURLToPath(import.meta.url)),
  poweredByHeader: false,
  // رقم النسخة (بيتحط جوه الواجهة والسيرفر وقت البناء) — الواجهة بتقارنه بالسيرفر عشان التاب المفتوح من قبل النشر
  // مايسجّلش على الفاضي (VersionGuard). في CI = الـcommit، ومحلياً ثابت
  env: { APP_BUILD: (process.env.APP_BUILD || process.env.GITHUB_SHA || "dev").slice(0, 12) },
  output: "standalone",
  // استيراد شيت القرارات / نسخة النظام السابق ممكن يكون كبير
  experimental: { serverActions: { bodySizeLimit: "60mb" }, middlewareClientMaxBodySize: "60mb" },
  async headers() {
    return [{
      source: "/(.*)",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
      ],
    }];
  },
};
export default nextConfig;
