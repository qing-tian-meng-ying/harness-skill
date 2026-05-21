"use client";

import { useState, useEffect, useCallback } from "react";
import { useApp } from "@/providers/AppProvider";
import type { Settings } from "@/types";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { RefreshCw, CheckCircle2, XCircle, MinusCircle, ChevronDown, ChevronRight, Plug } from "lucide-react";
import { cn } from "@/lib/utils";

interface SettingsDialogProps {
  open: boolean;
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/* MCP 状态面板                                                                */
/* -------------------------------------------------------------------------- */

interface McpServer {
  name: string;
  transport: string;
  disabled: boolean;
  status: "connected" | "error" | "disabled" | "not-connected";
  error?: string;
  tools: { name: string; description?: string }[];
}

function StatusBadge({ status }: { status: McpServer["status"] }) {
  if (status === "connected") {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded bg-accent-green-dim text-accent-green font-medium">
        <CheckCircle2 className="w-3 h-3" />
        已连接
      </span>
    );
  }
  if (status === "error") {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded bg-accent-red/20 text-accent-red font-medium">
        <XCircle className="w-3 h-3" />
        连接失败
      </span>
    );
  }
  if (status === "disabled") {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded bg-bg-glass text-text-muted font-medium">
        <MinusCircle className="w-3 h-3" />
        已禁用
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] px-1.5 py-0.5 rounded bg-bg-glass text-text-muted font-medium">
      未连接
    </span>
  );
}

function McpServerRow({ server }: { server: McpServer }) {
  const [expanded, setExpanded] = useState(false);
  const hasTools = server.tools.length > 0;
  const canExpand = hasTools || !!server.error;

  return (
    <div className="border border-border-glass rounded-lg overflow-hidden">
      <button
        onClick={() => canExpand && setExpanded(!expanded)}
        disabled={!canExpand}
        className={cn(
          "w-full flex items-center gap-2 px-3 py-2 text-left",
          canExpand ? "cursor-pointer hover:bg-bg-glass" : "cursor-default"
        )}
      >
        {canExpand ? (
          expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-text-muted shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-text-muted shrink-0" />
          )
        ) : (
          <div className="w-3.5 h-3.5 shrink-0" />
        )}
        <Plug className="w-3.5 h-3.5 text-text-muted shrink-0" />
        <span className="font-mono text-sm text-text-primary truncate flex-1">
          {server.name}
        </span>
        <span className="text-[11px] text-text-muted font-mono">{server.transport}</span>
        <StatusBadge status={server.status} />
        {hasTools && (
          <span className="text-[11px] text-text-muted">
            {server.tools.length} 个工具
          </span>
        )}
      </button>

      {expanded && (
        <div className="border-t border-border-glass bg-bg-card px-3 py-2 space-y-2">
          {server.error && (
            <div className="text-xs text-accent-red font-mono whitespace-pre-wrap break-words">
              {server.error}
            </div>
          )}
          {hasTools && (
            <div className="space-y-1">
              {server.tools.map((t) => (
                <div key={t.name} className="text-xs">
                  <code className="text-accent-blue bg-bg-glass px-1.5 py-0.5 rounded text-[11px]">
                    {t.name}
                  </code>
                  {t.description && (
                    <span className="ml-2 text-text-muted">{t.description}</span>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function McpPanel() {
  const [servers, setServers] = useState<McpServer[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchStatus = useCallback(async (reload = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/mcp", { method: reload ? "POST" : "GET" });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to load MCP status");
        return;
      }
      setServers(data.servers || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus(false);
  }, [fetchStatus]);

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <label className="block text-xs font-medium text-text-secondary">
          MCP 服务器
        </label>
        <button
          onClick={() => fetchStatus(true)}
          disabled={loading}
          className="inline-flex items-center gap-1 text-[11px] text-text-muted hover:text-accent-blue transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          title="重新连接所有 MCP 服务器"
        >
          <RefreshCw className={cn("w-3 h-3", loading && "animate-spin")} />
          重新连接
        </button>
      </div>

      {error && (
        <div className="text-xs text-accent-red px-3 py-2 rounded-lg border border-accent-red/30 bg-accent-red/10">
          {error}
        </div>
      )}

      {servers === null && !error ? (
        <div className="text-xs text-text-muted py-2">加载中...</div>
      ) : servers && servers.length === 0 ? (
        <div className="text-xs text-text-muted py-2">
          mcp.json 中未配置任何服务器
        </div>
      ) : (
        <div className="space-y-1.5">
          {servers?.map((s) => (
            <McpServerRow key={s.name} server={s} />
          ))}
        </div>
      )}

      <p className="text-[11px] text-text-muted">
        在项目根目录的 <code className="text-accent-blue bg-bg-glass px-1 py-0.5 rounded">mcp.json</code> 中编辑配置，然后点击重新连接
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 主对话框                                                                    */
/* -------------------------------------------------------------------------- */

export function SettingsDialog({ open, onClose }: SettingsDialogProps) {
  const { settings, setSettings } = useApp();
  const [form, setForm] = useState<Settings>({ ...settings });
  // 记录哪些字段被 .env.local 锁定。锁定后输入框只读 + 提示
  const [locks, setLocks] = useState<{
    openaiApiKey: boolean;
    openaiBaseUrl: boolean;
    skillsDir: boolean;
  }>({ openaiApiKey: false, openaiBaseUrl: false, skillsDir: false });

  // Re-sync form state from context whenever the dialog opens
  // 这里需要在 open 变 true 时重置表单，是合法的外部同步场景
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (open) setForm({ ...settings });
  }, [open, settings]);

  // 打开对话框时再去拉一次 _locks（这个字段不在 AppProvider 的 settings 里）
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetch("/api/db/settings")
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (data?._locks) {
          setLocks({
            openaiApiKey: !!data._locks.openaiApiKey,
            openaiBaseUrl: !!data._locks.openaiBaseUrl,
            skillsDir: !!data._locks.skillsDir,
          });
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open]);

  const handleSave = () => {
    setSettings(form);
    onClose();
  };

  const update = (key: keyof Settings, value: string) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="bg-bg-secondary border-border-glass text-text-primary max-w-md max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="font-heading text-lg">设置</DialogTitle>
        </DialogHeader>

        <div className="space-y-4 mt-2">
          <Field
            label="OpenAI API Key"
            value={form.openaiApiKey}
            onChange={(v) => update("openaiApiKey", v)}
            placeholder="sk-..."
            type="password"
            locked={locks.openaiApiKey}
          />
          <Field
            label="API Base URL"
            value={form.openaiBaseUrl}
            onChange={(v) => update("openaiBaseUrl", v)}
            placeholder="https://api.openai.com/v1"
            locked={locks.openaiBaseUrl}
          />
          <Field
            label="Model（默认值，可在底部模型选择处临时切换）"
            value={form.model}
            onChange={(v) => update("model", v)}
            placeholder="gpt-4o"
          />
          <Field
            label="Skills Directory"
            value={form.skillsDir}
            onChange={(v) => update("skillsDir", v)}
            placeholder="~/.claude/skills"
            locked={locks.skillsDir}
          />

          <div className="h-px bg-border-glass" />

          <McpPanel />
        </div>

        <div className="flex justify-end gap-2 mt-4">
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm rounded-lg border border-border-glass text-text-secondary hover:bg-bg-glass transition-colors cursor-pointer"
          >
            取消
          </button>
          <button
            onClick={handleSave}
            className="px-4 py-2 text-sm rounded-lg bg-accent-green text-white font-medium hover:bg-green-600 transition-colors cursor-pointer"
          >
            保存
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  locked = false,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  type?: string;
  locked?: boolean;
}) {
  return (
    <div>
      <label className="flex items-center justify-between text-xs font-medium text-text-secondary mb-1.5">
        <span>{label}</span>
        {locked && (
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-bg-glass text-text-muted font-mono">
            来自 .env.local
          </span>
        )}
      </label>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        readOnly={locked}
        className={cn(
          "w-full px-3 py-2 text-sm rounded-lg border border-border-glass bg-bg-card text-text-primary placeholder:text-text-muted outline-none focus:border-accent-green transition-colors font-mono",
          locked && "opacity-60 cursor-not-allowed bg-bg-glass focus:border-border-glass"
        )}
      />
      {locked && (
        <p className="mt-1 text-[11px] text-text-muted">
          此字段由环境变量锁定，修改请编辑项目根目录的 <code className="text-accent-blue">.env.local</code>
        </p>
      )}
    </div>
  );
}
