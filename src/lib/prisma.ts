import "server-only";
import { PrismaClient } from "@prisma/client";

const g = globalThis as unknown as { prisma?: PrismaClient };
// العمليات الجماعية (إرسال دفعة كاملة، تجديد كل القائمة…) ممكن تاخد أكتر من 5 ثواني (الافتراضي) على السيرفر
export const prisma = g.prisma ?? new PrismaClient({ transactionOptions: { maxWait: 15_000, timeout: 120_000 } });
if (process.env.NODE_ENV !== "production") g.prisma = prisma;
