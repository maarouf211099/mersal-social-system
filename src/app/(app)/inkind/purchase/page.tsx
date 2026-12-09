import { requirePageUser } from "@/lib/auth";
import { syncInKind } from "@/lib/inkind";
import { flat, type SP } from "@/lib/page";
import { PageHead } from "@/components/ui";
import { InKindList } from "@/components/InKindList";

/** دورة الشراء: بنود القرارات اللي اتحولت (يدوي أو بعد مدة التخصيص) */
export default async function PurchasePage({ searchParams }: { searchParams: SP }) {
  const u = await requirePageUser();
  await syncInKind().catch((e) => console.error("[inkind]", e));
  return (
    <>
      <PageHead title="الشراء" sub="لكل بند: تم عمل طلب شراء ← تم استلام الطلب وإرساله إلى الحركة ← تم تأكيد الاستلام للحالة. «إرجاع إلى دورة تخصيص التبرع» من صفحة البند (ولو الشراء اتنفذ لازم مراجعة مشرف)." />
      <InKindList source="purchase" u={u} sp={flat(await searchParams)} />
    </>
  );
}
