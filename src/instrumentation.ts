/** شغل في الخلفية لما السيرفر يقوم (عملية واحدة — PM2 fork): سحب قرارات اللجنة من مرسال الأونلاين كل ساعة */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.COMMITTEE_SYNC === "off") return;
  const { maybeSync } = await import("./lib/committee");
  const tick = () => maybeSync().catch((e) => console.error("[committee-sync]", (e as Error).message));
  setTimeout(tick, 30_000); // بعد ما السيرفر يستقر
  setInterval(tick, 5 * 60_000).unref(); // بيتأكد كل 5 دقايق — والسحب نفسه كل ساعة (آخر سحب في الإعدادات)
}
