import pino from 'pino'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/db/database'
import { AiReplyProvider, MessageHandler } from '../src/handlers/message.handler'
import { WebServer } from '../src/server/web.server'
import { CareService } from '../src/services/care.service'
import { ExpenseService } from '../src/services/expense.service'
import { NotesService } from '../src/services/notes.service'
import { ReminderService } from '../src/services/reminder.service'

describe('WebServer API', () => {
  let db: AppDatabase
  let server: WebServer
  const port = 34567

  beforeEach(async () => {
    db = new AppDatabase(':memory:')
    const logger = pino({ level: 'silent' })
    const reminders = new ReminderService(db, 'UTC')
    const notes = new NotesService(db)
    const expenses = new ExpenseService(db)
    const care = new CareService(db)
    const mockAi: AiReplyProvider = {
      async generateReply(msg) {
        return `Mocked AI: ${msg}`
      }
    }
    const messageHandler = new MessageHandler(db, reminders, notes, expenses, care, mockAi, logger)

    server = new WebServer({
      port,
      db,
      messageHandler,
      getWhatsAppStatus: () => ({ state: 'qr', qr: 'secret-qr-data', phoneNumber: null }),
      botMode: 'all',
      autoPauseMinutes: 30,
      logger
    })
    await server.start()
  })

  afterEach(() => {
    server.stop()
    db.close()
  })

  it('serves dashboard HTML, status (with QR hidden on forwarded requests), and simulator endpoints', async () => {
    const htmlRes = await fetch(`http://localhost:${port}/`)
    expect(htmlRes.status).toBe(200)
    expect(await htmlRes.text()).toContain('WhatsApp AI Assistant')

    const localStatusRes = await fetch(`http://localhost:${port}/api/status`)
    expect(localStatusRes.status).toBe(200)
    const localJson = await localStatusRes.json()
    expect(localJson.whatsapp.qr).toBe('secret-qr-data')

    const publicStatusRes = await fetch(`http://localhost:${port}/api/status`, {
      headers: { 'x-forwarded-host': 'my-app.onrender.com' }
    })
    const publicJson = await publicStatusRes.json()
    expect(publicJson.whatsapp.qr).toBeNull()
    expect(publicJson.whatsapp.isOwnerLocal).toBe(false)

    const simRes = await fetch(`http://localhost:${port}/api/simulate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: 'Hello bot' })
    })
    expect(simRes.status).toBe(200)
    const simJson = await simRes.json()
    expect(simJson.reply).toBe('Mocked AI: Hello bot')
  })
})
