import { NextRequest, NextResponse } from "next/server";
import { getStorage } from "@/lib/db";
import { resolveSettings, ensureEnvModelInList } from "@/lib/settings-resolver";

/**
 * GET /api/models
 *
 * 调用上游 OpenAI 兼容接口列出所有可用模型。
 * 优先使用 query 参数（前端实时调试用），否则用 resolveSettings：env > db > default
 */
export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const qKey = url.searchParams.get("apiKey");
  const qBase = url.searchParams.get("baseUrl");

  let apiKey = qKey || "";
  let baseURL = qBase || "";

  if (!apiKey || !baseURL) {
    let dbSettings = null;
    try {
      const storage = await getStorage();
      dbSettings = await storage.getSettings();
    } catch {
      // ignore - resolveSettings will fall back to env/default
    }
    const resolved = resolveSettings(dbSettings);
    if (!apiKey) apiKey = resolved.openaiApiKey;
    if (!baseURL) baseURL = resolved.openaiBaseUrl;
  }

  if (!apiKey) {
    return NextResponse.json(
      { error: "No API key configured", models: [] },
      { status: 400 }
    );
  }

  // Normalize: remove trailing slash
  const base = baseURL.replace(/\/+$/, "");
  const modelsUrl = `${base}/models`;

  try {
    const res = await fetch(modelsUrl, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      return NextResponse.json(
        { error: `Models API returned ${res.status}`, models: [] },
        { status: 502 }
      );
    }

    const data = await res.json();
    // OpenAI-compatible: { data: [{ id: "..." }] }
    const models: string[] = (data.data || [])
      .map((m: { id: string }) => m.id)
      .filter(Boolean)
      .sort();

    // 即使上游不返回，把 .env.local 的模型加进去并放最前
    return NextResponse.json({ models: ensureEnvModelInList(models) });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to fetch models";
    // 上游失败时也至少返回 env 模型，让用户能选
    const fallback = ensureEnvModelInList([]);
    return NextResponse.json(
      { error: message, models: fallback },
      { status: fallback.length > 0 ? 200 : 502 }
    );
  }
}
