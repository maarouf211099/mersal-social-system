import "server-only";
import { prisma } from "./prisma";
import { cleanRefundCfg, type RefundCfg } from "./refund-cfg";

export const REFUND_CFG_KEY = "refund_cfg";
export async function getRefundCfg(): Promise<RefundCfg> {
  const row = await prisma.setting.findUnique({ where: { key: REFUND_CFG_KEY } });
  return cleanRefundCfg(row?.value);
}
