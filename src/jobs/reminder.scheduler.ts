import cron, { ScheduledTask } from 'node-cron'
import type { Logger } from 'pino'
import { ReminderService } from '../services/reminder.service'

export class ReminderScheduler {
  private task: ScheduledTask | null = null
  private running = false

  constructor(
    private readonly reminders: ReminderService,
    private readonly sendText: (chatId: string, text: string) => Promise<void>,
    private readonly logger: Logger
  ) {}

  start(): void {
    if (this.task) return

    // Check for due reminders every 30 seconds
    this.task = cron.schedule('*/30 * * * * *', () => {
      void this.tick()
    })
    this.logger.info('Reminder scheduler started (30s interval)')
  }

  async tick(): Promise<void> {
    if (this.running) return
    this.running = true

    try {
      const due = this.reminders.getDueReminders()
      for (const item of due) {
        // Simulator chats do not have a WhatsApp JID; mark sent so they don't retry forever.
        if (item.chatId.endsWith('@local')) {
          this.reminders.markSent(item.id)
          continue
        }
        try {
          await this.sendText(item.chatId, `⏰ *Reminder:* ${item.text}`)
          this.reminders.markSent(item.id)
          this.logger.info({ reminderId: item.id, chatId: item.chatId }, 'Delivered reminder')
        } catch (err) {
          this.logger.error({ err, reminderId: item.id }, 'Failed to deliver reminder')
        }
      }
    } finally {
      this.running = false
    }
  }

  stop(): void {
    this.task?.stop()
    this.task = null
  }
}
