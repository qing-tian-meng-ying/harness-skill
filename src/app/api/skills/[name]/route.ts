import { NextResponse } from "next/server";
import fs from "fs";
import path from "path";
import { getSkillDetail, listSkillsDirs } from "@/lib/skills-reader";

/**
 * GET /api/skills/[name]
 * 返回单个 skill 的详细信息（含 SKILL.md 内容）
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ name: string }> }
) {
  try {
    const { name } = await params;
    const skill = await getSkillDetail(name);
    if (!skill) {
      return NextResponse.json({ error: "Skill not found" }, { status: 404 });
    }
    return NextResponse.json(skill);
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}

/**
 * DELETE /api/skills/[name]
 *
 * 删除一个已安装的 skill。
 *
 * 安全设计要点：
 * - 只删除位于已配置的 skills 搜索目录之下的条目，杜绝路径穿越
 * - 优先用文件系统遍历找到实际入口（可能是真实目录，也可能是 symlink）
 *   - 真实目录 → 递归删除
 *   - 符号链接 → 仅 unlink 链接本身，不删链接指向的真实文件
 *     （避免误删 npm 全局缓存等共享内容）
 */
export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ name: string }> }
) {
  try {
    const { name } = await params;

    // 基本校验：拒绝异常字符和路径分隔符
    if (!name || /[\\/]|^\.\.?$/.test(name)) {
      return NextResponse.json(
        { error: "Invalid skill name" },
        { status: 400 }
      );
    }

    // 验证 skill 存在
    const skill = await getSkillDetail(name);
    if (!skill) {
      return NextResponse.json({ error: "Skill not found" }, { status: 404 });
    }

    // 收集所有合法的搜索目录（绝对路径）
    const searchDirs = await listSkillsDirs();

    // 在每个搜索目录中找匹配的入口（按目录名 == skill.name，或实际 realpath == skill.path）
    let removed: { entry: string; type: "dir" | "symlink" } | null = null;
    const matched: string[] = []; // 调试用，记录命中的入口

    for (const dir of searchDirs) {
      if (!fs.existsSync(dir)) continue;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }

      for (const entry of entries) {
        if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;

        const entryPath = path.join(dir, entry.name);

        // 优先按名字匹配（最常见情形）
        let isMatch = entry.name === name;

        // 名字不匹配时再尝试解析 realpath 比对（处理别名 symlink）
        if (!isMatch) {
          try {
            const real = fs.realpathSync(entryPath);
            isMatch = path.resolve(real) === path.resolve(skill.path);
          } catch {
            // realpath 失败（如悬空 symlink），忽略
          }
        }

        if (!isMatch) continue;
        matched.push(entryPath);

        // 双重保险：删除前再次确认 entryPath 仍在某个 searchDir 之下
        const entryAbs = path.resolve(entryPath);
        const insideSearchDir = searchDirs.some((d) => {
          const dAbs = path.resolve(d);
          return entryAbs === dAbs || entryAbs.startsWith(dAbs + path.sep);
        });
        if (!insideSearchDir) {
          console.warn(`⚠️ 跳过非搜索目录下的条目: ${entryAbs}`);
          continue;
        }

        try {
          if (entry.isSymbolicLink()) {
            // 仅断开链接，不递归删除链接指向的真实文件
            fs.unlinkSync(entryPath);
            removed = { entry: entryPath, type: "symlink" };
            console.log(`✅ 已删除 skill 符号链接: ${entryPath}`);
          } else {
            // 普通目录：递归删除
            fs.rmSync(entryPath, { recursive: true, force: true });
            removed = { entry: entryPath, type: "dir" };
            console.log(`✅ 已删除 skill 目录: ${entryPath}`);
          }
        } catch (err) {
          console.error(`❌ 删除条目 ${entryPath} 失败:`, err);
        }
      }
    }

    if (!removed) {
      return NextResponse.json(
        {
          error: "未在任何搜索目录中找到该 skill 的入口",
          searched: searchDirs,
          matched,
        },
        { status: 404 }
      );
    }

    return NextResponse.json({
      ok: true,
      removed: removed.entry,
      type: removed.type,
    });
  } catch (e) {
    console.error("❌ 删除 skill 失败:", e);
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
