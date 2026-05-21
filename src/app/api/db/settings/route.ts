import { NextResponse } from 'next/server';
import { getStorage } from '@/lib/db';
import { getUserId } from '@/lib/auth-helper';
import {
  resolveSettings,
  computeLocks,
  stripLockedFields,
} from '@/lib/settings-resolver';
import { DEFAULT_SETTINGS } from '@/types';

/**
 * GET /api/db/settings
 *
 * 返回当前用户最终生效的设置。
 * 合并优先级：环境变量 (.env.local) > 数据库 > 内置默认值
 *
 * 响应格式扩展了一个 `_locks` 字段，前端用它来禁用被环境变量锁定的输入框
 */
export async function GET(request: Request) {
  try {
    const userId = await getUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    let dbSettings = null;
    try {
      const storage = await getStorage();
      dbSettings = await storage.getSettingsByUser(userId);
    } catch (dbError) {
      console.error('⚠️ 读取设置失败，仅使用环境变量/默认值:', dbError);
    }

    const merged = resolveSettings(dbSettings);
    const _locks = computeLocks();

    return NextResponse.json({ ...merged, _locks });
  } catch (error) {
    console.error('❌ 获取设置失败:', error);
    // 即使认证失败，也返回 env/默认值，避免前端拿不到任何配置
    return NextResponse.json({
      ...resolveSettings(null),
      _locks: computeLocks(),
    });
  }
}

/**
 * PUT /api/db/settings
 *
 * 保存用户在前端编辑的设置到数据库。
 * 被环境变量锁定的字段会被服务端丢弃（前端理论上不会改这些字段，是双重保险）
 */
export async function PUT(request: Request) {
  try {
    const userId = await getUserId(request);
    if (!userId) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const storage = await getStorage();
    const body = await request.json();

    // 兜底：补齐缺失字段，再去掉被锁定的字段
    const incoming = {
      openaiApiKey: body.openaiApiKey ?? DEFAULT_SETTINGS.openaiApiKey,
      openaiBaseUrl: body.openaiBaseUrl ?? DEFAULT_SETTINGS.openaiBaseUrl,
      model: body.model ?? DEFAULT_SETTINGS.model,
      skillsDir: body.skillsDir ?? DEFAULT_SETTINGS.skillsDir,
    };
    const sanitized = stripLockedFields(incoming);

    await storage.saveSettingsByUser(userId, sanitized);
    // 返回合并后真正会生效的值（含锁定字段的 env 值）
    const merged = resolveSettings(sanitized);
    return NextResponse.json({ ...merged, _locks: computeLocks() });
  } catch (error) {
    console.error('❌ 保存设置失败:', error);
    return NextResponse.json({ error: 'Failed to save settings' }, { status: 500 });
  }
}
