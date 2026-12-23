import "server-only";
import { prisma } from "./prisma";
import { RECV_METHODS } from "./constants";

/**
 * طرق الاستلام لكل خدمة: اللي المدير حددها في «أنواع الخدمات»، وإلا اللي متسجلة فعلًا على قرارات الخدمة دي
 * (الأكتر استخدامًا الأول) — كل خدمة ليها طرقها (الكارت مش زي المالي مش زي العيني).
 */
let cache: { at: number; map: Map<string, string[]> } | null = null;
export async function recvMethodsMap(): Promise<Map<string, string[]>> {
  if (cache && Date.now() - cache.at < 10 * 60_000) return cache.map;
  const [svcs, used] = await Promise.all([
    prisma.service.findMany({ select: { id: true, recvMethods: true } }),
    prisma.decisionLine.groupBy({ by: ["serviceId", "recvMethod"], where: { recvMethod: { not: "" } }, _count: true }),
  ]);
  const map = new Map<string, string[]>();
  for (const s of svcs) {
    const list = s.recvMethods.length ? s.recvMethods
      : used.filter((u) => u.serviceId === s.id && RECV_METHODS.includes(u.recvMethod)).sort((a, b) => b._count - a._count).map((u) => u.recvMethod);
    map.set(s.id, list);
  }
  cache = { at: Date.now(), map };
  return map;
}
export const clearRecvMethods = () => { cache = null; };
/** طرق استلام خدمة (فاضية = كل الطرق) */
export async function recvMethodsOf(serviceId: string) { return (await recvMethodsMap()).get(serviceId) ?? []; }
