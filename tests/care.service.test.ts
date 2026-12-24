import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/db/database'
import { CareService } from '../src/services/care.service'

describe('CareService', () => {
  let db: AppDatabase
  const chatId = 'parent@s.whatsapp.net'

  beforeEach(() => {
    db = new AppDatabase(':memory:')
  })

  afterEach(() => {
    db.close()
  })

  it('logs and lists health vitals', () => {
    const care = new CareService(db)
    care.logVital(chatId, 'blood_pressure', '125/80', 'mmHg', 'morning')
    care.logVital(chatId, 'blood_sugar', '110', 'mg/dL', 'fasting')

    const vitals = care.getVitals(chatId)
    expect(vitals).toHaveLength(2)
    expect(vitals[0].vitalType).toBe('blood_sugar')
  })

  it('saves caregiver and dispatches WhatsApp check-in message', async () => {
    const sent: Array<{ to: string; text: string }> = []
    const care = new CareService(db, async (to, text) => {
      sent.push({ to, text })
    })

    care.saveCaregiver(chatId, 'Rahul', '+91 98765 43210', 'son')
    const result = await care.notifyCaregiver(chatId, 'I took my morning medicine', false)

    expect(result.notified).toBe(true)
    expect(result.caregiverName).toBe('Rahul')
    expect(sent).toHaveLength(1)
    expect(sent[0].to).toBe('919876543210@s.whatsapp.net')
    expect(sent[0].text).toContain('I took my morning medicine')
  })
})
