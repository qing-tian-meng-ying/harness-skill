/**
 * 设置合并/解析工具
 *
 * 设计要点：
 * - **基础设施类**（apiKey / baseUrl / skillsDir）：env 一旦设置就强制生效（"锁定"）
 *   原因：这些是连接凭据/路径，前端不应该能覆盖
 *
 * - **用户选择类**（model）：env 仅作为默认值，前端可以自由切换
 *   原因：模型是每次会话/请求可变的用户选项，硬锁会让 UI 没意义
 *
 * 优先级总览：
 *   apiKey/baseUrl/skillsDir : env > db > default  (env 锁定输入框)
 *   model                     : db > env > default  (env 仅作首次默认)
 */

import { DEFAULT_SETTINGS, type Settings } from "@/types";

/** 哪些字段被环境变量锁定（前端不应该编辑） */
export interface SettingsLocks {
  openaiApiKey: boolean;
  openaiBaseUrl: boolean;
  /** model 不会锁定，永远 false。保留这个字段是为了类型一致 */
  model: false;
  skillsDir: boolean;
}

/** 环境变量解析结果 */
function readEnv(): Partial<Settings> {
  const env: Partial<Settings> = {};
  if (process.env.OPENAI_API_KEY) env.openaiApiKey = process.env.OPENAI_API_KEY;
  if (process.env.OPENAI_BASE_URL) env.openaiBaseUrl = process.env.OPENAI_BASE_URL;
  if (process.env.OPENAI_MODEL) env.model = process.env.OPENAI_MODEL;
  if (process.env.SKILLS_DIR) env.skillsDir = process.env.SKILLS_DIR;
  return env;
}

/** 计算环境变量锁定的字段（model 始终为 false）*/
export function computeLocks(): SettingsLocks {
  const env = readEnv();
  return {
    openaiApiKey: env.openaiApiKey !== undefined,
    openaiBaseUrl: env.openaiBaseUrl !== undefined,
    model: false,
    skillsDir: env.skillsDir !== undefined,
  };
}

/**
 * 合并出最终生效的设置
 *
 * - 锁定字段（apiKey/baseUrl/skillsDir）：env > db > default
 * - 非锁定字段（model）：db > env > default
 */
export function resolveSettings(dbSettings: Settings | null): Settings {
  const env = readEnv();
  return {
    openaiApiKey:
      env.openaiApiKey ?? dbSettings?.openaiApiKey ?? DEFAULT_SETTINGS.openaiApiKey,
    openaiBaseUrl:
      env.openaiBaseUrl ?? dbSettings?.openaiBaseUrl ?? DEFAULT_SETTINGS.openaiBaseUrl,
    // model: 数据库优先；如果用户没保存过，落到 env；env 也没的话用默认
    model: dbSettings?.model ?? env.model ?? DEFAULT_SETTINGS.model,
    skillsDir:
      env.skillsDir ?? dbSettings?.skillsDir ?? DEFAULT_SETTINGS.skillsDir,
  };
}

/**
 * 接收前端提交的待保存值，但被环境变量锁定的字段会被丢弃（用 env 值覆盖）
 * 防止数据库里塞入"不会生效"的值，避免迷惑用户
 */
export function stripLockedFields(input: Settings): Settings {
  const env = readEnv();
  const locks = computeLocks();
  return {
    openaiApiKey: locks.openaiApiKey ? env.openaiApiKey! : input.openaiApiKey,
    openaiBaseUrl: locks.openaiBaseUrl ? env.openaiBaseUrl! : input.openaiBaseUrl,
    model: input.model, // model 永远允许前端写
    skillsDir: locks.skillsDir ? env.skillsDir! : input.skillsDir,
  };
}

/**
 * 给前端模型下拉补充 env 中配置的模型（去重并放在最前）
 * 这样即使上游 /v1/models 接口拉不到这个 id，用户也能选到
 */
export function ensureEnvModelInList(models: string[]): string[] {
  const envModel = process.env.OPENAI_MODEL?.trim();
  if (!envModel) return models;
  if (models.includes(envModel)) {
    // 把它移到最前面突出显示
    return [envModel, ...models.filter((m) => m !== envModel)];
  }
  return [envModel, ...models];
}
