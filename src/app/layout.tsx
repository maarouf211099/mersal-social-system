import type { Metadata } from "next";
import "./globals.css";
import { VersionGuard } from "@/components/VersionGuard";

export const metadata: Metadata = {
  title: "الإدارة الاجتماعية | مرسال",
  description: "نظام تشغيل الإدارة الاجتماعية — مؤسسة مرسال",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl">
      <head>
        <link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png" />
        <link rel="icon" type="image/png" sizes="64x64" href="/favicon-64.png" />
        <link rel="apple-touch-icon" href="/icon-192.png" />
        <meta name="theme-color" content="#009091" />
        <meta name="color-scheme" content="light" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800&display=swap" />
      </head>
      <body>{children}<VersionGuard /></body>
    </html>
  );
}
