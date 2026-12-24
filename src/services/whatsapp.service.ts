import fs from 'node:fs'
import { Boom } from '@hapi/boom'
import makeWASocket, {
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  WASocket,
  proto
} from '@whiskeysockets/baileys'
import type { Logger } from 'pino'
import qrcode from 'qrcode-terminal'

export interface InboundMessage {
  chatId: string
  text: string | null
  audioBuffer?: Buffer
  audioMimeType?: string
}

export interface WhatsAppStatus {
  state: 'connecting' | 'qr' | 'open' | 'closed'
  qr: string | null
  phoneNumber: string | null
}

export class WhatsAppService {
  private socket: WASocket | null = null
  private stopped = false
  private readonly sentMessageIds = new Set<string>()
  private status: WhatsAppStatus = { state: 'connecting', qr: null, phoneNumber: null }

  constructor(
    private readonly authDir: string,
    private readonly logger: Logger,
    private readonly onMessage: (msg: InboundMessage) => Promise<void>,
    private readonly onOwnerMessage?: (msg: InboundMessage) => Promise<void>
  ) {}

  async start(): Promise<void> {
    this.stopped = false
    const { state, saveCreds } = await useMultiFileAuthState(this.authDir)
    const { version } = await fetchLatestBaileysVersion()

    const socket = makeWASocket({
      version,
      auth: state,
      logger: this.logger.child({ module: 'baileys', level: 'warn' }),
      printQRInTerminal: false
    })

    this.socket = socket

    socket.ev.on('creds.update', saveCreds)

    socket.ev.on('connection.update', (update) => {
      const { connection, lastDisconnect, qr } = update

      if (qr) {
        this.status = { state: 'qr', qr, phoneNumber: null }
        this.logger.info('Scan the QR code below with WhatsApp -> Linked Devices:')
        qrcode.generate(qr, { small: true })
      }

      if (connection === 'open') {
        const rawId = socket.user?.id ?? null
        const phoneNumber = rawId ? rawId.split(':')[0].split('@')[0] : null
        this.status = { state: 'open', qr: null, phoneNumber }
        this.logger.info('WhatsApp connection established')
      }

      if (connection === 'close') {
        this.status = { state: 'closed', qr: null, phoneNumber: null }
        const statusCode = (lastDisconnect?.error as Boom | undefined)?.output?.statusCode
        const shouldReconnect = !this.stopped && statusCode !== DisconnectReason.loggedOut

        this.logger.warn({ statusCode, shouldReconnect }, 'WhatsApp connection closed')

        if (shouldReconnect) {
          setTimeout(() => {
            void this.start()
          }, 3000)
        } else if (statusCode === DisconnectReason.loggedOut) {
          this.logger.error('Session logged out. Delete auth_info folder and restart to re-authenticate.')
        }
      }
    })

    socket.ev.on('messages.upsert', async ({ messages, type }) => {
      if (type !== 'notify') return

      for (const msg of messages) {
        const chatId = msg.key.remoteJid
        if (!chatId) continue
        if (chatId === 'status@broadcast' || chatId.endsWith('@g.us')) continue

        const text = this.extractText(msg.message)
        const audioMsg = msg.message?.audioMessage

        if (msg.key.fromMe) {
          if (msg.key.id && this.sentMessageIds.has(msg.key.id)) {
            continue
          }
          if (this.onOwnerMessage && text) {
            try {
              await this.onOwnerMessage({ chatId, text })
            } catch (err) {
              this.logger.error({ err, chatId }, 'Failed to handle owner message')
            }
          }
          continue
        }

        if (!text && !audioMsg) continue

        let audioBuffer: Buffer | undefined
        let audioMimeType: string | undefined

        if (audioMsg) {
          try {
            const downloaded = await downloadMediaMessage(
              msg,
              'buffer',
              {},
              {
                logger: this.logger.child({ module: 'baileys-media', level: 'warn' }),
                reuploadRequest: socket.updateMediaMessage
              }
            )
            audioBuffer = Buffer.isBuffer(downloaded) ? downloaded : Buffer.from(downloaded)
            audioMimeType = audioMsg.mimetype || 'audio/ogg; codecs=opus'
          } catch (err) {
            this.logger.error({ err, chatId }, 'Failed to download WhatsApp voice note')
          }
        }

        try {
          await this.onMessage({ chatId, text, audioBuffer, audioMimeType })
        } catch (err) {
          this.logger.error({ err, chatId }, 'Failed to handle inbound message')
        }
      }
    })
  }

  async sendText(chatId: string, text: string): Promise<void> {
    if (!this.socket) {
      throw new Error('WhatsApp socket is not connected')
    }
    const sent = await this.socket.sendMessage(chatId, { text })
    this.trackSentId(sent?.key?.id)
  }

  async sendVoiceNote(chatId: string, audio: Buffer, mimetype = 'audio/wav'): Promise<void> {
    if (!this.socket) {
      throw new Error('WhatsApp socket is not connected')
    }
    const sent = await this.socket.sendMessage(chatId, {
      audio,
      mimetype,
      ptt: true
    })
    this.trackSentId(sent?.key?.id)
  }

  private trackSentId(id?: string | null): void {
    if (!id) return
    this.sentMessageIds.add(id)
    if (this.sentMessageIds.size > 500) {
      const oldest = this.sentMessageIds.values().next().value
      if (oldest) this.sentMessageIds.delete(oldest)
    }
  }

  getStatus(): WhatsAppStatus {
    return { ...this.status }
  }

  async resetAndReconnect(): Promise<void> {
    this.stop()
    fs.rmSync(this.authDir, { recursive: true, force: true })
    this.status = { state: 'connecting', qr: null, phoneNumber: null }
    await this.start()
  }

  stop(): void {
    this.stopped = true
    this.status = { state: 'closed', qr: null, phoneNumber: null }
    this.socket?.end(undefined)
    this.socket = null
  }

  private extractText(message?: proto.IMessage | null): string | null {
    if (!message) return null
    const raw =
      message.conversation ||
      message.extendedTextMessage?.text ||
      message.imageMessage?.caption ||
      message.videoMessage?.caption ||
      ''
    const trimmed = raw.trim()
    return trimmed.length > 0 ? trimmed : null
  }
}
