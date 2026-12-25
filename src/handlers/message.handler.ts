import type { Logger } from 'pino'
import { AppDatabase } from '../db/database'
import { CareService } from '../services/care.service'
import { ExpenseService } from '../services/expense.service'
import type { ToolExecutionContext } from '../services/groq.service'
import { MapsService } from '../services/maps.service'
import { NotesService } from '../services/notes.service'
import { ReminderService } from '../services/reminder.service'

export interface AiReplyProvider {
  generateReply(
    userMessage: string,
    history: Array<{ role: 'user' | 'assistant'; content: string }>,
    toolsCtx: ToolExecutionContext
  ): Promise<string>
}

export interface MessageHandlerOptions {
  botMode: 'all' | 'mention'
  botPrefix: string
  autoPauseMinutes: number
  maxPerMinute: number
}

const HELP_TEXT = [
  '*Sahayak — Voice-First Family Care Companion*',
  '',
  'Speak or type in Hindi, Hinglish, or English:',
  '• "Kal subah 8 baje BP ki dawai yaad dilana"',
  '• "Mera BP 125/80 aaya hai" (log vitals)',
  '• "Save my son Rahul 919876543210 as caregiver"',
  '• "Beta ko batao main theek hoon" (family check-in)',
  '• "Spent 240 on medicines" / "Save a note"',
  '',
  'Quick commands:',
  '• */list* — active reminders',
  '• */vitals* — recent health readings',
  '• */notes* — saved notes',
  '• */expenses* — 7-day spending summary',
  '• */pause* or */bot* — pause/resume AI'
].join('\n')

export class MessageHandler {
  private readonly rateWindow = new Map<string, number[]>()
  private readonly maps = new MapsService()

  constructor(
    private readonly db: AppDatabase,
    private readonly reminders: ReminderService,
    private readonly notes: NotesService,
    private readonly expenses: ExpenseService,
    private readonly care: CareService,
    private readonly ai: AiReplyProvider,
    private readonly logger: Logger,
    private readonly options: MessageHandlerOptions = {
      botMode: 'all',
      botPrefix: '@bot',
      autoPauseMinutes: 30,
      maxPerMinute: 15
    }
  ) {}

  async handle(chatId: string, rawText: string, opts?: { isVoiceNote?: boolean }): Promise<string | null> {
    let text = rawText.trim()
    if (!text) {
      return null
    }

    // Always allow explicit resume/pause commands even when paused
    if (/^\/?(bot|resume)$/i.test(text)) {
      this.db.setChatAiState(chatId, true, null)
      return 'AI assistant is now active for this chat. Send `/help` to see what I can do.'
    }

    if (/^\/?(human|pause)$/i.test(text)) {
      this.db.setChatAiState(chatId, false, null)
      return 'AI assistant paused for this chat so you can talk directly. Send `/bot` anytime to re-enable.'
    }

    // Respect per-chat pause state
    if (this.isChatPaused(chatId)) {
      return null
    }

    // In 'mention' mode, only respond when prefixed with botPrefix, a slash command, or a voice note
    if (this.options.botMode === 'mention' && !opts?.isVoiceNote) {
      const prefixLower = this.options.botPrefix.toLowerCase()
      const isSlash = text.startsWith('/')
      const hasPrefix = text.toLowerCase().startsWith(prefixLower)
      if (!isSlash && !hasPrefix) {
        return null
      }
      if (hasPrefix) {
        text = text.slice(this.options.botPrefix.length).trim()
        if (!text) return HELP_TEXT
      }
    }

    if (this.isRateLimited(chatId)) {
      return 'You are sending messages too quickly. Please wait a minute and try again.'
    }

    // Fast deterministic commands (no LLM call needed)
    if (/^\/?(help|start)$/i.test(text)) {
      return HELP_TEXT
    }

    if (/^\/list$/i.test(text)) {
      return this.formatReminderList(chatId)
    }

    if (/^\/notes$/i.test(text)) {
      return this.formatNotesList(chatId)
    }

    if (/^\/expenses$/i.test(text)) {
      return this.formatExpenseSummary(chatId)
    }

    if (/^\/vitals$/i.test(text)) {
      return this.formatVitalsList(chatId)
    }

    const cancelMatch = text.match(/^\/cancel\s+(\d+)$/i)
    if (cancelMatch) {
      const id = Number(cancelMatch[1])
      const ok = this.reminders.cancelReminder(chatId, id)
      return ok
        ? `Reminder #${id} has been cancelled.`
        : `No active reminder found with ID #${id}.`
    }

    // Natural-language handling via Groq LLM + tool calling
    const history = this.db.getRecentMessages(chatId, 8)
    this.db.appendMessage(chatId, 'user', text)

    const toolsCtx: ToolExecutionContext = {
      createReminder: async (desc, remindAtIso) => {
        const created = this.reminders.createReminder(chatId, desc, remindAtIso)
        return {
          id: created.id,
          text: created.text,
          formattedTime: this.reminders.formatDate(created.remindAt)
        }
      },
      listReminders: async () => {
        return this.reminders.listReminders(chatId).map(r => ({
          id: r.id,
          text: r.text,
          formattedTime: this.reminders.formatDate(r.remindAt)
        }))
      },
      cancelReminder: async (reminderId) => {
        const cancelled = this.reminders.cancelReminder(chatId, reminderId)
        return { cancelled, reminderId }
      },
      saveNote: async (title, content, tags) => {
        const saved = this.notes.saveNote(chatId, title, content, tags)
        return { id: saved.id, title: saved.title, tags: saved.tags }
      },
      searchNotes: async (query) => {
        return this.notes.searchNotes(chatId, query).map(n => ({
          id: n.id,
          title: n.title,
          content: n.content,
          tags: n.tags
        }))
      },
      updateNote: async (noteId, title, content, tags) => {
        const updated = this.notes.updateNote(chatId, noteId, title, content, tags)
        return updated ? { updated: true, note: updated } : { updated: false, error: 'Note not found' }
      },
      deleteNote: async (noteId) => {
        const deleted = this.notes.deleteNote(chatId, noteId)
        return { deleted, noteId }
      },
      logExpense: async (amount, category, description) => {
        const logged = this.expenses.logExpense(chatId, amount, category, description)
        return {
          id: logged.id,
          amount: logged.amount,
          category: logged.category,
          description: logged.description
        }
      },
      getExpenseSummary: async (days) => {
        return this.expenses.getSummary(chatId, days)
      },
      logVital: async (vitalType, value, unit, note) => {
        return this.care.logVital(chatId, vitalType, value, unit, note)
      },
      getVitalsSummary: async () => {
        return this.care.getVitals(chatId)
      },
      saveCaregiver: async (name, phone, relation) => {
        return this.care.saveCaregiver(chatId, name, phone, relation)
      },
      notifyCaregiver: async (message, urgent) => {
        return this.care.notifyCaregiver(chatId, message, urgent)
      },
      findPlaces: async (query, city) => {
        return this.maps.findPlaces(query, city, chatId)
      },
      getDistance: async (origin, destination) => {
        return this.maps.getDistance(origin, destination)
      },
      getBookingLinks: async ({ type, query, origin, destination, city, date }) => {
        if (type === 'movie' || type === 'concert') {
          const citySlug = (city || 'mumbai').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'mumbai'
          const bmsCat = type === 'movie' ? 'movies' : 'events'
          const q = encodeURIComponent((query || '').trim())
          return {
            bookMyShowUrl: `https://in.bookmyshow.com/explore/${bmsCat}-${citySlug}${q ? `?q=${q}` : ''}`
          }
        }
        if (type === 'train') {
          const from = encodeURIComponent((origin || '').trim())
          const to = encodeURIComponent((destination || '').trim())
          return {
            irctcUrl: 'https://www.irctc.co.in/nget/train-search',
            confirmTktUrl: from && to
              ? `https://www.confirmtkt.com/rbooking-d/trains/from-${from}-to-${to}`
              : 'https://www.confirmtkt.com/'
          }
        }
        const from = (origin || '').trim()
        const to = (destination || '').trim()
        const q = `Flights from ${from} to ${to}${date ? ` on ${date}` : ''}`
        return {
          googleFlightsUrl: `https://www.google.com/travel/flights?q=${encodeURIComponent(q)}`,
          skyscannerUrl: from && to
            ? `https://www.skyscanner.co.in/transport/flights/${encodeURIComponent(from.toLowerCase())}/${encodeURIComponent(to.toLowerCase())}/`
            : 'https://www.skyscanner.co.in/'
        }
      },
      requestHuman: async (reason) => {
        this.db.setChatAiState(chatId, false, null)
        this.logger.info({ chatId, reason }, 'AI paused via human handoff request')
        return { paused: true, message: 'AI paused for this chat. A human will respond.' }
      }
    }

    try {
      const reply = await this.ai.generateReply(text, history, toolsCtx)
      this.db.appendMessage(chatId, 'assistant', reply)
      return reply
    } catch (err) {
      this.logger.error({ err, chatId }, 'AI reply generation failed')
      return 'Sorry, I hit a temporary error processing that request. Try `/help` for quick commands.'
    }
  }

  handleOwnerActivity(chatId: string, rawText: string): void {
    const text = rawText.trim()
    if (/^\/?(bot|resume)$/i.test(text)) {
      this.db.setChatAiState(chatId, true, null)
      this.logger.info({ chatId }, 'Owner re-enabled AI for chat')
      return
    }
    if (/^\/?(human|pause)$/i.test(text)) {
      this.db.setChatAiState(chatId, false, null)
      this.logger.info({ chatId }, 'Owner paused AI for chat')
      return
    }
    if (this.options.autoPauseMinutes > 0) {
      const pausedUntil = new Date(Date.now() + this.options.autoPauseMinutes * 60_000).toISOString()
      this.db.setChatAiState(chatId, true, pausedUntil)
      this.logger.info({ chatId, pausedUntil }, 'Auto-paused AI after owner manual reply')
    }
  }

  private isChatPaused(chatId: string): boolean {
    const settings = this.db.getChatSettings(chatId)
    if (!settings.aiEnabled) {
      return true
    }
    if (settings.pausedUntil) {
      if (new Date(settings.pausedUntil).getTime() > Date.now()) {
        return true
      }
      this.db.setChatAiState(chatId, true, null)
    }
    return false
  }

  private formatReminderList(chatId: string): string {
    const items = this.reminders.listReminders(chatId)
    if (items.length === 0) {
      return 'You have no active reminders.'
    }
    const lines = items.map(
      item => `• *#${item.id}* (${this.reminders.formatDate(item.remindAt)}) — ${item.text}`
    )
    return `Here are your active reminders:\n\n${lines.join('\n')}`
  }

  private formatNotesList(chatId: string): string {
    const items = this.notes.searchNotes(chatId)
    if (items.length === 0) {
      return 'You have no saved notes yet.'
    }
    const lines = items.map(
      item => `• *#${item.id} ${item.title}*: ${item.content}${item.tags ? ` [${item.tags}]` : ''}`
    )
    return `Here are your recent notes:\n\n${lines.join('\n')}`
  }

  private formatExpenseSummary(chatId: string): string {
    const summary = this.expenses.getSummary(chatId, 7)
    if (summary.count === 0) {
      return 'No expenses logged in the last 7 days.'
    }
    const cats = summary.byCategory
      .map(c => `• ${c.category}: *${c.total}*`)
      .join('\n')
    return `7-day spending total: *${summary.total}* (${summary.count} entries)\n\n${cats}`
  }

  private formatVitalsList(chatId: string): string {
    const items = this.care.getVitals(chatId)
    if (items.length === 0) {
      return 'No health vitals logged yet.'
    }
    const lines = items.map(
      v => `• *${v.vitalType.replace(/_/g, ' ')}*: ${v.value}${v.unit ? ` ${v.unit}` : ''}${v.note ? ` (${v.note})` : ''}`
    )
    return `Here are your recent health readings:\n\n${lines.join('\n')}`
  }

  private isRateLimited(chatId: string): boolean {
    const now = Date.now()
    const windowStart = now - 60_000
    const timestamps = (this.rateWindow.get(chatId) ?? []).filter(ts => ts > windowStart)
    if (timestamps.length >= this.options.maxPerMinute) {
      this.rateWindow.set(chatId, timestamps)
      return true
    }
    timestamps.push(now)
    this.rateWindow.set(chatId, timestamps)
    return false
  }
}
