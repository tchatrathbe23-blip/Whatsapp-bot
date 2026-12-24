import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/db/database'
import { ReminderService } from '../src/services/reminder.service'

describe('ReminderService', () => {
  let db: AppDatabase
  let service: ReminderService

  beforeEach(() => {
    db = new AppDatabase(':memory:')
    service = new ReminderService(db, 'UTC')
  })

  afterEach(() => {
    db.close()
  })

  it('creates, lists, and cancels reminders', () => {
    const futureIso = new Date(Date.now() + 60 * 60 * 1000).toISOString()
    const created = service.createReminder('12345@s.whatsapp.net', 'Revise binary trees', futureIso)

    expect(created.id).toBe(1)
    expect(created.text).toBe('Revise binary trees')
    expect(created.status).toBe('pending')

    const list = service.listReminders('12345@s.whatsapp.net')
    expect(list).toHaveLength(1)

    const cancelled = service.cancelReminder('12345@s.whatsapp.net', created.id)
    expect(cancelled).toBe(true)
    expect(service.listReminders('12345@s.whatsapp.net')).toHaveLength(0)
  })

  it('rejects past reminder dates and short descriptions', () => {
    const pastIso = new Date(Date.now() - 60_000).toISOString()
    const futureIso = new Date(Date.now() + 60_000).toISOString()

    expect(() => service.createReminder('user@s.whatsapp.net', 'Test', pastIso)).toThrow(
      'Reminder time must be in the future.'
    )
    expect(() => service.createReminder('user@s.whatsapp.net', 'a', futureIso)).toThrow(
      'Reminder description must be between 2 and 200 characters.'
    )
  })

  it('returns due reminders and marks them sent', () => {
    const soonIso = new Date(Date.now() + 1_000).toISOString()
    const created = service.createReminder('user@s.whatsapp.net', 'Drink water', soonIso)

    const dueNow = service.getDueReminders(new Date(Date.now() + 5_000))
    expect(dueNow.map(r => r.id)).toContain(created.id)

    service.markSent(created.id)
    expect(service.getDueReminders(new Date(Date.now() + 5_000))).toHaveLength(0)
  })
})
