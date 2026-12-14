import Link from "next/link";

const ITEMS = [
  { href: "/quality", label: "العينات", key: "samples" },
  { href: "/quality/findings", label: "الملاحظات والإجراءات التصحيحية", key: "findings" },
  { href: "/quality/reports", label: "التحليل والتقارير", key: "reports" },
  { href: "/quality/matrix", label: "مصفوفة المراجعة", key: "matrix" },
  { href: "/quality/settings", label: "الإعدادات", key: "settings" },
];

/** تابات وحدة مراجعة الجودة */
export function QaNav({ current }: { current: string }) {
  return (
    <div className="tabs" role="tablist">
      {ITEMS.map((t) => <Link key={t.key} role="tab" href={t.href} aria-current={t.key === current ? "page" : undefined}>{t.label}</Link>)}
    </div>
  );
}
