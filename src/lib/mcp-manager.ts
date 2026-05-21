/**
 * MCP (Model Context Protocol) 管理器
 *
 * 设计要点：
 * - 启动时按需懒连接 mcp.json 中配置的所有服务器
 * - 支持 stdio / sse / streamable-http 三种传输
 * - 连接出错不阻塞主流程，仅打印日志并记录状态
 * - 工具用 AI SDK v6 的 dynamicTool 包装（类型为 'dynamic-tool'）
 * - 工具命名: `<serverName>__<toolName>` 避免不同服务器命名冲突
 * - 提供 getServerStatuses() 给前端状态面板使用
 */

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { SSEClientTransport } from "@modelcontextprotocol/sdk/client/sse.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { dynamicTool, jsonSchema, type ToolSet } from "ai";
import fs from "fs";
import path from "path";

/* -------------------------------------------------------------------------- */
/* 配置类型                                                                    */
/* -------------------------------------------------------------------------- */

/** 标准输入输出（本地子进程）*/
interface StdioServerConfig {
  transport?: "stdio";
  type?: "stdio";
  command: string;
  args?: string[];
  env?: Record<string, string>;
  disabled?: boolean;
}

/** Server-Sent Events（已被 streamable-http 取代，但保留兼容）*/
interface SSEServerConfig {
  transport: "sse";
  type?: "sse";
  url: string;
  headers?: Record<string, string>;
  disabled?: boolean;
}

/** Streamable HTTP（推荐的远程传输方式）*/
interface HTTPServerConfig {
  transport: "http" | "streamable-http";
  type?: "http" | "streamable-http";
  url: string;
  headers?: Record<string, string>;
  disabled?: boolean;
}

type ServerConfig = StdioServerConfig | SSEServerConfig | HTTPServerConfig;

interface McpConfig {
  mcpServers: Record<string, ServerConfig>;
}

/* -------------------------------------------------------------------------- */
/* 内部状态                                                                    */
/* -------------------------------------------------------------------------- */

type AnyTransport =
  | StdioClientTransport
  | SSEClientTransport
  | StreamableHTTPClientTransport;

interface ConnectedServer {
  client: Client;
  transport: AnyTransport;
  toolNames: string[];
}

/** 单个服务器的连接状态（暴露给前端用）*/
export interface McpServerStatus {
  name: string;
  /** 配置中的传输类型（stdio / sse / http）*/
  transport: string;
  /** 是否在配置中被显式禁用 */
  disabled: boolean;
  /** 当前连接状态 */
  status: "connected" | "error" | "disabled" | "not-connected";
  /** 错误信息（status === 'error' 时存在）*/
  error?: string;
  /** 该服务器暴露的工具名列表（已经带 server__ 前缀）*/
  tools: { name: string; description?: string }[];
}

const connections = new Map<string, ConnectedServer>();
const lastErrors = new Map<string, string>();

/* -------------------------------------------------------------------------- */
/* 配置加载                                                                    */
/* -------------------------------------------------------------------------- */

function loadConfig(): McpConfig {
  const configPath = process.env.MCP_CONFIG_PATH || "./mcp.json";
  const resolved = path.resolve(configPath);
  if (!fs.existsSync(resolved)) {
    console.warn(`⚠️ MCP 配置文件不存在: ${resolved}`);
    return { mcpServers: {} };
  }
  try {
    const raw = fs.readFileSync(resolved, "utf-8");
    const parsed = JSON.parse(raw) as McpConfig;
    if (!parsed.mcpServers || typeof parsed.mcpServers !== "object") {
      console.warn("⚠️ MCP 配置缺少 mcpServers 字段");
      return { mcpServers: {} };
    }
    return parsed;
  } catch (err) {
    console.error(`❌ 解析 MCP 配置失败:`, err);
    return { mcpServers: {} };
  }
}

function detectTransportKind(config: ServerConfig): "stdio" | "sse" | "http" {
  const raw = config.transport || config.type || "stdio";
  if (raw === "sse") return "sse";
  if (raw === "http" || raw === "streamable-http") return "http";
  return "stdio";
}

/* -------------------------------------------------------------------------- */
/* 连接建立                                                                    */
/* -------------------------------------------------------------------------- */

async function createTransport(
  name: string,
  config: ServerConfig
): Promise<AnyTransport> {
  const kind = detectTransportKind(config);

  if (kind === "stdio") {
    const c = config as StdioServerConfig;
    if (!c.command) {
      throw new Error(`stdio 服务器 "${name}" 缺少 command 字段`);
    }
    return new StdioClientTransport({
      command: c.command,
      args: c.args ?? [],
      // 合并 process.env 以让子进程能找到系统命令；过滤掉 undefined
      env: {
        ...(Object.fromEntries(
          Object.entries(process.env).filter(([, v]) => v !== undefined)
        ) as Record<string, string>),
        ...(c.env ?? {}),
      },
    });
  }

  if (kind === "sse") {
    const c = config as SSEServerConfig;
    if (!c.url) throw new Error(`sse 服务器 "${name}" 缺少 url 字段`);
    return new SSEClientTransport(new URL(c.url), {
      requestInit: c.headers ? { headers: c.headers } : undefined,
    });
  }

  // streamable-http
  const c = config as HTTPServerConfig;
  if (!c.url) throw new Error(`http 服务器 "${name}" 缺少 url 字段`);
  return new StreamableHTTPClientTransport(new URL(c.url), {
    requestInit: c.headers ? { headers: c.headers } : undefined,
  });
}

async function getConnection(
  name: string,
  config: ServerConfig
): Promise<ConnectedServer> {
  const existing = connections.get(name);
  if (existing) return existing;

  console.log(`🔄 正在连接 MCP 服务器 "${name}"（${detectTransportKind(config)}）...`);
  const transport = await createTransport(name, config);

  const client = new Client({
    name: `next-chat-skills-${name}`,
    version: "1.0.0",
  });

  await client.connect(transport);

  const conn: ConnectedServer = { client, transport, toolNames: [] };
  connections.set(name, conn);
  lastErrors.delete(name);
  console.log(`✅ MCP 服务器 "${name}" 连接成功`);
  return conn;
}

/* -------------------------------------------------------------------------- */
/* 公开接口                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 加载所有 MCP 服务器并返回工具集合
 *
 * 返回的工具会用 dynamicTool 包装，工具名格式: `<serverName>__<toolName>`
 * 失败的服务器会被跳过，不影响其他服务器
 */
export async function getMcpTools(): Promise<ToolSet> {
  const config = loadConfig();
  const servers = Object.entries(config.mcpServers);
  if (servers.length === 0) return {};

  const tools: ToolSet = {};

  // 并行连接所有服务器，单个失败不阻塞其他
  await Promise.all(
    servers.map(async ([serverName, serverConfig]) => {
      // 跳过禁用的
      if (serverConfig.disabled) {
        console.log(`⏸️ MCP 服务器 "${serverName}" 已禁用，跳过`);
        return;
      }

      let conn: ConnectedServer;
      try {
        conn = await getConnection(serverName, serverConfig);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`❌ 连接 MCP 服务器 "${serverName}" 失败:`, msg);
        lastErrors.set(serverName, msg);
        return;
      }

      // 列出该服务器的所有工具
      let toolList;
      try {
        toolList = await conn.client.listTools();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error(`❌ 列出 MCP 服务器 "${serverName}" 工具失败:`, msg);
        lastErrors.set(serverName, msg);
        // 移除坏连接，下次重试
        try {
          await conn.client.close();
        } catch {
          /* ignore */
        }
        connections.delete(serverName);
        return;
      }

      conn.toolNames = [];
      for (const t of toolList.tools) {
        const toolKey = `${serverName}__${t.name}`;
        conn.toolNames.push(toolKey);

        // 用 dynamicTool 包装：工具描述、入参 schema、执行函数都来自 MCP 服务器
        tools[toolKey] = dynamicTool({
          description: t.description || t.name,
          // jsonSchema 把 MCP 返回的 JSON Schema 转成 AI SDK 可识别的 schema
          inputSchema: jsonSchema(
            (t.inputSchema as Parameters<typeof jsonSchema>[0]) || {
              type: "object",
              properties: {},
            }
          ),
          execute: async (args: unknown) => {
            try {
              const result = await conn.client.callTool({
                name: t.name,
                arguments: (args ?? {}) as Record<string, unknown>,
              });

              // MCP 的 content 是数组，提取所有 text 部分拼接返回
              if (Array.isArray(result.content)) {
                const texts = result.content
                  .filter(
                    (c: { type: string }) =>
                      c.type === "text" &&
                      typeof (c as { text?: unknown }).text === "string"
                  )
                  .map((c: { text?: string }) => c.text!);
                if (texts.length > 0) return texts.join("\n");
              }
              // 非 text 内容降级为 JSON
              return JSON.stringify(result.content);
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              console.error(
                `❌ MCP 工具 "${toolKey}" 调用失败:`,
                msg
              );
              return `工具调用失败: ${msg}`;
            }
          },
        });
      }

      console.log(
        `📦 MCP 服务器 "${serverName}" 注册了 ${toolList.tools.length} 个工具`
      );
    })
  );

  return tools;
}

/**
 * 获取所有 MCP 服务器的状态，供前端展示用
 *
 * 会触发懒连接（如果尚未连接）以验证可达性
 */
export async function getServerStatuses(): Promise<McpServerStatus[]> {
  const config = loadConfig();
  const result: McpServerStatus[] = [];

  for (const [name, serverConfig] of Object.entries(config.mcpServers)) {
    const transport = detectTransportKind(serverConfig);
    const disabled = !!serverConfig.disabled;

    if (disabled) {
      result.push({
        name,
        transport,
        disabled: true,
        status: "disabled",
        tools: [],
      });
      continue;
    }

    // 已经连接：直接查工具列表
    const conn = connections.get(name);
    if (conn) {
      try {
        const list = await conn.client.listTools();
        result.push({
          name,
          transport,
          disabled: false,
          status: "connected",
          tools: list.tools.map((t) => ({
            name: `${name}__${t.name}`,
            description: t.description,
          })),
        });
        continue;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        lastErrors.set(name, msg);
        connections.delete(name);
      }
    }

    // 未连接 / 连接失败：尝试连接以反映真实状态
    try {
      const newConn = await getConnection(name, serverConfig);
      const list = await newConn.client.listTools();
      result.push({
        name,
        transport,
        disabled: false,
        status: "connected",
        tools: list.tools.map((t) => ({
          name: `${name}__${t.name}`,
          description: t.description,
        })),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      result.push({
        name,
        transport,
        disabled: false,
        status: "error",
        error: lastErrors.get(name) || msg,
        tools: [],
      });
    }
  }

  return result;
}

/**
 * 主动断开所有连接（用于配置重载或服务关闭）
 */
export async function closeMcpConnections() {
  for (const [name, conn] of connections) {
    try {
      await conn.client.close();
    } catch {
      // ignore
    }
    connections.delete(name);
  }
  lastErrors.clear();
}

/**
 * 重新加载配置：关掉所有现有连接，下次调用时会重连
 */
export async function reloadMcpConnections() {
  await closeMcpConnections();
}
