import { AppDatabase, CaregiverRecord, VitalRecord } from '../db/database'

export class CareService {
  constructor(
    private readonly db: AppDatabase,
    private readonly sendWhatsAppText?: (chatId: string, text: string) => Promise<void>
  ) {}

  logVital(
    chatId: string,
    vitalType: string,
    value: string,
    unit = '',
    note = ''
  ): VitalRecord {
    const cleanType = vitalType.trim().toLowerCase()
    const cleanValue = value.trim()
    if (!cleanType || !cleanValue) {
      throw new Error('Vital type and reading value are required.')
    }
    return this.db.logVital(chatId, cleanType, cleanValue, unit.trim(), note.trim())
  }

  getVitals(chatId: string, limit = 15): VitalRecord[] {
    return this.db.listVitals(chatId, limit)
  }

  saveCaregiver(chatId: string, name: string, phone: string, relation = 'family'): CaregiverRecord {
    const cleanName = name.trim()
    const cleanPhone = phone.replace(/[^\d]/g, '')
    if (!cleanName) {
      throw new Error('Caregiver name is required.')
    }
    if (cleanPhone.length < 10 || cleanPhone.length > 15) {
      throw new Error('Caregiver phone must include country code and 10-15 digits (e.g. 919876543210).')
    }
    return this.db.upsertCaregiver(chatId, cleanName, cleanPhone, relation.trim() || 'family')
  }

  getCaregiver(chatId: string): CaregiverRecord | null {
    return this.db.getCaregiver(chatId)
  }

  async notifyCaregiver(chatId: string, message: string, urgent = false): Promise<{
    notified: boolean
    caregiverName?: string
    reason?: string
  }> {
    const caregiver = this.db.getCaregiver(chatId)
    if (!caregiver) {
      return {
        notified: false,
        reason: 'No caregiver contact saved yet. Ask the user for their family member name and phone number.'
      }
    }

    const prefix = urgent ? '🚨 *URGENT Family Check-In*' : '💚 *Family Check-In*'
    const payload = `${prefix}\nFrom: ${chatId}\nMessage: ${message.trim()}`
    const targetJid = `${caregiver.phone}@s.whatsapp.net`

    if (this.sendWhatsAppText) {
      try {
        await this.sendWhatsAppText(targetJid, payload)
        return { notified: true, caregiverName: caregiver.name }
      } catch {
        return {
          notified: false,
          caregiverName: caregiver.name,
          reason: 'WhatsApp is currently disconnected in simulator mode; alert was recorded.'
        }
      }
    }

    return {
      notified: false,
      caregiverName: caregiver.name,
      reason: 'Recorded in simulator mode.'
    }
  }
}
