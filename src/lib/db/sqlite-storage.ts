import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { eq, asc, desc, sql, count, and } from 'drizzle-orm';
import * as schema from './schema-sqlite';
import { sqliteMigrations } from './migrations';
import type { StorageProvider, ConversationMeta, PaginatedMessages } from './storage';
import type { Conversation, Message, Settings, ActivityItem } from '@/types';
import { LOCAL_USER_ID } from '../local-user';
import { isAuthEnabled } from '../auth.config';
import path from 'path';
import fs from 'fs';

export async function createSqliteStorage(): Promise<StorageProvider> {
  const dbPath = process.env.SQLITE_PATH || path.join(process.cwd(), 'data', 'chat-skills.db');

  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const sqlite = new Database(dbPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');

  // Create tables using centralized migrations
  sqlite.exec(sqliteMigrations.users);
  sqlite.exec(sqliteMigrations.accounts);
  sqlite.exec(sqliteMigrations.sessions);
  sqlite.exec(sqliteMigrations.verificationTokens);
  sqlite.exec(sqliteMigrations.conversations);
  sqlite.exec(sqliteMigrations.messages);
  sqlite.exec(sqliteMigrations.settings);

  // Create indexes
  for (const indexSql of sqliteMigrations.indexes) {
    sqlite.exec(indexSql);
  }

  // 应用增量列迁移：对老库自动加上新列
  // SQLite 不支持 ADD COLUMN IF NOT EXISTS，捕获 "duplicate column name" 错误即视为已存在
  for (const alterSql of sqliteMigrations.alters) {
    try {
      sqlite.exec(alterSql);
      console.log(`✅ 应用迁移: ${alterSql}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('duplicate column')) {
        // 列已存在，忽略
      } else {
        console.error(`❌ 迁移失败: ${alterSql}`, err);
      }
    }
  }

  // 一次性数据迁移：本地单用户模式下把所有遗留的指纹用户合并到 LOCAL_USER_ID
  // - 仅在未启用登录（AUTH_ENABLED!=='true'）时执行
  // - 这样换浏览器或清缓存后还能看到之前的会话/设置
  // - 启用登录后，这段逻辑会自动跳过，避免误把多用户数据合并掉
  if (!isAuthEnabled) {
    try {
      const convMigrate = sqlite.prepare(
        `UPDATE conversations
         SET user_id = ?
         WHERE user_id IS NULL OR user_id != ?`
      );
      const convResult = convMigrate.run(LOCAL_USER_ID, LOCAL_USER_ID);
      if (convResult.changes > 0) {
        console.log(`✅ 已将 ${convResult.changes} 个会话归并到本地用户 (${LOCAL_USER_ID})`);
      }

      // settings 同理：保留每个 user 一条，重复的话只保留最新写入
      const settingsMigrate = sqlite.prepare(
        `UPDATE settings
         SET user_id = ?
         WHERE (user_id IS NULL OR user_id != ?) AND id != 'default'`
      );
      const settingsResult = settingsMigrate.run(LOCAL_USER_ID, LOCAL_USER_ID);
      if (settingsResult.changes > 0) {
        console.log(`✅ 已合并 ${settingsResult.changes} 条设置记录到本地用户`);
      }
    } catch (err) {
      console.error('❌ 本地用户数据迁移失败:', err);
      // 迁移失败不致命，继续启动
    }
  }

  const db = drizzle(sqlite, { schema });

  function rowToMessage(row: typeof schema.messages.$inferSelect): Message {
    return {
      id: row.id,
      role: row.role as Message['role'],
      content: row.content,
      timestamp: row.timestamp,
      skillInvocations: row.skillInvocations ?? undefined,
      fileBlocks: row.fileBlocks ?? undefined,
      toolCalls: row.toolCalls ?? undefined,
      isAutomatic: row.isAutomatic ?? undefined,
    };
  }

  async function loadMessages(conversationId: string): Promise<Message[]> {
    const rows = db
      .select()
      .from(schema.messages)
      .where(eq(schema.messages.conversationId, conversationId))
      .orderBy(asc(schema.messages.sortOrder))
      .all();
    return rows.map(rowToMessage);
  }

  const provider: StorageProvider = {
    async listConversations() {
      const rows = db
        .select()
        .from(schema.conversations)
        .orderBy(desc(schema.conversations.updatedAt))
        .all();

      const result: Conversation[] = [];
      for (const row of rows) {
        const msgs = await loadMessages(row.id);
        result.push({
          id: row.id,
          title: row.title,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
          messages: msgs,
          activities: (row.activities as ActivityItem[]) ?? [],
        });
      }
      return result;
    },

    async listConversationsMeta() {
      // Get conversations with message counts using a subquery
      const rows = db
        .select()
        .from(schema.conversations)
        .orderBy(desc(schema.conversations.updatedAt))
        .all();

      const result: ConversationMeta[] = [];
      for (const row of rows) {
        // Get message count for this conversation
        const countResult = db
          .select({ count: count() })
          .from(schema.messages)
          .where(eq(schema.messages.conversationId, row.id))
          .get();

        result.push({
          id: row.id,
          title: row.title,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
          activities: (row.activities as ActivityItem[]) ?? [],
          messageCount: countResult?.count ?? 0,
        });
      }
      return result;
    },

    async getConversation(id) {
      const row = db
        .select()
        .from(schema.conversations)
        .where(eq(schema.conversations.id, id))
        .get();

      if (!row) return null;

      const msgs = await loadMessages(id);
      return {
        id: row.id,
        title: row.title,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        messages: msgs,
        activities: (row.activities as ActivityItem[]) ?? [],
      };
    },

    async createConversation(conv) {
      db.insert(schema.conversations).values({
        id: conv.id,
        title: conv.title,
        createdAt: conv.createdAt,
        updatedAt: conv.updatedAt,
        activities: conv.activities ?? [],
      }).run();

      if (conv.messages?.length) {
        for (let i = 0; i < conv.messages.length; i++) {
          const msg = conv.messages[i];
          db.insert(schema.messages).values({
            id: msg.id,
            conversationId: conv.id,
            role: msg.role,
            content: msg.content,
            timestamp: msg.timestamp,
            skillInvocations: msg.skillInvocations ?? null,
            fileBlocks: msg.fileBlocks ?? null,
            toolCalls: msg.toolCalls ?? null,
            isAutomatic: msg.isAutomatic ?? false,
            sortOrder: i,
          }).run();
        }
      }

      return conv;
    },

    async updateConversation(conv) {
      db.update(schema.conversations)
        .set({
          title: conv.title,
          updatedAt: conv.updatedAt,
          activities: conv.activities ?? [],
        })
        .where(eq(schema.conversations.id, conv.id))
        .run();

      // Replace all messages: delete existing and re-insert
      db.delete(schema.messages)
        .where(eq(schema.messages.conversationId, conv.id))
        .run();

      if (conv.messages?.length) {
        for (let i = 0; i < conv.messages.length; i++) {
          const msg = conv.messages[i];
          db.insert(schema.messages).values({
            id: msg.id,
            conversationId: conv.id,
            role: msg.role,
            content: msg.content,
            timestamp: msg.timestamp,
            skillInvocations: msg.skillInvocations ?? null,
            fileBlocks: msg.fileBlocks ?? null,
            toolCalls: msg.toolCalls ?? null,
            isAutomatic: msg.isAutomatic ?? false,
            sortOrder: i,
          }).run();
        }
      }

      return conv;
    },

    async deleteConversation(id) {
      db.delete(schema.conversations)
        .where(eq(schema.conversations.id, id))
        .run();
    },

    async addMessage(conversationId, message) {
      // Get current max sort_order
      const last = db
        .select({ sortOrder: schema.messages.sortOrder })
        .from(schema.messages)
        .where(eq(schema.messages.conversationId, conversationId))
        .orderBy(desc(schema.messages.sortOrder))
        .limit(1)
        .get();

      const nextOrder = (last?.sortOrder ?? -1) + 1;

      db.insert(schema.messages).values({
        id: message.id,
        conversationId,
        role: message.role,
        content: message.content,
        timestamp: message.timestamp,
        skillInvocations: message.skillInvocations ?? null,
        fileBlocks: message.fileBlocks ?? null,
        toolCalls: message.toolCalls ?? null,
        isAutomatic: message.isAutomatic ?? false,
        sortOrder: nextOrder,
      }).run();

      db.update(schema.conversations)
        .set({ updatedAt: Date.now() })
        .where(eq(schema.conversations.id, conversationId))
        .run();
    },

    async updateMessage(conversationId, message) {
      db.update(schema.messages)
        .set({
          content: message.content,
          skillInvocations: message.skillInvocations ?? null,
          fileBlocks: message.fileBlocks ?? null,
          toolCalls: message.toolCalls ?? null,
          isAutomatic: message.isAutomatic ?? false,
        })
        .where(eq(schema.messages.id, message.id))
        .run();

      db.update(schema.conversations)
        .set({ updatedAt: Date.now() })
        .where(eq(schema.conversations.id, conversationId))
        .run();
    },

    async getMessages(conversationId, page, limit): Promise<PaginatedMessages> {
      // Get total count
      const countResult = db
        .select({ count: count() })
        .from(schema.messages)
        .where(eq(schema.messages.conversationId, conversationId))
        .get();

      const total = countResult?.count ?? 0;

      // Calculate offset: we want newest messages first for display,
      // but within a page we want chronological order.
      // Page 1 = most recent messages, Page 2 = older messages, etc.
      // We use DESC sort_order to get newest first, then reverse for display.
      const offset = (page - 1) * limit;

      // Get messages sorted by sort_order DESC (newest first for pagination)
      // Then we'll reverse them for chronological display
      const rows = db
        .select()
        .from(schema.messages)
        .where(eq(schema.messages.conversationId, conversationId))
        .orderBy(desc(schema.messages.sortOrder))
        .limit(limit)
        .offset(offset)
        .all();

      // Reverse to get chronological order within the page
      const messages = rows.reverse().map(rowToMessage);

      return {
        messages,
        total,
        hasMore: offset + rows.length < total,
      };
    },

    async addActivity(conversationId, activity) {
      const row = db
        .select({ activities: schema.conversations.activities })
        .from(schema.conversations)
        .where(eq(schema.conversations.id, conversationId))
        .get();

      const current = (row?.activities as ActivityItem[]) ?? [];
      current.push(activity);

      db.update(schema.conversations)
        .set({ activities: current })
        .where(eq(schema.conversations.id, conversationId))
        .run();
    },

    async clearActivities(conversationId) {
      db.update(schema.conversations)
        .set({ activities: [] })
        .where(eq(schema.conversations.id, conversationId))
        .run();
    },

    async getSettings() {
      const row = db
        .select()
        .from(schema.settings)
        .where(eq(schema.settings.id, 'default'))
        .get();

      if (!row) return null;

      return {
        openaiApiKey: row.openaiApiKey,
        openaiBaseUrl: row.openaiBaseUrl,
        model: row.model,
        skillsDir: row.skillsDir,
      };
    },

    async saveSettings(s) {
      const existing = db
        .select()
        .from(schema.settings)
        .where(eq(schema.settings.id, 'default'))
        .get();

      if (existing) {
        db.update(schema.settings)
          .set({
            openaiApiKey: s.openaiApiKey,
            openaiBaseUrl: s.openaiBaseUrl,
            model: s.model,
            skillsDir: s.skillsDir,
          })
          .where(eq(schema.settings.id, 'default'))
          .run();
      } else {
        db.insert(schema.settings).values({
          id: 'default',
          openaiApiKey: s.openaiApiKey,
          openaiBaseUrl: s.openaiBaseUrl,
          model: s.model,
          skillsDir: s.skillsDir,
        }).run();
      }

      return s;
    },

    // User-aware methods
    async listConversationsByUser(userId: string) {
      const rows = db
        .select()
        .from(schema.conversations)
        .where(eq(schema.conversations.userId, userId))
        .orderBy(desc(schema.conversations.updatedAt))
        .all();

      const result: Conversation[] = [];
      for (const row of rows) {
        const msgs = await loadMessages(row.id);
        result.push({
          id: row.id,
          title: row.title,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
          messages: msgs,
          activities: (row.activities as ActivityItem[]) ?? [],
        });
      }
      return result;
    },

    async listConversationsMetaByUser(userId: string) {
      const rows = db
        .select()
        .from(schema.conversations)
        .where(eq(schema.conversations.userId, userId))
        .orderBy(desc(schema.conversations.updatedAt))
        .all();

      const result: ConversationMeta[] = [];
      for (const row of rows) {
        const countResult = db
          .select({ count: count() })
          .from(schema.messages)
          .where(eq(schema.messages.conversationId, row.id))
          .get();

        result.push({
          id: row.id,
          title: row.title,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
          activities: (row.activities as ActivityItem[]) ?? [],
          messageCount: countResult?.count ?? 0,
        });
      }
      return result;
    },

    async getConversationByUser(id: string, userId: string) {
      const row = db
        .select()
        .from(schema.conversations)
        .where(and(eq(schema.conversations.id, id), eq(schema.conversations.userId, userId)))
        .get();

      if (!row) return null;

      const msgs = await loadMessages(id);
      return {
        id: row.id,
        title: row.title,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        messages: msgs,
        activities: (row.activities as ActivityItem[]) ?? [],
      };
    },

    async createConversationForUser(conv: Conversation, userId: string) {
      db.insert(schema.conversations).values({
        id: conv.id,
        title: conv.title,
        userId,
        createdAt: conv.createdAt,
        updatedAt: conv.updatedAt,
        activities: conv.activities ?? [],
      }).run();

      if (conv.messages?.length) {
        for (let i = 0; i < conv.messages.length; i++) {
          const msg = conv.messages[i];
          db.insert(schema.messages).values({
            id: msg.id,
            conversationId: conv.id,
            role: msg.role,
            content: msg.content,
            timestamp: msg.timestamp,
            skillInvocations: msg.skillInvocations ?? null,
            fileBlocks: msg.fileBlocks ?? null,
            toolCalls: msg.toolCalls ?? null,
            isAutomatic: msg.isAutomatic ?? false,
            sortOrder: i,
          }).run();
        }
      }

      return conv;
    },

    async updateConversationForUser(conv: Conversation, userId: string) {
      // Verify ownership before update
      const existing = db
        .select()
        .from(schema.conversations)
        .where(and(eq(schema.conversations.id, conv.id), eq(schema.conversations.userId, userId)))
        .get();

      if (!existing) {
        throw new Error('Conversation not found or access denied');
      }

      db.update(schema.conversations)
        .set({
          title: conv.title,
          updatedAt: conv.updatedAt,
          activities: conv.activities ?? [],
        })
        .where(eq(schema.conversations.id, conv.id))
        .run();

      // Replace all messages
      db.delete(schema.messages)
        .where(eq(schema.messages.conversationId, conv.id))
        .run();

      if (conv.messages?.length) {
        for (let i = 0; i < conv.messages.length; i++) {
          const msg = conv.messages[i];
          db.insert(schema.messages).values({
            id: msg.id,
            conversationId: conv.id,
            role: msg.role,
            content: msg.content,
            timestamp: msg.timestamp,
            skillInvocations: msg.skillInvocations ?? null,
            fileBlocks: msg.fileBlocks ?? null,
            toolCalls: msg.toolCalls ?? null,
            isAutomatic: msg.isAutomatic ?? false,
            sortOrder: i,
          }).run();
        }
      }

      return conv;
    },

    async deleteConversationForUser(id: string, userId: string) {
      db.delete(schema.conversations)
        .where(and(eq(schema.conversations.id, id), eq(schema.conversations.userId, userId)))
        .run();
    },

    async getSettingsByUser(userId: string) {
      const row = db
        .select()
        .from(schema.settings)
        .where(eq(schema.settings.userId, userId))
        .get();

      if (!row) return null;

      return {
        openaiApiKey: row.openaiApiKey,
        openaiBaseUrl: row.openaiBaseUrl,
        model: row.model,
        skillsDir: row.skillsDir,
      };
    },

    async saveSettingsByUser(userId: string, s: Settings) {
      const existing = db
        .select()
        .from(schema.settings)
        .where(eq(schema.settings.userId, userId))
        .get();

      if (existing) {
        db.update(schema.settings)
          .set({
            openaiApiKey: s.openaiApiKey,
            openaiBaseUrl: s.openaiBaseUrl,
            model: s.model,
            skillsDir: s.skillsDir,
          })
          .where(eq(schema.settings.userId, userId))
          .run();
      } else {
        db.insert(schema.settings).values({
          id: `user_${userId}`,
          userId,
          openaiApiKey: s.openaiApiKey,
          openaiBaseUrl: s.openaiBaseUrl,
          model: s.model,
          skillsDir: s.skillsDir,
        }).run();
      }

      return s;
    },
  };

  return provider;
}
