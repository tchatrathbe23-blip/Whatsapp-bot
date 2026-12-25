import fs from 'node:fs'
import path from 'node:path'
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite'

// Use runtime require so Vitest/Vite does not attempt to bundle the Node 22 built-in module.
const { DatabaseSync } = require('node:sqlite') as typeof import('node:sqlite')

export type ReminderStatus = 'pending' | 'sent' | 'cancelled'

export interface ReminderRecord {
  id: number
  chatId: string
  text: string
  remindAt: string
  status: ReminderStatus
  createdAt: string
}

export interface ChatMessageRecord {
  id: number
  chatId: string
  role: 'user' | 'assistant'
  content: string
  createdAt: string
}

export interface NoteRecord {
  id: number
  chatId: string
  title: string
  content: string
  tags: string
  createdAt: string
}

export interface ExpenseRecord {
  id: number
  chatId: string
  amount: number
  category: string
  description: string
  createdAt: string
}

export interface ChatSettingsRecord {
  chatId: string
  aiEnabled: boolean
  pausedUntil: string | null
}

export interface VitalRecord {
  id: number
  chatId: string
  vitalType: string
  value: string
  unit: string
  note: string
  createdAt: string
}

export interface CaregiverRecord {
  chatId: string
  name: string
  phone: string
  relation: string
  updatedAt: string
}

export class AppDatabase {
  private readonly db: DatabaseSyncType

  constructor(dbPath: string) {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true })
    }
    this.db = new DatabaseSync(dbPath)
    this.init()
  }

  private init(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;

      CREATE TABLE IF NOT EXISTS reminders (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id TEXT NOT NULL,
        text TEXT NOT NULL,
        remind_at TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_reminders_due
        ON reminders (status, remind_at);

      CREATE INDEX IF NOT EXISTS idx_reminders_chat
        ON reminders (chat_id, status);

      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
        content TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_messages_chat
        ON messages (chat_id, id DESC);

      CREATE TABLE IF NOT EXISTS notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id TEXT NOT NULL,
        title TEXT NOT NULL,
        content TEXT NOT NULL,
        tags TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_notes_chat
        ON notes (chat_id, id DESC);

      CREATE TABLE IF NOT EXISTS expenses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id TEXT NOT NULL,
        amount REAL NOT NULL,
        category TEXT NOT NULL,
        description TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_expenses_chat
        ON expenses (chat_id, created_at DESC);

      CREATE TABLE IF NOT EXISTS chat_settings (
        chat_id TEXT PRIMARY KEY,
        ai_enabled INTEGER NOT NULL DEFAULT 1,
        paused_until TEXT
      );

      CREATE TABLE IF NOT EXISTS vitals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id TEXT NOT NULL,
        vital_type TEXT NOT NULL,
        value TEXT NOT NULL,
        unit TEXT NOT NULL DEFAULT '',
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );

      CREATE INDEX IF NOT EXISTS idx_vitals_chat
        ON vitals (chat_id, id DESC);

      CREATE TABLE IF NOT EXISTS caregivers (
        chat_id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT NOT NULL,
        relation TEXT NOT NULL DEFAULT 'family',
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
    `)
  }

  createReminder(chatId: string, text: string, remindAtIso: string): ReminderRecord {
    const stmt = this.db.prepare(`
      INSERT INTO reminders (chat_id, text, remind_at, status)
      VALUES (?, ?, ?, 'pending')
      RETURNING id, chat_id AS chatId, text, remind_at AS remindAt, status, created_at AS createdAt
    `)
    return stmt.get(chatId, text, remindAtIso) as unknown as ReminderRecord
  }

  listPendingReminders(chatId: string): ReminderRecord[] {
    const stmt = this.db.prepare(`
      SELECT id, chat_id AS chatId, text, remind_at AS remindAt, status, created_at AS createdAt
      FROM reminders
      WHERE chat_id = ? AND status = 'pending'
      ORDER BY remind_at ASC
    `)
    return stmt.all(chatId) as unknown as ReminderRecord[]
  }

  cancelReminder(chatId: string, reminderId: number): boolean {
    const stmt = this.db.prepare(`
      UPDATE reminders
      SET status = 'cancelled'
      WHERE id = ? AND chat_id = ? AND status = 'pending'
    `)
    const result = stmt.run(reminderId, chatId)
    return result.changes > 0
  }

  getDueReminders(nowIso: string): ReminderRecord[] {
    const stmt = this.db.prepare(`
      SELECT id, chat_id AS chatId, text, remind_at AS remindAt, status, created_at AS createdAt
      FROM reminders
      WHERE status = 'pending' AND remind_at <= ?
      ORDER BY remind_at ASC
    `)
    return stmt.all(nowIso) as unknown as ReminderRecord[]
  }

  markReminderSent(reminderId: number): void {
    const stmt = this.db.prepare(`
      UPDATE reminders
      SET status = 'sent'
      WHERE id = ? AND status = 'pending'
    `)
    stmt.run(reminderId)
  }

  appendMessage(chatId: string, role: 'user' | 'assistant', content: string): void {
    const stmt = this.db.prepare(`
      INSERT INTO messages (chat_id, role, content)
      VALUES (?, ?, ?)
    `)
    stmt.run(chatId, role, content)
  }

  getRecentMessages(chatId: string, limit = 10): Array<{ role: 'user' | 'assistant'; content: string }> {
    const stmt = this.db.prepare(`
      SELECT role, content
      FROM messages
      WHERE chat_id = ?
      ORDER BY id DESC
      LIMIT ?
    `)
    const rows = stmt.all(chatId, limit) as Array<{ role: 'user' | 'assistant'; content: string }>
    return rows.reverse()
  }

  createNote(chatId: string, title: string, content: string, tags: string): NoteRecord {
    const stmt = this.db.prepare(`
      INSERT INTO notes (chat_id, title, content, tags)
      VALUES (?, ?, ?, ?)
      RETURNING id, chat_id AS chatId, title, content, tags, created_at AS createdAt
    `)
    return stmt.get(chatId, title, content, tags) as unknown as NoteRecord
  }

  searchNotes(chatId: string, query?: string, limit = 10): NoteRecord[] {
    if (!query || !query.trim()) {
      const stmt = this.db.prepare(`
        SELECT id, chat_id AS chatId, title, content, tags, created_at AS createdAt
        FROM notes
        WHERE chat_id = ?
        ORDER BY id DESC
        LIMIT ?
      `)
      return stmt.all(chatId, limit) as unknown as NoteRecord[]
    }

    const pattern = `%${query.trim()}%`
    const stmt = this.db.prepare(`
      SELECT id, chat_id AS chatId, title, content, tags, created_at AS createdAt
      FROM notes
      WHERE chat_id = ? AND (title LIKE ? OR content LIKE ? OR tags LIKE ?)
      ORDER BY id DESC
      LIMIT ?
    `)
    return stmt.all(chatId, pattern, pattern, pattern, limit) as unknown as NoteRecord[]
  }

  deleteNote(chatId: string, noteId: number): boolean {
    const stmt = this.db.prepare(`
      DELETE FROM notes
      WHERE id = ? AND chat_id = ?
    `)
    return stmt.run(noteId, chatId).changes > 0
  }

  updateNote(chatId: string, noteId: number, title?: string, content?: string, tags?: string): NoteRecord | null {
    const existing = this.db
      .prepare('SELECT id, chat_id AS chatId, title, content, tags, created_at AS createdAt FROM notes WHERE id = ? AND chat_id = ?')
      .get(noteId, chatId) as unknown as NoteRecord | undefined
    if (!existing) return null

    const nextTitle = title !== undefined ? title : existing.title
    const nextContent = content !== undefined ? content : existing.content
    const nextTags = tags !== undefined ? tags : existing.tags

    const stmt = this.db.prepare(`
      UPDATE notes
      SET title = ?, content = ?, tags = ?
      WHERE id = ? AND chat_id = ?
      RETURNING id, chat_id AS chatId, title, content, tags, created_at AS createdAt
    `)
    return stmt.get(nextTitle, nextContent, nextTags, noteId, chatId) as unknown as NoteRecord
  }

  createExpense(chatId: string, amount: number, category: string, description: string): ExpenseRecord {
    const stmt = this.db.prepare(`
      INSERT INTO expenses (chat_id, amount, category, description)
      VALUES (?, ?, ?, ?)
      RETURNING id, chat_id AS chatId, amount, category, description, created_at AS createdAt
    `)
    return stmt.get(chatId, amount, category, description) as unknown as ExpenseRecord
  }

  listExpensesSince(chatId: string, sinceIso: string): ExpenseRecord[] {
    const stmt = this.db.prepare(`
      SELECT id, chat_id AS chatId, amount, category, description, created_at AS createdAt
      FROM expenses
      WHERE chat_id = ? AND created_at >= ?
      ORDER BY created_at DESC, id DESC
    `)
    return stmt.all(chatId, sinceIso) as unknown as ExpenseRecord[]
  }

  getChatSettings(chatId: string): ChatSettingsRecord {
    const stmt = this.db.prepare(`
      SELECT chat_id AS chatId, ai_enabled AS aiEnabled, paused_until AS pausedUntil
      FROM chat_settings
      WHERE chat_id = ?
    `)
    const row = stmt.get(chatId) as { chatId: string; aiEnabled: number; pausedUntil: string | null } | undefined
    if (!row) {
      return { chatId, aiEnabled: true, pausedUntil: null }
    }
    return {
      chatId: row.chatId,
      aiEnabled: Boolean(row.aiEnabled),
      pausedUntil: row.pausedUntil
    }
  }

  setChatAiState(chatId: string, aiEnabled: boolean, pausedUntil: string | null): void {
    const stmt = this.db.prepare(`
      INSERT INTO chat_settings (chat_id, ai_enabled, paused_until)
      VALUES (?, ?, ?)
      ON CONFLICT(chat_id) DO UPDATE SET
        ai_enabled = excluded.ai_enabled,
        paused_until = excluded.paused_until
    `)
    stmt.run(chatId, aiEnabled ? 1 : 0, pausedUntil)
  }

  listAllReminders(limit = 50): ReminderRecord[] {
    const stmt = this.db.prepare(`
      SELECT id, chat_id AS chatId, text, remind_at AS remindAt, status, created_at AS createdAt
      FROM reminders
      ORDER BY id DESC
      LIMIT ?
    `)
    return stmt.all(limit) as unknown as ReminderRecord[]
  }

  cancelReminderById(reminderId: number): boolean {
    const stmt = this.db.prepare(`
      UPDATE reminders
      SET status = 'cancelled'
      WHERE id = ? AND status = 'pending'
    `)
    return stmt.run(reminderId).changes > 0
  }

  listAllNotes(query?: string, limit = 50): NoteRecord[] {
    if (!query || !query.trim()) {
      const stmt = this.db.prepare(`
        SELECT id, chat_id AS chatId, title, content, tags, created_at AS createdAt
        FROM notes
        ORDER BY id DESC
        LIMIT ?
      `)
      return stmt.all(limit) as unknown as NoteRecord[]
    }

    const pattern = `%${query.trim()}%`
    const stmt = this.db.prepare(`
      SELECT id, chat_id AS chatId, title, content, tags, created_at AS createdAt
      FROM notes
      WHERE title LIKE ? OR content LIKE ? OR tags LIKE ?
      ORDER BY id DESC
      LIMIT ?
    `)
    return stmt.all(pattern, pattern, pattern, limit) as unknown as NoteRecord[]
  }

  deleteNoteById(noteId: number): boolean {
    const stmt = this.db.prepare(`
      DELETE FROM notes
      WHERE id = ?
    `)
    return stmt.run(noteId).changes > 0
  }

  listAllExpenses(days = 30): ExpenseRecord[] {
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000)
      .toISOString()
      .replace('T', ' ')
      .slice(0, 19)
    const stmt = this.db.prepare(`
      SELECT id, chat_id AS chatId, amount, category, description, created_at AS createdAt
      FROM expenses
      WHERE created_at >= ?
      ORDER BY created_at DESC, id DESC
    `)
    return stmt.all(since) as unknown as ExpenseRecord[]
  }

  listChats(): ChatSettingsRecord[] {
    const stmt = this.db.prepare(`
      SELECT
        c.chat_id AS chatId,
        COALESCE(cs.ai_enabled, 1) AS aiEnabled,
        cs.paused_until AS pausedUntil
      FROM (
        SELECT DISTINCT chat_id FROM messages
        UNION
        SELECT DISTINCT chat_id FROM reminders
        UNION
        SELECT DISTINCT chat_id FROM notes
        UNION
        SELECT DISTINCT chat_id FROM expenses
        UNION
        SELECT DISTINCT chat_id FROM chat_settings
      ) c
      LEFT JOIN chat_settings cs ON cs.chat_id = c.chat_id
      ORDER BY c.chat_id ASC
    `)
    const rows = stmt.all() as Array<{ chatId: string; aiEnabled: number; pausedUntil: string | null }>
    return rows.map(r => ({
      chatId: r.chatId,
      aiEnabled: Boolean(r.aiEnabled),
      pausedUntil: r.pausedUntil
    }))
  }

  logVital(chatId: string, vitalType: string, value: string, unit: string, note: string): VitalRecord {
    const stmt = this.db.prepare(`
      INSERT INTO vitals (chat_id, vital_type, value, unit, note)
      VALUES (?, ?, ?, ?, ?)
      RETURNING id, chat_id AS chatId, vital_type AS vitalType, value, unit, note, created_at AS createdAt
    `)
    return stmt.get(chatId, vitalType, value, unit, note) as unknown as VitalRecord
  }

  listVitals(chatId?: string, limit = 50): VitalRecord[] {
    if (chatId) {
      const stmt = this.db.prepare(`
        SELECT id, chat_id AS chatId, vital_type AS vitalType, value, unit, note, created_at AS createdAt
        FROM vitals
        WHERE chat_id = ?
        ORDER BY id DESC
        LIMIT ?
      `)
      return stmt.all(chatId, limit) as unknown as VitalRecord[]
    }
    const stmt = this.db.prepare(`
      SELECT id, chat_id AS chatId, vital_type AS vitalType, value, unit, note, created_at AS createdAt
      FROM vitals
      ORDER BY id DESC
      LIMIT ?
    `)
    return stmt.all(limit) as unknown as VitalRecord[]
  }

  deleteVitalById(id: number): boolean {
    return this.db.prepare('DELETE FROM vitals WHERE id = ?').run(id).changes > 0
  }

  upsertCaregiver(chatId: string, name: string, phone: string, relation: string): CaregiverRecord {
    const stmt = this.db.prepare(`
      INSERT INTO caregivers (chat_id, name, phone, relation, updated_at)
      VALUES (?, ?, ?, ?, datetime('now'))
      ON CONFLICT(chat_id) DO UPDATE SET
        name = excluded.name,
        phone = excluded.phone,
        relation = excluded.relation,
        updated_at = datetime('now')
      RETURNING chat_id AS chatId, name, phone, relation, updated_at AS updatedAt
    `)
    return stmt.get(chatId, name, phone, relation) as unknown as CaregiverRecord
  }

  getCaregiver(chatId: string): CaregiverRecord | null {
    const stmt = this.db.prepare(`
      SELECT chat_id AS chatId, name, phone, relation, updated_at AS updatedAt
      FROM caregivers
      WHERE chat_id = ?
    `)
    return (stmt.get(chatId) as unknown as CaregiverRecord | undefined) ?? null
  }

  listCaregivers(): CaregiverRecord[] {
    const stmt = this.db.prepare(`
      SELECT chat_id AS chatId, name, phone, relation, updated_at AS updatedAt
      FROM caregivers
      ORDER BY updated_at DESC
    `)
    return stmt.all() as unknown as CaregiverRecord[]
  }

  close(): void {
    this.db.close()
  }
}
