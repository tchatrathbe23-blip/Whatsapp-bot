import crypto from 'node:crypto'
import pino from 'pino'
import { describe, expect, it } from 'vitest'
import { MetaWhatsAppService } from '../src/services/meta-whatsapp.service'
import type { InboundMessage } from '../src/services/whatsapp.service'

describe('MetaWhatsAppService', () => {
  const logger = pino({ level: 'silent' })

  it('verifies Meta webhook hub challenge', () => {
    const svc = new MetaWhatsAppService(
      { accessToken: 'tok', phoneNumberId: '123', verifyToken: 'my_secret_verify' },
      logger,
      async () => {}
    )

    expect(svc.verifyWebhookChallenge('subscribe', 'my_secret_verify', '12345')).toBe('12345')
    expect(svc.verifyWebhookChallenge('subscribe', 'wrong', '12345')).toBeNull()
  })

  it('verifies X-Hub-Signature-256 HMAC when appSecret is set', () => {
    const appSecret = 'test_app_secret'
    const svc = new MetaWhatsAppService(
      { accessToken: 'tok', phoneNumberId: '123', verifyToken: 'v', appSecret },
      logger,
      async () => {}
    )

    const body = Buffer.from('{"object":"whatsapp_business_account"}')
    const validSig = 'sha256=' + crypto.createHmac('sha256', appSecret).update(body).digest('hex')

    expect(svc.verifySignature(body, validSig)).toBe(true)
    expect(svc.verifySignature(body, 'sha256=deadbeef')).toBe(false)
    expect(svc.verifySignature(body, undefined)).toBe(false)
  })

  it('parses inbound text messages from Meta webhook payload', async () => {
    const received: InboundMessage[] = []
    const svc = new MetaWhatsAppService(
      { accessToken: 'tok', phoneNumberId: '123', verifyToken: 'v' },
      logger,
      async (msg) => {
        received.push(msg)
      }
    )

    await svc.handleWebhookPayload({
      object: 'whatsapp_business_account',
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { display_phone_number: '15551234567' },
                messages: [
                  {
                    from: '919876543210',
                    type: 'text',
                    text: { body: 'Remind me at 8am to take medicine' }
                  }
                ]
              }
            }
          ]
        }
      ]
    })

    expect(received).toHaveLength(1)
    expect(received[0]).toEqual({
      chatId: '919876543210',
      text: 'Remind me at 8am to take medicine'
    })
    expect(svc.getStatus().phoneNumber).toBe('15551234567')
  })
})
