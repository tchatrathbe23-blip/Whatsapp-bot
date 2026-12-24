import crypto from 'node:crypto'
import type { Logger } from 'pino'
import type { InboundMessage, WhatsAppStatus } from './whatsapp.service'

export interface MetaWhatsAppConfig {
  accessToken: string
  phoneNumberId: string
  verifyToken: string
  appSecret?: string
  displayPhoneNumber?: string
}

interface MetaWebhookPayload {
  object?: string
  entry?: Array<{
    changes?: Array<{
      value?: {
        metadata?: {
          display_phone_number?: string
          phone_number_id?: string
        }
        messages?: Array<{
          from?: string
          id?: string
          type?: string
          text?: { body?: string }
          audio?: { id?: string; mime_type?: string }
        }>
      }
    }>
  }>
}

const GRAPH_API_BASE = 'https://graph.facebook.com/v21.0'

export class MetaWhatsAppService {
  private displayPhone: string | null

  constructor(
    private readonly config: MetaWhatsAppConfig,
    private readonly logger: Logger,
    private readonly onMessage: (msg: InboundMessage) => Promise<void>
  ) {
    this.displayPhone = config.displayPhoneNumber ?? null
  }

  getStatus(): WhatsAppStatus {
    return {
      state: 'open',
      qr: null,
      phoneNumber: this.displayPhone
    }
  }

  verifyWebhookChallenge(mode: string | null, token: string | null, challenge: string | null): string | null {
    if (mode === 'subscribe' && token === this.config.verifyToken && challenge) {
      return challenge
    }
    return null
  }

  verifySignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
    if (!this.config.appSecret) {
      return true
    }
    if (!signatureHeader || !signatureHeader.startsWith('sha256=')) {
      return false
    }
    const expected = 'sha256=' + crypto.createHmac('sha256', this.config.appSecret).update(rawBody).digest('hex')
    const sigBuf = Buffer.from(signatureHeader)
    const expBuf = Buffer.from(expected)
    if (sigBuf.length !== expBuf.length) {
      return false
    }
    return crypto.timingSafeEqual(sigBuf, expBuf)
  }

  async handleWebhookPayload(payload: MetaWebhookPayload): Promise<void> {
    if (payload.object !== 'whatsapp_business_account' || !Array.isArray(payload.entry)) {
      return
    }

    for (const entry of payload.entry) {
      for (const change of entry.changes ?? []) {
        const value = change.value
        if (!value) continue

        if (value.metadata?.display_phone_number) {
          this.displayPhone = value.metadata.display_phone_number.replace(/[^\d]/g, '')
        }

        for (const msg of value.messages ?? []) {
          const from = msg.from
          if (!from) continue

          if (msg.type === 'text' && msg.text?.body?.trim()) {
            await this.onMessage({
              chatId: from,
              text: msg.text.body.trim()
            })
            continue
          }

          if (msg.type === 'audio' && msg.audio?.id) {
            try {
              const downloaded = await this.downloadMedia(msg.audio.id)
              await this.onMessage({
                chatId: from,
                text: null,
                audioBuffer: downloaded.buffer,
                audioMimeType: msg.audio.mime_type || downloaded.mimeType
              })
            } catch (err) {
              this.logger.error({ err, from, mediaId: msg.audio.id }, 'Failed to download Meta WhatsApp audio')
            }
          }
        }
      }
    }
  }

  async sendText(to: string, text: string): Promise<void> {
    const cleanTo = to.replace(/@s\.whatsapp\.net$/i, '').replace(/[^\d]/g, '')
    const res = await fetch(`${GRAPH_API_BASE}/${this.config.phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: cleanTo,
        type: 'text',
        text: { body: text }
      })
    })

    if (!res.ok) {
      const errText = await res.text()
      throw new Error(`Meta Graph API sendText failed (${res.status}): ${errText}`)
    }
  }

  async sendVoiceNote(to: string, audio: Buffer, mimeType = 'audio/wav'): Promise<void> {
    const cleanTo = to.replace(/@s\.whatsapp\.net$/i, '').replace(/[^\d]/g, '')
    const form = new FormData()
    form.append('messaging_product', 'whatsapp')
    form.append('type', mimeType)
    form.append('file', new Blob([new Uint8Array(audio)], { type: mimeType }), 'reply.wav')

    const uploadRes = await fetch(`${GRAPH_API_BASE}/${this.config.phoneNumberId}/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.config.accessToken}` },
      body: form
    })

    if (!uploadRes.ok) {
      const errText = await uploadRes.text()
      throw new Error(`Meta media upload failed (${uploadRes.status}): ${errText}`)
    }

    const uploaded = (await uploadRes.json()) as { id?: string }
    if (!uploaded.id) {
      throw new Error('Meta media upload did not return a media ID')
    }

    const sendRes = await fetch(`${GRAPH_API_BASE}/${this.config.phoneNumberId}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.accessToken}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to: cleanTo,
        type: 'audio',
        audio: { id: uploaded.id }
      })
    })

    if (!sendRes.ok) {
      const errText = await sendRes.text()
      throw new Error(`Meta Graph API sendVoiceNote failed (${sendRes.status}): ${errText}`)
    }
  }

  private async downloadMedia(mediaId: string): Promise<{ buffer: Buffer; mimeType: string }> {
    const metaRes = await fetch(`${GRAPH_API_BASE}/${mediaId}`, {
      headers: { Authorization: `Bearer ${this.config.accessToken}` }
    })
    if (!metaRes.ok) {
      throw new Error(`Meta media lookup failed (${metaRes.status})`)
    }
    const metaJson = (await metaRes.json()) as { url?: string; mime_type?: string }
    if (!metaJson.url) {
      throw new Error('Meta media lookup returned no URL')
    }

    const binRes = await fetch(metaJson.url, {
      headers: { Authorization: `Bearer ${this.config.accessToken}` }
    })
    if (!binRes.ok) {
      throw new Error(`Meta media download failed (${binRes.status})`)
    }
    const arr = await binRes.arrayBuffer()
    return {
      buffer: Buffer.from(arr),
      mimeType: metaJson.mime_type || 'audio/ogg'
    }
  }
}
