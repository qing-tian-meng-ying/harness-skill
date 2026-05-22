"use client";

import { useRef, useEffect, useCallback } from "react";
import type { Message } from "@/types";
import { MessageBubble } from "./MessageBubble";
import { Layers, X, AlertCircle, Loader2 } from "lucide-react";

/** 判断两个时间戳是否属于不同的日历天 */
function isDifferentDay(ts1: number, ts2: number): boolean {
  const d1 = new Date(ts1);
  const d2 = new Date(ts2);
  return (
    d1.getFullYear() !== d2.getFullYear() ||
    d1.getMonth() !== d2.getMonth() ||
    d1.getDate() !== d2.getDate()
  );
}

/** 格式化日期分隔线文字 */
function formatDateLabel(ts: number): string {
  const now = new Date();
  const date = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");

  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (isToday) return "今天";

  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  const isYesterday =
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate();
  if (isYesterday) return "昨天";

  if (date.getFullYear() === now.getFullYear()) {
    return `${pad(date.getMonth() + 1)}月${pad(date.getDate())}日`;
  }
  return `${date.getFullYear()}年${pad(date.getMonth() + 1)}月${pad(date.getDate())}日`;
}

/** 日期分隔线组件 */
function DateSeparator({ timestamp }: { timestamp: number }) {
  return (
    <div className="flex items-center gap-3 py-2">
      <div className="flex-1 h-px bg-border-glass" />
      <span className="text-[11px] text-text-muted font-medium shrink-0">
        {formatDateLabel(timestamp)}
      </span>
      <div className="flex-1 h-px bg-border-glass" />
    </div>
  );
}

interface ChatAreaProps {
  messages: Message[];
  isLoading: boolean;
  error?: string | null;
  onDismissError?: () => void;
  hasMoreMessages?: boolean;
  onLoadMore?: () => Promise<boolean>;
  isLoadingMore?: boolean;
}

export function ChatArea({
  messages,
  isLoading,
  error,
  onDismissError,
  hasMoreMessages,
  onLoadMore,
  isLoadingMore,
}: ChatAreaProps) {
  const bottomRef = useRef<HTMLDivElement>(null);
  const topRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const prevMessagesLengthRef = useRef(messages.length);
  const prevScrollHeightRef = useRef(0);
  const isLoadingMoreRef = useRef(false);

  const checkNearBottom = useCallback(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    // Consider "near bottom" if within 100px of the bottom
    isNearBottomRef.current =
      el.scrollHeight - el.scrollTop - el.clientHeight < 100;
  }, []);

  // onScroll 用 rAF 节流：浏览器自动滚动时本来就高频触发 scroll 事件
  // 没必要每个事件都读 layout，每帧读一次即可
  const scrollEventPendingRef = useRef(false);
  const handleScroll = useCallback(() => {
    if (scrollEventPendingRef.current) return;
    scrollEventPendingRef.current = true;
    requestAnimationFrame(() => {
      scrollEventPendingRef.current = false;
      checkNearBottom();

      const el = scrollContainerRef.current;
      if (!el || !hasMoreMessages || isLoadingMoreRef.current || !onLoadMore) return;

      // Trigger load more when scrolled near the top (within 50px)
      if (el.scrollTop < 50) {
        isLoadingMoreRef.current = true;
        prevScrollHeightRef.current = el.scrollHeight;
        onLoadMore().finally(() => {
          isLoadingMoreRef.current = false;
        });
      }
    });
  }, [checkNearBottom, hasMoreMessages, onLoadMore]);

  // Preserve scroll position when older messages are prepended
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    // If messages were prepended (length increased but we weren't loading new messages at bottom)
    if (messages.length > prevMessagesLengthRef.current && prevScrollHeightRef.current > 0) {
      const newScrollHeight = el.scrollHeight;
      const heightDiff = newScrollHeight - prevScrollHeightRef.current;
      if (heightDiff > 0) {
        // Maintain the same visual position by adjusting scrollTop
        el.scrollTop = el.scrollTop + heightDiff;
      }
      prevScrollHeightRef.current = 0;
    }
    prevMessagesLengthRef.current = messages.length;
  }, [messages.length]);

  // 流式期间高频自动滚动会和 smooth 动画互相打架，导致视觉抖动
  // 改用 instant 滚动 + rAF 节流，最多每帧滚一次
  const scrollPendingRef = useRef(false);
  useEffect(() => {
    if (!isNearBottomRef.current) return;
    if (scrollPendingRef.current) return;
    scrollPendingRef.current = true;
    requestAnimationFrame(() => {
      scrollPendingRef.current = false;
      const el = scrollContainerRef.current;
      if (!el) return;
      // 直接设置 scrollTop 比 scrollIntoView 便宜，且不触发 smooth 动画
      el.scrollTop = el.scrollHeight;
    });
  }, [messages, isLoading]);

  // Show loading state when loading initial messages for a conversation
  if (messages.length === 0 && isLoadingMore) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <div className="text-center">
          <Loader2 className="w-8 h-8 text-accent-green animate-spin mx-auto mb-4" />
          <p className="text-sm text-text-muted">加载聊天记录...</p>
        </div>
      </div>
    );
  }

  if (messages.length === 0 && !isLoading) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <div className="text-center">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-accent-green/20 to-accent-blue/20 flex items-center justify-center mx-auto mb-4">
            <Layers className="w-8 h-8 text-accent-green" />
          </div>
          <h2 className="font-heading text-xl font-semibold mb-2">
            Next-Chat-Skills
          </h2>
          <p className="text-sm text-text-muted max-w-sm">
            Start a conversation and invoke skills to build, design, and deploy.
            Use <kbd className="px-1.5 py-0.5 text-[10px] rounded border border-border-glass bg-bg-glass font-mono">@skill-name</kbd> to
            mention a skill.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={scrollContainerRef}
      onScroll={handleScroll}
      className="flex-1 overflow-y-auto py-6"
    >
      <div className="max-w-[820px] mx-auto px-6 flex flex-col gap-6">
        {/* Load more indicator at top */}
        <div ref={topRef}>
          {isLoadingMore && (
            <div className="flex items-center justify-center py-4">
              <Loader2 className="w-5 h-5 text-text-muted animate-spin" />
              <span className="ml-2 text-sm text-text-muted">加载更多消息...</span>
            </div>
          )}
          {hasMoreMessages && !isLoadingMore && (
            <div className="text-center py-2">
              <span className="text-xs text-text-muted">向上滚动加载更多</span>
            </div>
          )}
        </div>

        {messages.map((msg, idx) => {
          // 在跨天的消息之间插入日期分隔线
          const showSeparator =
            idx === 0 || isDifferentDay(messages[idx - 1].timestamp, msg.timestamp);
          return (
            <div key={msg.id}>
              {showSeparator && <DateSeparator timestamp={msg.timestamp} />}
              <MessageBubble message={msg} />
            </div>
          );
        })}

        {isLoading && (
          <div className="pl-11">
            <div className="w-0.5 h-5 bg-accent-green rounded-sm animate-pulse" />
          </div>
        )}

        {error && (
          <div className="flex items-start gap-3 px-4 py-3 rounded-lg bg-accent-red/10 border border-accent-red/20">
            <AlertCircle className="w-4 h-4 text-accent-red mt-0.5 shrink-0" />
            <p className="text-sm text-accent-red flex-1">{error}</p>
            {onDismissError && (
              <button onClick={onDismissError} className="text-accent-red/60 hover:text-accent-red transition-colors cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
        )}

        <div ref={bottomRef} />
      </div>
    </div>
  );
}
