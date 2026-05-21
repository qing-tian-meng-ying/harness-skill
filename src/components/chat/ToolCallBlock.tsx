"use client";

import { useState } from "react";
import type { ToolCallData } from "@/types";
import { Wrench, ChevronDown, ChevronRight, Check, Loader2, AlertCircle } from "lucide-react";

function formatToolName(name: string): string {
  // "serverName__toolName" → "serverName / toolName"
  if (name.includes("__")) {
    const [server, tool] = name.split("__", 2);
    return `${server} / ${tool}`;
  }
  return name;
}

function truncateJson(obj: unknown, maxLen = 300): string {
  const str = JSON.stringify(obj, null, 2);
  if (str.length <= maxLen) return str;
  return str.slice(0, maxLen) + "\n...";
}

export function ToolCallBlock({ toolCall }: { toolCall: ToolCallData }) {
  const [expanded, setExpanded] = useState(false);
  const hasResult = toolCall.state === "result";
  const isRunning = toolCall.state === "call" || toolCall.state === "partial-call";

  return (
    <div className="not-prose my-2 border border-border-glass rounded-xl bg-bg-card overflow-hidden text-xs">
      {/* Header */}
      <button
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center gap-2 px-3 py-2 hover:bg-white/[0.03] transition-colors cursor-pointer"
      >
        <div className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
          hasResult
            ? "bg-accent-green-dim text-accent-green"
            : "bg-accent-blue-dim text-accent-blue"
        }`}>
          {isRunning ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : hasResult ? (
            <Check className="w-3.5 h-3.5" />
          ) : (
            <Wrench className="w-3.5 h-3.5" />
          )}
        </div>
        <span className="font-mono font-medium text-text-primary">
          {formatToolName(toolCall.toolName)}
        </span>
        {isRunning && (
          <span className="text-text-muted ml-1">running...</span>
        )}
        <div className="ml-auto">
          {expanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-text-muted" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-text-muted" />
          )}
        </div>
      </button>

      {/* Expanded details */}
      {expanded && (
        <div className="border-t border-border-glass">
          {/* Arguments */}
          <div className="px-3 py-2">
            <div className="text-[10px] uppercase tracking-wider text-text-muted mb-1 font-semibold">Arguments</div>
            <pre className="text-text-secondary font-mono whitespace-pre-wrap break-all m-0 leading-relaxed">
              {truncateJson(toolCall.args)}
            </pre>
          </div>

          {/* Result */}
          {hasResult && toolCall.result != null && (
            <div className="px-3 py-2 border-t border-border-glass">
              <div className="text-[10px] uppercase tracking-wider text-text-muted mb-1 font-semibold">Result</div>
              <pre className="text-text-secondary font-mono whitespace-pre-wrap break-all m-0 leading-relaxed max-h-[200px] overflow-y-auto [&::-webkit-scrollbar]:w-1.5 [&::-webkit-scrollbar-thumb]:bg-white/10 [&::-webkit-scrollbar-thumb]:rounded-full">
                {typeof toolCall.result === "string"
                  ? toolCall.result.slice(0, 1000)
                  : truncateJson(toolCall.result, 1000)}
              </pre>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
