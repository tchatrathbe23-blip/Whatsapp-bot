import { AppDatabase, ReminderRecord } from '../db/database'

const MAX_ACTIVE_REMINDERS = 25

export class ReminderService {
  constructor(
    private readonly db: AppDatabase,
    private readonly defaultTimezone: string = 'Asia/Kolkata'
  ) {}

  createReminder(chatId: string, text: string, remindAtIso: string): ReminderRecord {
    const trimmed = text.trim()
    if (trimmed.length < 2 || trimmed.length > 200) {
      throw new Error('Reminder description must be between 2 and 200 characters.')
    }

    const parsedDate = new Date(remindAtIso)
    if (Number.isNaN(parsedDate.getTime())) {
      throw new Error('Invalid reminder date/time.')
    }

    if (parsedDate.getTime() <= Date.now() - 5_000) {
      throw new Error('Reminder time must be in the future.')
    }

    const existing = this.db.listPendingReminders(chatId)
    if (existing.length >= MAX_ACTIVE_REMINDERS) {
      throw new Error(`You have reached the limit of ${MAX_ACTIVE_REMINDERS} active reminders. Please cancel one first.`)
    }

    return this.db.createReminder(chatId, trimmed, parsedDate.toISOString())
  }

  listReminders(chatId: string): ReminderRecord[] {
    return this.db.listPendingReminders(chatId)
  }

  cancelReminder(chatId: string, reminderId: number): boolean {
    if (!Number.isInteger(reminderId) || reminderId <= 0) {
      throw new Error('Reminder ID must be a positive integer.')
    }
    return this.db.cancelReminder(chatId, reminderId)
  }

  getDueReminders(now: Date = new Date()): ReminderRecord[] {
    return this.db.getDueReminders(now.toISOString())
  }

  markSent(reminderId: number): void {
    this.db.markReminderSent(reminderId)
  }

  formatDate(isoDate: string): string {
    return new Intl.DateTimeFormat('en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone: this.defaultTimezone
    }).format(new Date(isoDate))
  }

  buildIcs(reminder: ReminderRecord): string {
    const start = new Date(reminder.remindAt)
    const end = new Date(start.getTime() + 30 * 60_000)
    const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
    const escaped = reminder.text.replace(/[,;\\]/g, '\\$&')

    return [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//WhatsApp Assistant//Calendar//EN',
      'BEGIN:VEVENT',
      `UID:reminder-${reminder.id}@whatsapp-assistant`,
      `DTSTAMP:${fmt(new Date())}`,
      `DTSTART:${fmt(start)}`,
      `DTEND:${fmt(end)}`,
      `SUMMARY:${escaped}`,
      'END:VEVENT',
      'END:VCALENDAR'
    ].join('\r\n')
  }
}
