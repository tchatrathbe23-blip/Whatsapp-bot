import pino from 'pino'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/db/database'
import { AiReplyProvider, MessageHandler } from '../src/handlers/message.handler'
import { CareService } from '../src/services/care.service'
import { ExpenseService } from '../src/services/expense.service'
import { NotesService } from '../src/services/notes.service'
import { ReminderService } from '../src/services/reminder.service'

describe('MessageHandler', () => {
  let db: AppDatabase
  let reminders: ReminderService
  let notes: NotesService
  let expenses: ExpenseService
  let care: CareService
  const logger = pino({ level: 'silent' })

  beforeEach(() => {
    db = new AppDatabase(':memory:')
    reminders = new ReminderService(db, 'UTC')
    notes = new NotesService(db)
    expenses = new ExpenseService(db)
    care = new CareService(db)
  })

  afterEach(() => {
    db.close()
  })

  it('handles /help, /list, /notes, /expenses, and /cancel without calling the LLM', async () => {
    let aiCalls = 0
    const mockAi: AiReplyProvider = {
      async generateReply() {
        aiCalls += 1
        return 'AI reply'
      }
    }

    const handler = new MessageHandler(db, reminders, notes, expenses, care, mockAi, logger)
    const chatId = 'user1@s.whatsapp.net'

    const helpReply = await handler.handle(chatId, '/help')
    expect(helpReply).toContain('Sahayak')

    expect(await handler.handle(chatId, '/list')).toContain('no active reminders')
    expect(await handler.handle(chatId, '/notes')).toContain('no saved notes')
    expect(await handler.handle(chatId, '/expenses')).toContain('No expenses logged')

    const futureIso = new Date(Date.now() + 60_000).toISOString()
    const created = reminders.createReminder(chatId, 'Submit assignment', futureIso)
    notes.saveNote(chatId, 'AWS', 'Focus on VPC and IAM', ['cloud'])
    expenses.logExpense(chatId, 250, 'food', 'Coffee')

    expect(await handler.handle(chatId, '/list')).toContain('Submit assignment')
    expect(await handler.handle(chatId, '/notes')).toContain('Focus on VPC and IAM')
    expect(await handler.handle(chatId, '/expenses')).toContain('250')

    const cancelReply = await handler.handle(chatId, `/cancel ${created.id}`)
    expect(cancelReply).toContain(`#${created.id} has been cancelled`)
    expect(aiCalls).toBe(0)
  })

  it('routes natural language through AI tool context and persists history', async () => {
    const mockAi: AiReplyProvider = {
      async generateReply(userMessage, _history, toolsCtx) {
        expect(userMessage).toContain('Remind me')
        const futureIso = new Date(Date.now() + 120_000).toISOString()
        await toolsCtx.createReminder('Call mom', futureIso)
        await toolsCtx.saveNote('Mom', 'Call mom in 2 minutes', ['family'])
        await toolsCtx.logExpense(100, 'coffee', 'Latte')
        return 'Got it!'
      }
    }

    const handler = new MessageHandler(db, reminders, notes, expenses, care, mockAi, logger)
    const chatId = 'user2@s.whatsapp.net'

    const reply = await handler.handle(chatId, 'Remind me in 2 minutes to call mom')
    expect(reply).toBe('Got it!')
    expect(reminders.listReminders(chatId)).toHaveLength(1)
    expect(notes.searchNotes(chatId, 'Mom')).toHaveLength(1)
    expect(expenses.getSummary(chatId, 7).total).toBe(100)
    expect(db.getRecentMessages(chatId)).toHaveLength(2)
  })

  it('supports human handoff (/pause, /bot) and owner auto-pause', async () => {
    const mockAi: AiReplyProvider = {
      async generateReply() {
        return 'AI response'
      }
    }

    const handler = new MessageHandler(db, reminders, notes, expenses, care, mockAi, logger, {
      botMode: 'all',
      botPrefix: '@bot',
      autoPauseMinutes: 30,
      maxPerMinute: 15
    })
    const chatId = 'friend@s.whatsapp.net'

    expect(await handler.handle(chatId, '/pause')).toContain('paused')
    expect(await handler.handle(chatId, 'Hey bro are you free?')).toBeNull()
    expect(await handler.handle(chatId, '/bot')).toContain('active')
    expect(await handler.handle(chatId, 'Hello AI')).toBe('AI response')

    // Simulate owner manually replying from their phone
    handler.handleOwnerActivity(chatId, 'Hey! Yeah I am free')
    expect(await handler.handle(chatId, 'Cool, call me!')).toBeNull()

    // Owner or user re-enables bot
    handler.handleOwnerActivity(chatId, '/bot')
    expect(await handler.handle(chatId, 'Hello again')).toBe('AI response')
  })

  it('respects mention mode when botMode is mention', async () => {
    const mockAi: AiReplyProvider = {
      async generateReply(msg) {
        return `Echo: ${msg}`
      }
    }

    const handler = new MessageHandler(db, reminders, notes, expenses, care, mockAi, logger, {
      botMode: 'mention',
      botPrefix: '@bot',
      autoPauseMinutes: 30,
      maxPerMinute: 15
    })
    const chatId = 'colleague@s.whatsapp.net'

    expect(await handler.handle(chatId, 'Hey, how are you?')).toBeNull()
    expect(await handler.handle(chatId, '@bot summarize this')).toBe('Echo: summarize this')
  })

  it('enforces per-user rate limiting', async () => {
    const mockAi: AiReplyProvider = {
      async generateReply() {
        return 'ok'
      }
    }
    const handler = new MessageHandler(db, reminders, notes, expenses, care, mockAi, logger, {
      botMode: 'all',
      botPrefix: '@bot',
      autoPauseMinutes: 30,
      maxPerMinute: 2
    })
    const chatId = 'spam@s.whatsapp.net'

    await handler.handle(chatId, '/help')
    await handler.handle(chatId, '/help')
    const third = await handler.handle(chatId, '/help')

    expect(third).toContain('too quickly')
  })
})
