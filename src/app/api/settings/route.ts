import { NextResponse } from "next/server";
import { getStorage } from "@/lib/db";
import { resolveSettings } from "@/lib/settings-resolver";

/**
 * GET /api/settings (legacy, no auth)
 *
 * 沿用与 /api/db/settings 相同的合并优先级：env > db > default
 */
export async function GET() {
  try {
    const storage = await getStorage();
    const dbSettings = await storage.getSettings();
    return NextResponse.json(resolveSettings(dbSettings));
  } catch {
    return NextResponse.json(resolveSettings(null));
  }
}
