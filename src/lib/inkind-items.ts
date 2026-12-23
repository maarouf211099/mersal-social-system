import "server-only";
import { prisma } from "./prisma";

/** أصناف شائعة للعيني (اقتراحات في خانة «الصنف المطلوب») + أكتر الأصناف اللي اتسجلت فعلًا */
const COMMON = ["مرتبة", "سرير", "سرير ومرتبة", "ثلاجة", "غسالة", "بوتاجاز", "سخان", "تليفزيون", "مروحة", "دولاب", "كنبة", "ترابيزة", "كراسي", "بطاطين", "مفروشات", "شنطة رمضان", "كرتونة مواد غذائية", "كرسي متحرك", "لابتوب", "موبايل"];
let cache: { at: number; v: string[] } | null = null;

export async function inkindItemNames(): Promise<string[]> {
  if (cache && Date.now() - cache.at < 10 * 60_000) return cache.v;
  const used = await prisma.$queryRaw<{ item: string }[]>`
    SELECT btrim(item) AS item FROM "InKindItem" WHERE length(btrim(item)) BETWEEN 2 AND 40
    GROUP BY btrim(item) ORDER BY count(*) DESC LIMIT 60`.catch(() => []);
  const v = [...new Set([...COMMON, ...used.map((r) => r.item)])];
  cache = { at: Date.now(), v };
  return v;
}
