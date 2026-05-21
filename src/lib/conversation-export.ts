/**
 * 会话导出工具
 *
 * 将一个 Conversation 对象（包含完整消息列表）转换为 Markdown 文本，
 * 并提供浏览器端下载能力。
 *
 * 设计说明：
 * - 纯函数：只负责格式化与下载，不涉及网络/状态
 * - 输出尽可能保留所有有用信息：消息、附件、技能调用、生成文件、工具调用
 * - 对内部消息（isAutomatic）使用单独的标签标记，便于阅读但保留完整记录
 */

import type {
  Conversation,
  Message,
  SkillInvocation,
  TerminalData,
  TerminalLine,
  DepsData,
  FilesData,
  ReferenceData,
  SubagentData,
  Attachment,
  ToolCallData,
  FileBlockData,
} from "@/types";

/* -------------------------------------------------------------------------- */
/* 工具函数                                                                    */
/* -------------------------------------------------------------------------- */

/** 格式化时间戳为本地可读字符串 */
function formatTime(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** 仅保留时间部分（HH:mm:ss），用于消息标题 */
function formatTimeOnly(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** 计算字符串中最长连续反引号数量，用于安全包裹任意内容 */
function maxConsecutiveBackticks(str: string): number {
  let max = 0;
  let cur = 0;
  for (const ch of str) {
    if (ch === "`") {
      cur++;
      if (cur > max) max = cur;
    } else {
      cur = 0;
    }
  }
  return max;
}

/** 用足够多的反引号包裹代码，避免与内部反引号冲突 */
function wrapCodeBlock(content: string, lang = ""): string {
  const fenceLen = Math.max(3, maxConsecutiveBackticks(content) + 1);
  const fence = "`".repeat(fenceLen);
  return `${fence}${lang}\n${content}\n${fence}`;
}

/** 安全的文件名：去除/替换文件系统不支持的字符 */
function sanitizeFilename(name: string): string {
  return name
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/\s+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 120) || "conversation";
}

/* -------------------------------------------------------------------------- */
/* 各种内容块的格式化                                                          */
/* -------------------------------------------------------------------------- */

/** 附件列表 */
function formatAttachments(attachments: Attachment[]): string {
  const lines: string[] = ["**附件**:"];
  for (const att of attachments) {
    const icon = att.type === "image" ? "🖼️" : "📄";
    lines.push(`- ${icon} \`${att.name}\``);
    // 文档类附件如果有提取出的文本，附在后面（截断过长内容）
    if (att.type === "document" && att.text) {
      const preview = att.text.length > 2000
        ? att.text.slice(0, 2000) + "\n... (内容已截断)"
        : att.text;
      lines.push("", wrapCodeBlock(preview), "");
    }
  }
  return lines.join("\n");
}

/** 终端输出行 → markdown */
function formatTerminalLines(lines: TerminalLine[]): string {
  if (lines.length === 0) return "_（无输出）_";
  const text = lines.map((l) => l.text).join("\n");
  return wrapCodeBlock(text, "shell");
}

/** 脚本/命令型技能调用 */
function formatScriptInvocation(inv: SkillInvocation): string {
  const data = inv.data as TerminalData;
  const out: string[] = [];

  // 命令行
  if (inv.scriptPath) {
    const argsStr = (inv.args || []).map((a) => (a.includes(" ") ? `"${a}"` : a)).join(" ");
    out.push(`**脚本**: \`${inv.scriptPath}${argsStr ? " " + argsStr : ""}\``);
  } else if (inv.command) {
    out.push(`**命令**: \`${inv.command}\``);
  }

  // stdin
  if (inv.stdin) {
    out.push("", "**输入 (stdin)**:", wrapCodeBlock(inv.stdin));
  }

  // 退出码 / 耗时
  const meta: string[] = [];
  if (typeof data.exitCode === "number") meta.push(`退出码 \`${data.exitCode}\``);
  if (typeof data.duration === "number") meta.push(`耗时 \`${data.duration}ms\``);
  if (meta.length > 0) out.push("", meta.join(" · "));

  // 输出
  out.push("", "**输出**:", formatTerminalLines(data.lines || []));
  return out.join("\n");
}

/** 依赖安装型技能调用 */
function formatDepsInvocation(data: DepsData): string {
  const out: string[] = [`**包管理器**: \`${data.manager}\``, "", "| 包名 | 版本 | 状态 |", "| --- | --- | --- |"];
  for (const p of data.packages) {
    out.push(`| \`${p.name}\` | \`${p.version}\` | ${p.status} |`);
  }
  return out.join("\n");
}

/** 文件型技能调用 */
function formatFilesInvocation(data: FilesData): string {
  const out: string[] = ["**涉及文件**:"];
  for (const f of data.files) {
    const tag = f.tag ? ` *(${f.tag})*` : "";
    out.push(`- \`${f.path}\`${tag}`);
  }
  if (data.diffs && data.diffs.length > 0) {
    out.push("", "**变更**:");
    for (const diff of data.diffs) {
      out.push(`- \`${diff.filePath}\` (+${diff.additions} / -${diff.deletions})`);
    }
  }
  return out.join("\n");
}

/** 引用加载型技能调用 */
function formatReferenceInvocation(data: ReferenceData): string {
  const out: string[] = [`**引用文件**: \`${data.filename}\``];
  if (data.content) {
    out.push("", wrapCodeBlock(data.content));
  }
  return out.join("\n");
}

/** 子代理调用 */
function formatSubagentInvocation(data: SubagentData): string {
  const out: string[] = ["**子代理提示**:", "", wrapCodeBlock(data.prompt)];
  if (data.images && data.images.length > 0) {
    out.push("", `**图片数量**: ${data.images.length}`);
  }
  if (data.result) {
    out.push("", "**结果**:", "", wrapCodeBlock(data.result));
  }
  return out.join("\n");
}

/** 状态图标 */
function statusIcon(status: SkillInvocation["status"]): string {
  switch (status) {
    case "success": return "✅";
    case "error": return "❌";
    case "running": return "🔄";
    default: return "•";
  }
}

/** 单个技能调用 */
function formatSkillInvocation(inv: SkillInvocation): string {
  const out: string[] = [];
  out.push(`### 🔧 技能调用: \`${inv.skillName}\``, "");
  out.push(`**状态**: ${statusIcon(inv.status)} ${inv.status}`);
  out.push("");

  switch (inv.type) {
    case "script":
      out.push(formatScriptInvocation(inv));
      break;
    case "deps":
      out.push(formatDepsInvocation(inv.data as DepsData));
      break;
    case "files":
      out.push(formatFilesInvocation(inv.data as FilesData));
      break;
    case "reference":
      out.push(formatReferenceInvocation(inv.data as ReferenceData));
      break;
    case "subagent":
      out.push(formatSubagentInvocation(inv.data as SubagentData));
      break;
  }

  return out.join("\n");
}

/** 生成的文件块 */
function formatFileBlock(block: FileBlockData): string {
  return [
    `#### 📄 \`${block.filePath}\``,
    "",
    wrapCodeBlock(block.content, block.lang || ""),
  ].join("\n");
}

/** 工具调用（AI SDK tool-invocation） */
function formatToolCall(tc: ToolCallData): string {
  const out: string[] = [`### 🛠️ 工具调用: \`${tc.toolName}\``, "", `**状态**: \`${tc.state}\``];
  if (tc.args && Object.keys(tc.args).length > 0) {
    out.push("", "**参数**:", wrapCodeBlock(JSON.stringify(tc.args, null, 2), "json"));
  }
  if (tc.result !== undefined) {
    const resultStr = typeof tc.result === "string"
      ? tc.result
      : JSON.stringify(tc.result, null, 2);
    out.push("", "**结果**:", wrapCodeBlock(resultStr, typeof tc.result === "string" ? "" : "json"));
  }
  return out.join("\n");
}

/* -------------------------------------------------------------------------- */
/* 主函数：消息 → markdown                                                     */
/* -------------------------------------------------------------------------- */

function formatMessage(msg: Message): string {
  // 角色标题
  let header: string;
  if (msg.role === "user") {
    header = msg.isAutomatic
      ? `## 🔄 内部消息 · ${formatTimeOnly(msg.timestamp)}`
      : `## 👤 用户 · ${formatTimeOnly(msg.timestamp)}`;
  } else {
    header = `## 🤖 助手 · ${formatTimeOnly(msg.timestamp)}`;
  }

  const sections: string[] = [header, ""];

  // 正文
  if (msg.content && msg.content.trim()) {
    sections.push(msg.content.trim(), "");
  }

  // 附件
  if (msg.attachments && msg.attachments.length > 0) {
    sections.push(formatAttachments(msg.attachments), "");
  }

  // 工具调用
  if (msg.toolCalls && msg.toolCalls.length > 0) {
    for (const tc of msg.toolCalls) {
      sections.push(formatToolCall(tc), "");
    }
  }

  // 技能调用
  if (msg.skillInvocations && msg.skillInvocations.length > 0) {
    for (const inv of msg.skillInvocations) {
      sections.push(formatSkillInvocation(inv), "");
    }
  }

  // 生成的文件
  if (msg.fileBlocks && msg.fileBlocks.length > 0) {
    sections.push("### 📁 生成文件", "");
    for (const block of msg.fileBlocks) {
      sections.push(formatFileBlock(block), "");
    }
  }

  return sections.join("\n").trimEnd();
}

/* -------------------------------------------------------------------------- */
/* 公开 API                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * 把一个 Conversation 对象转换为 Markdown 文本
 *
 * @param conv 完整的会话对象（messages 必须已加载完整）
 * @returns markdown 字符串
 */
export function conversationToMarkdown(conv: Conversation): string {
  const parts: string[] = [];

  // 标题
  parts.push(`# ${conv.title || "未命名会话"}`, "");

  // 元信息
  const meta: string[] = [
    `> **创建时间**: ${formatTime(conv.createdAt)}`,
    `> **更新时间**: ${formatTime(conv.updatedAt)}`,
    `> **消息数**: ${conv.messages.length}`,
  ];
  if (conv.tokenUsage && (conv.tokenUsage.input > 0 || conv.tokenUsage.output > 0)) {
    meta.push(
      `> **Token 消耗**: 输入 ${conv.tokenUsage.input.toLocaleString()} / 输出 ${conv.tokenUsage.output.toLocaleString()}`
    );
  }
  parts.push(meta.join("  \n"), "");

  parts.push("---", "");

  // 消息
  if (conv.messages.length === 0) {
    parts.push("_（暂无消息）_", "");
  } else {
    for (let i = 0; i < conv.messages.length; i++) {
      parts.push(formatMessage(conv.messages[i]));
      // 消息之间用分隔线
      if (i < conv.messages.length - 1) {
        parts.push("", "---", "");
      }
    }
  }

  // 末尾换行
  parts.push("");

  return parts.join("\n");
}

/**
 * 在浏览器端触发 markdown 文件下载
 *
 * @param conv 会话对象
 * @param filenameHint 可选，自定义文件名前缀（默认使用会话标题）
 */
export function downloadConversationAsMarkdown(conv: Conversation, filenameHint?: string): void {
  if (typeof window === "undefined") return;

  const markdown = conversationToMarkdown(conv);
  const baseName = sanitizeFilename(filenameHint || conv.title || "conversation");
  // 文件名带日期，便于多次导出区分
  const stamp = new Date(conv.updatedAt).toISOString().slice(0, 10);
  const filename = `${baseName}-${stamp}.md`;

  const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  // 异步释放，避免某些浏览器在点击时立即取消下载
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
