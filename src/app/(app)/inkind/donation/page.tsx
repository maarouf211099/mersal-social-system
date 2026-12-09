import { requirePageUser } from "@/lib/auth";
import { syncInKind } from "@/lib/inkind";
import { getSettings } from "@/lib/settings";
import { flat, type SP } from "@/lib/page";
import { PageHead } from "@/components/ui";
import { InKindList } from "@/components/InKindList";

/** دورة تخصيص التبرعات: كل بنود القرارات العينية + الطلبات اليدوية بدون قرار */
export default async function DonationPage({ searchParams }: { searchParams: SP }) {
  const u = await requirePageUser();
  await syncInKind().catch((e) => console.error("[inkind]", e));
  const st = await getSettings();
  return (
    <>
      <PageHead title="تخصيص التبرعات" sub={`كل بند بيمشي لوحده: تخصيص التبرع ← استلام التبرع من المتبرع وتوجيهه للحالة مع الحركة ← تم استلام الخدمة. بند القرار اللي مايتخصصش خلال ${st.inkindDays} يوم بيتحول للشراء لوحده (وممكن تحوّله يدوي). الطلبات اللي من غير قرار تبرعات بس.`} />
      <InKindList source="donation" u={u} sp={flat(await searchParams)} />
    </>
  );
}
