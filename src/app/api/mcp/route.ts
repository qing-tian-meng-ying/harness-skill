import { NextResponse } from "next/server";
import { getServerStatuses, reloadMcpConnections } from "@/lib/mcp-manager";

/**
 * GET /api/mcp
 *
 * 返回所有已配置 MCP 服务器的连接状态、传输类型、暴露的工具列表
 */
export async function GET() {
  try {
    const servers = await getServerStatuses();
    return NextResponse.json({ servers });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}

/**
 * POST /api/mcp
 *
 * 重新加载 MCP 连接：关掉所有现有连接，下次需要时会重连
 * 用于配置文件改动后重连
 */
export async function POST() {
  try {
    await reloadMcpConnections();
    const servers = await getServerStatuses();
    return NextResponse.json({ ok: true, servers });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 500 }
    );
  }
}
