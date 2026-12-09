import "server-only";
import { prisma } from "./prisma";

export type Policy = "carry" | "extend" | "drop";
export type Settings = {
  renewLead: number; confirmDays: number; followDays: number; actionDays: number; taskDays: number;
  policy: Policy; assign: { confirm: string; follow: string; action: string };
  /** العيني: مدة التخصيص قبل التحويل التلقائي للشراء (أيام) + أنواع الخدمات العينية */
  inkindDays: number; inkindCats: string[];
};
export const DEFAULT_SETTINGS: Settings = {
  renewLead: 2, confirmDays: 3, followDays: 3, actionDays: 5, taskDays: 3, policy: "carry",
  assign: { confirm: "", follow: "", action: "" },
  inkindDays: 40, inkindCats: ["ثلاجات", "غسالات", "أثاث", "مراتب", "أجهزة كهربائية", "شنط رمضان", "كراتين مواد غذائية", "أخرى"],
};

export async function getSettings(): Promise<Settings> {
  const row = await prisma.setting.findUnique({ where: { key: "main" } });
  const v = (row?.value ?? {}) as Partial<Settings>;
  const cats = Array.isArray(v.inkindCats) && v.inkindCats.length ? v.inkindCats : DEFAULT_SETTINGS.inkindCats;
  return { ...DEFAULT_SETTINGS, ...v, assign: { ...DEFAULT_SETTINGS.assign, ...(v.assign ?? {}) }, inkindCats: cats.includes("أخرى") ? cats : [...cats, "أخرى"] };
}
