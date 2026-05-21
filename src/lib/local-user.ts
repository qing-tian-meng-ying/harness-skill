/**
 * 本地单用户模式（AUTH_ENABLED !== 'true'）下使用的固定用户 ID
 *
 * 设计说明：
 * - 不再使用浏览器指纹（fingerprint）作为身份标识，因为指纹存在 localStorage
 *   里，换浏览器就会生成新的，导致之前的会话"消失"
 * - 改为所有未登录访问都共享同一个固定用户 ID，即"本地单用户模式"
 * - 适用场景：仅你本人在本地使用，没有多用户隔离需求
 * - 公网部署时务必启用 AUTH_ENABLED=true 走真实登录
 *
 * 可通过环境变量 LOCAL_USER_ID 覆盖（默认 "local-user"）
 */
export const LOCAL_USER_ID = process.env.LOCAL_USER_ID || "local-user";
