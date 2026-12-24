import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import type { Logger } from 'pino'
import { AppDatabase } from '../db/database'
import { MessageHandler } from '../handlers/message.handler'
import type { MetaWhatsAppService } from '../services/meta-whatsapp.service'
import type { VoiceService } from '../services/voice.service'
import type { WhatsAppStatus } from '../services/whatsapp.service'

export interface WebServerDeps {
  port: number
  db: AppDatabase
  messageHandler: MessageHandler
  voiceService?: VoiceService
  metaWhatsApp?: MetaWhatsAppService
  getWhatsAppStatus: () => WhatsAppStatus
  reconnectWhatsApp?: () => Promise<void>
  botMode: 'all' | 'mention'
  autoPauseMinutes: number
  logger: Logger
}

export class WebServer {
  private server: http.Server | null = null
  private readonly publicDir: string

  constructor(private readonly deps: WebServerDeps) {
    this.publicDir = path.resolve(process.cwd(), 'public')
  }

  start(): Promise<void> {
    return new Promise((resolve) => {
      this.server = http.createServer((req, res) => {
        void this.handleRequest(req, res)
      })
      this.server.listen(this.deps.port, () => {
        this.deps.logger.info({ url: `http://localhost:${this.deps.port}` }, 'Web dashboard listening')
        resolve()
      })
    })
  }

  stop(): void {
    this.server?.close()
    this.server = null
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const url = new URL(req.url || '/', `http://localhost:${this.deps.port}`)
    const method = req.method || 'GET'

    try {
      if (url.pathname === '/webhook') {
        if (!this.deps.metaWhatsApp) {
          this.sendJson(res, 404, { error: 'Meta WhatsApp webhook is not enabled' })
          return
        }
        if (method === 'GET') {
          const challenge = this.deps.metaWhatsApp.verifyWebhookChallenge(
            url.searchParams.get('hub.mode'),
            url.searchParams.get('hub.verify_token'),
            url.searchParams.get('hub.challenge')
          )
          if (!challenge) {
            this.sendJson(res, 403, { error: 'Invalid webhook verification token' })
            return
          }
          res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' })
          res.end(challenge)
          return
        }
        if (method === 'POST') {
          const rawBuf = await this.readRawBody(req, 500_000)
          const sigHeader = req.headers['x-hub-signature-256']
          const sig = Array.isArray(sigHeader) ? sigHeader[0] : sigHeader
          if (!this.deps.metaWhatsApp.verifySignature(rawBuf, sig)) {
            this.sendJson(res, 401, { error: 'Invalid webhook signature' })
            return
          }
          const payload = JSON.parse(rawBuf.toString('utf-8')) as Record<string, unknown>
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' })
          res.end(JSON.stringify({ ok: true }))
          void this.deps.metaWhatsApp.handleWebhookPayload(payload).catch((err) => {
            this.deps.logger.error({ err }, 'Failed to process Meta webhook payload')
          })
          return
        }
      }

      if (method === 'GET' && !url.pathname.startsWith('/api/')) {
        const safeRel = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\/+/, '')
        const filePath = path.resolve(this.publicDir, safeRel)
        if (filePath.startsWith(this.publicDir) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
          const ext = path.extname(filePath).toLowerCase()
          const contentTypes: Record<string, string> = {
            '.html': 'text/html; charset=utf-8',
            '.js': 'application/javascript; charset=utf-8',
            '.css': 'text/css; charset=utf-8',
            '.svg': 'image/svg+xml',
            '.png': 'image/png',
            '.json': 'application/json; charset=utf-8'
          }
          res.writeHead(200, { 'Content-Type': contentTypes[ext] || 'application/octet-stream' })
          res.end(fs.readFileSync(filePath))
          return
        }
      }

      if (method === 'GET' && url.pathname === '/api/status') {
        const isLocal = this.isLocalRequest(req)
        const wa = this.deps.getWhatsAppStatus()
        const reminders = this.deps.db.listAllReminders(100)
        const notes = this.deps.db.listAllNotes(undefined, 100)
        const expenses = this.deps.db.listAllExpenses(30)
        const vitals = this.deps.db.listVitals(undefined, 100)
        const caregivers = this.deps.db.listCaregivers()
        const chats = this.deps.db.listChats()

        this.sendJson(res, 200, {
          whatsapp: {
            state: wa.state,
            qr: isLocal ? wa.qr : null,
            phoneNumber: wa.phoneNumber,
            isOwnerLocal: isLocal
          },
          botMode: this.deps.botMode,
          autoPauseMinutes: this.deps.autoPauseMinutes,
          stats: {
            pendingReminders: reminders.filter(r => r.status === 'pending').length,
            notesCount: notes.length,
            expensesTotal30d: Math.round(expenses.reduce((acc, e) => acc + e.amount, 0) * 100) / 100,
            vitalsCount: vitals.length,
            caregiversCount: caregivers.length,
            chatsCount: chats.length
          }
        })
        return
      }

      if (method === 'POST' && url.pathname === '/api/simulate') {
        const body = await this.readJsonBody(req)
        const message = typeof body.message === 'string' ? body.message : ''
        const chatId = typeof body.chatId === 'string' && body.chatId.trim()
          ? body.chatId.trim()
          : 'web-simulator@local'

        if (!message.trim()) {
          this.sendJson(res, 400, { error: 'Message is required' })
          return
        }

        const reply = await this.deps.messageHandler.handle(chatId, message)
        this.sendJson(res, 200, {
          chatId,
          reply,
          paused: reply === null
        })
        return
      }

      if (method === 'POST' && url.pathname === '/api/simulate-voice') {
        if (!this.deps.voiceService) {
          this.sendJson(res, 400, { error: 'Voice service is not configured' })
          return
        }
        const body = await this.readJsonBody(req, 5_000_000)
        const audioBase64 = typeof body.audioBase64 === 'string' ? body.audioBase64 : ''
        const mimeType = typeof body.mimeType === 'string' ? body.mimeType : 'audio/webm'
        const chatId = typeof body.chatId === 'string' && body.chatId.trim()
          ? body.chatId.trim()
          : 'voice-demo@local'

        if (!audioBase64) {
          this.sendJson(res, 400, { error: 'audioBase64 is required' })
          return
        }

        const ext = mimeType.includes('mp4') ? 'm4a' : mimeType.includes('ogg') ? 'ogg' : 'webm'
        const buffer = Buffer.from(audioBase64, 'base64')
        const transcript = await this.deps.voiceService.transcribe(buffer, `recording.${ext}`, mimeType)

        if (!transcript) {
          this.sendJson(res, 200, {
            chatId,
            transcript: '',
            reply: 'I could not hear anything clearly. Please try speaking again.',
            paused: false,
            audioBase64: null
          })
          return
        }

        const reply = await this.deps.messageHandler.handle(chatId, transcript)
        const speech = reply ? await this.deps.voiceService.synthesize(reply) : null

        this.sendJson(res, 200, {
          chatId,
          transcript,
          reply,
          paused: reply === null,
          audioBase64: speech ? speech.buffer.toString('base64') : null,
          audioMimeType: speech?.mimeType ?? null
        })
        return
      }

      if (method === 'GET' && url.pathname === '/api/reminders') {
        this.sendJson(res, 200, { items: this.deps.db.listAllReminders(100) })
        return
      }

      const icsMatch = url.pathname.match(/^\/api\/reminders\/(\d+)\/ics$/)
      if (method === 'GET' && icsMatch) {
        const id = Number(icsMatch[1])
        const item = this.deps.db.listAllReminders(200).find(r => r.id === id)
        if (!item) {
          this.sendJson(res, 404, { error: 'Reminder not found' })
          return
        }
        const start = new Date(item.remindAt)
        const end = new Date(start.getTime() + 30 * 60_000)
        const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
        const ics = [
          'BEGIN:VCALENDAR',
          'VERSION:2.0',
          'PRODID:-//WhatsApp Assistant//Calendar//EN',
          'BEGIN:VEVENT',
          `UID:reminder-${item.id}@whatsapp-assistant`,
          `DTSTAMP:${fmt(new Date())}`,
          `DTSTART:${fmt(start)}`,
          `DTEND:${fmt(end)}`,
          `SUMMARY:${item.text.replace(/[,;\\]/g, '\\$&')}`,
          'END:VEVENT',
          'END:VCALENDAR'
        ].join('\r\n')
        res.writeHead(200, {
          'Content-Type': 'text/calendar; charset=utf-8',
          'Content-Disposition': `attachment; filename="reminder-${item.id}.ics"`
        })
        res.end(ics)
        return
      }

      const reminderMatch = url.pathname.match(/^\/api\/reminders\/(\d+)$/)
      if (method === 'DELETE' && reminderMatch) {
        const ok = this.deps.db.cancelReminderById(Number(reminderMatch[1]))
        this.sendJson(res, ok ? 200 : 404, { cancelled: ok })
        return
      }

      if (method === 'GET' && url.pathname === '/api/notes') {
        const query = url.searchParams.get('q') ?? undefined
        this.sendJson(res, 200, { items: this.deps.db.listAllNotes(query, 100) })
        return
      }

      const noteMatch = url.pathname.match(/^\/api\/notes\/(\d+)$/)
      if (method === 'DELETE' && noteMatch) {
        const ok = this.deps.db.deleteNoteById(Number(noteMatch[1]))
        this.sendJson(res, ok ? 200 : 404, { deleted: ok })
        return
      }

      if (method === 'GET' && url.pathname === '/api/expenses') {
        const items = this.deps.db.listAllExpenses(30)
        const byCategoryMap = new Map<string, number>()
        let total = 0
        for (const item of items) {
          total += item.amount
          byCategoryMap.set(item.category, (byCategoryMap.get(item.category) ?? 0) + item.amount)
        }
        const byCategory = Array.from(byCategoryMap.entries())
          .map(([category, amount]) => ({ category, total: Math.round(amount * 100) / 100 }))
          .sort((a, b) => b.total - a.total)

        this.sendJson(res, 200, {
          total: Math.round(total * 100) / 100,
          byCategory,
          items
        })
        return
      }

      if (method === 'GET' && url.pathname === '/api/vitals') {
        this.sendJson(res, 200, { items: this.deps.db.listVitals(undefined, 100) })
        return
      }

      const vitalMatch = url.pathname.match(/^\/api\/vitals\/(\d+)$/)
      if (method === 'DELETE' && vitalMatch) {
        const ok = this.deps.db.deleteVitalById(Number(vitalMatch[1]))
        this.sendJson(res, ok ? 200 : 404, { deleted: ok })
        return
      }

      if (method === 'GET' && url.pathname === '/api/caregivers') {
        this.sendJson(res, 200, { items: this.deps.db.listCaregivers() })
        return
      }

      if (method === 'GET' && url.pathname === '/api/chats') {
        this.sendJson(res, 200, { items: this.deps.db.listChats() })
        return
      }

      const chatToggleMatch = url.pathname.match(/^\/api\/chats\/(.+)\/toggle$/)
      if (method === 'POST' && chatToggleMatch) {
        const chatId = decodeURIComponent(chatToggleMatch[1])
        const body = await this.readJsonBody(req)
        const aiEnabled = Boolean(body.aiEnabled)
        this.deps.db.setChatAiState(chatId, aiEnabled, null)
        this.sendJson(res, 200, { chatId, aiEnabled })
        return
      }

      if (method === 'POST' && url.pathname === '/api/whatsapp/reconnect') {
        if (!this.isLocalRequest(req)) {
          this.sendJson(res, 403, { error: 'QR pairing is only available on localhost' })
          return
        }
        if (!this.deps.reconnectWhatsApp) {
          this.sendJson(res, 400, { error: 'Reconnect handler not configured' })
          return
        }
        await this.deps.reconnectWhatsApp()
        this.sendJson(res, 200, { ok: true })
        return
      }

      this.sendJson(res, 404, { error: 'Not found' })
    } catch (err) {
      this.deps.logger.error({ err, path: url.pathname }, 'Web request error')
      this.sendJson(res, 500, { error: 'Internal server error' })
    }
  }

  private isLocalRequest(req: http.IncomingMessage): boolean {
    if (req.headers['x-forwarded-host'] || req.headers['x-forwarded-for']) {
      return false
    }
    const host = (req.headers.host || '').toLowerCase()
    return host.startsWith('localhost') || host.startsWith('127.0.0.1')
  }

  private sendJson(res: http.ServerResponse, status: number, data: unknown): void {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(data))
  }

  private readRawBody(req: http.IncomingMessage, maxBytes = 100_000): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = []
      let total = 0
      req.on('data', (chunk: Buffer) => {
        total += chunk.length
        if (total > maxBytes) {
          reject(new Error('Payload too large'))
          return
        }
        chunks.push(chunk)
      })
      req.on('end', () => resolve(Buffer.concat(chunks)))
      req.on('error', reject)
    })
  }

  private readJsonBody(req: http.IncomingMessage, maxBytes = 100_000): Promise<Record<string, unknown>> {
    return new Promise((resolve, reject) => {
      let raw = ''
      req.on('data', chunk => {
        raw += chunk
        if (raw.length > maxBytes) {
          reject(new Error('Payload too large'))
        }
      })
      req.on('end', () => {
        if (!raw.trim()) return resolve({})
        try {
          resolve(JSON.parse(raw) as Record<string, unknown>)
        } catch {
          reject(new Error('Invalid JSON'))
        }
      })
      req.on('error', reject)
    })
  }
}
