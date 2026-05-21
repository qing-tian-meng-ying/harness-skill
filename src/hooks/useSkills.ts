"use client";

import { useEffect, useCallback } from "react";
import { useApp } from "@/providers/AppProvider";
import type { Skill } from "@/types";

export function useSkills() {
  const { skills, setSkills } = useApp();

  const refreshSkills = useCallback(async () => {
    try {
      const res = await fetch("/api/skills");
      if (!res.ok) return;
      const data: Skill[] = await res.json();
      setSkills(data);
    } catch (e) {
      console.error("Failed to fetch skills:", e);
    }
  }, [setSkills]);

  // 删除一个 skill：调用后端 API，成功后刷新列表
  // 返回 { ok: true } 或 { ok: false, error }
  const deleteSkill = useCallback(
    async (name: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch(`/api/skills/${encodeURIComponent(name)}`, {
          method: "DELETE",
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          return { ok: false, error: data?.error || `HTTP ${res.status}` };
        }
        // 乐观更新：立即从本地列表移除
        setSkills(skills.filter((s) => s.name !== name));
        // 后台拉一次确保和磁盘一致
        refreshSkills();
        return { ok: true };
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    },
    [skills, setSkills, refreshSkills]
  );

  useEffect(() => {
    if (skills.length === 0) refreshSkills();
  }, [skills.length, refreshSkills]);

  return { skills, refreshSkills, deleteSkill };
}

export async function fetchSkillDetail(name: string): Promise<Skill | null> {
  try {
    const res = await fetch(`/api/skills/${encodeURIComponent(name)}`);
    if (!res.ok) return null;
    return res.json();
  } catch {
    return null;
  }
}
