/** شغل في الخلفية لما السيرفر يقوم (عملية واحدة — PM2 fork): سحب قرارات اللجنة من مرسال الأونلاين كل ساعة + تنضيف سجل التغييرات */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { pruneJournal } = await import("./lib/journal");
  setTimeout(() => pruneJournal().catch((e) => console.error("[journal]", (e as Error).message)), 60_000);
  setInterval(() => pruneJournal().catch((e) => console.error("[journal]", (e as Error).message)), 6 * 3600_000).unref();
  const { backfillCommitteeExclusions, backfillCommitteeRenewals } = await import("./lib/committee-backfill");
  setTimeout(() => backfillCommitteeExclusions().then(backfillCommitteeRenewals).catch((e) => console.error("[committee-backfill]", (e as Error).message)), 45_000);
  if (process.env.COMMITTEE_SYNC === "off") return;
  const { maybeSync } = await import("./lib/committee");
  const tick = () => maybeSync().catch((e) => console.error("[committee-sync]", (e as Error).message));
  setTimeout(tick, 30_000); // بعد ما السيرفر يستقر
  setInterval(tick, 5 * 60_000).unref(); // بيتأكد كل 5 دقايق — والسحب نفسه كل ساعة (آخر سحب في الإعدادات)
}
