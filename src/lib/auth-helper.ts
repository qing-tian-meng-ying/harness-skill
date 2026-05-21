import { auth } from './auth';
import { isAuthEnabled } from './auth.config';
import { LOCAL_USER_ID } from './local-user';

/**
 * 获取当前请求的用户 ID
 *
 * - 启用登录（AUTH_ENABLED=true）：从 next-auth session 读
 * - 未启用登录：所有请求统一归属到 LOCAL_USER_ID（本地单用户模式）
 *   这样换浏览器、清缓存都能看到同一份数据
 */
export async function getUserId(_request?: Request): Promise<string | null> {
  if (isAuthEnabled) {
    const session = await auth();
    return session?.user?.id || null;
  }
  // 本地单用户模式：固定 ID，所有请求共享
  return LOCAL_USER_ID;
}

/**
 * Check if auth is enabled
 */
export { isAuthEnabled };
