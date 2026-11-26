import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/db";

/**
 * Internal control-center overview (read-only).
 *
 *   GET /api/internal/admin/overview
 *
 * Aggregated by the admin control-center, not by end users, so it is guarded
 * by a shared service token (`x-cc-service-token`) instead of a user session.
 * There are no orders in this schema; the overview reports the closest
 * equivalents: customer accounts (`User`) and saved kit designs (`SavedKit`).
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SLUG = "zenex-custom";
const HOUR_MS = 60 * 60 * 1000;
// Hong Kong is UTC+8 year-round (no DST).
const HK_OFFSET_MS = 8 * HOUR_MS;

/** UTC instant of 00:00 today in Asia/Hong_Kong. */
function startOfTodayHK(now: Date): Date {
  const hk = new Date(now.getTime() + HK_OFFSET_MS);
  const midnightUtc = Date.UTC(
    hk.getUTCFullYear(),
    hk.getUTCMonth(),
    hk.getUTCDate(),
  );
  return new Date(midnightUtc - HK_OFFSET_MS);
}

/** Constant-time compare of the service token header against the env value. */
function isAuthorized(request: Request): boolean {
  const expected = process.env.CC_SERVICE_TOKEN;
  if (!expected) return false;

  const provided = request.headers.get("x-cc-service-token");
  if (!provided) return false;

  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  // timingSafeEqual throws on length mismatch, so pre-check it.
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function GET(request: Request) {
  if (!isAuthorized(request)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const now = new Date();
    const startOfDay = startOfTodayHK(now);

    const [
      newCustomersToday,
      newKitsToday,
      totalCustomers,
      totalKits,
      unpublishedKits,
    ] = await Promise.all([
      prisma.user.count({ where: { createdAt: { gte: startOfDay } } }),
      prisma.savedKit.count({ where: { createdAt: { gte: startOfDay } } }),
      prisma.user.count(),
      prisma.savedKit.count(),
      prisma.savedKit.count({ where: { published: false } }),
    ]);

    return NextResponse.json({
      slug: SLUG,
      generatedAt: now.toISOString(),
      metrics: [
        {
          key: "new_customers_today",
          label: "今日新客",
          value: newCustomersToday,
        },
        { key: "new_kits_today", label: "今日新設計", value: newKitsToday },
        { key: "total_customers", label: "客戶總數", value: totalCustomers },
        { key: "total_kits", label: "設計總數", value: totalKits },
      ],
      pending: [
        {
          id: "unpublished_kits",
          title: "未發佈設計",
          count: unpublishedKits,
          severity: "info",
        },
      ],
    });
  } catch (error) {
    console.error("[api:internal/admin/overview] GET failed:", error);
    return NextResponse.json({ error: "overview_failed" }, { status: 500 });
  }
}
