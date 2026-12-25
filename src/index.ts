import { createLogger, loadEnv } from './config/env'
import { AppDatabase } from './db/database'
import { MessageHandler } from './handlers/message.handler'
import { ReminderScheduler } from './jobs/reminder.scheduler'
import { WebServer } from './server/web.server'
import { CareService } from './services/care.service'
import { ExpenseService } from './services/expense.service'
import { GroqService } from './services/groq.service'
import { MetaWhatsAppService } from './services/meta-whatsapp.service'
import { NotesService } from './services/notes.service'
import { ReminderService } from './services/reminder.service'
import { VoiceService } from './services/voice.service'
import { InboundMessage, WhatsAppService } from './services/whatsapp.service'
import { openBrowserOnce } from './utils/browser'

async function main(): Promise<void> {
  const env = loadEnv()
  const logger = createLogger(env.LOG_LEVEL)

  const db = new AppDatabase(env.DB_PATH)
  const reminderService = new ReminderService(db, env.DEFAULT_TIMEZONE)
  const notesService = new NotesService(db)
  const expenseService = new ExpenseService(db)
  const groqService = new GroqService(env.GROQ_API_KEY, env.GROQ_MODEL, env.DEFAULT_TIMEZONE)
  const voiceService = new VoiceService(env.GROQ_API_KEY, logger)

  let sendWhatsAppText!: (chatId: string, text: string) => Promise<void>
  let sendWhatsAppVoice!: (chatId: string, audio: Buffer, mimeType?: string) => Promise<void>

  const careService = new CareService(db, (chatId, text) => sendWhatsAppText(chatId, text))

  const messageHandler = new MessageHandler(
    db,
    reminderService,
    notesService,
    expenseService,
    careService,
    groqService,
    logger,
    {
      botMode: env.BOT_MODE,
      botPrefix: env.BOT_PREFIX,
      autoPauseMinutes: env.AUTO_PAUSE_MINUTES,
      maxPerMinute: env.RATE_LIMIT_PER_MINUTE
    }
  )

  const handleInbound = async ({ chatId, text, audioBuffer, audioMimeType }: InboundMessage) => {
    let inputText = text
    const isVoiceNote = Boolean(audioBuffer)

    if (audioBuffer) {
      const transcript = await voiceService.transcribe(audioBuffer, 'voice.ogg', audioMimeType || 'audio/ogg')
      if (!transcript) {
        await sendWhatsAppText(chatId, 'Sorry, I could not hear that clearly. Please try speaking again.')
        return
      }
      logger.info({ chatId, transcript }, 'Transcribed WhatsApp voice note')
      inputText = transcript
    }

    if (!inputText) return

    const reply = await messageHandler.handle(chatId, inputText, { isVoiceNote })
    if (reply !== null) {
      await sendWhatsAppText(chatId, reply)
      if (isVoiceNote) {
        const speech = await voiceService.synthesize(reply)
        if (speech) {
          await sendWhatsAppVoice(chatId, speech.buffer, speech.mimeType)
        }
      }
    }
  }

  let baileys: WhatsAppService | undefined
  let meta: MetaWhatsAppService | undefined

  if (env.WHATSAPP_PROVIDER === 'meta') {
    if (!env.META_ACCESS_TOKEN || !env.META_PHONE_NUMBER_ID) {
      throw new Error('META_ACCESS_TOKEN and META_PHONE_NUMBER_ID are required when WHATSAPP_PROVIDER=meta')
    }
    meta = new MetaWhatsAppService(
      {
        accessToken: env.META_ACCESS_TOKEN,
        phoneNumberId: env.META_PHONE_NUMBER_ID,
        verifyToken: env.META_VERIFY_TOKEN,
        appSecret: env.META_APP_SECRET,
        displayPhoneNumber: env.META_DISPLAY_PHONE_NUMBER
      },
      logger,
      handleInbound
    )
    sendWhatsAppText = (chatId, text) => meta!.sendText(chatId, text)
    sendWhatsAppVoice = (chatId, audio, mimeType) => meta!.sendVoiceNote(chatId, audio, mimeType)
  } else {
    baileys = new WhatsAppService(
      env.AUTH_DIR,
      logger,
      handleInbound,
      async ({ chatId, text }) => {
        if (text) {
          messageHandler.handleOwnerActivity(chatId, text)
        }
      }
    )
    sendWhatsAppText = (chatId, text) => baileys!.sendText(chatId, text)
    sendWhatsAppVoice = (chatId, audio, mimeType) => baileys!.sendVoiceNote(chatId, audio, mimeType)
  }

  const scheduler = new ReminderScheduler(
    reminderService,
    (chatId, text) => sendWhatsAppText(chatId, text),
    logger
  )

  const webServer = new WebServer({
    port: env.PORT,
    db,
    messageHandler,
    voiceService,
    metaWhatsApp: meta,
    getWhatsAppStatus: () => {
      if (meta) return meta.getStatus()
      if (env.WHATSAPP_ENABLED && baileys) return baileys.getStatus()
      return { state: 'closed', qr: null, phoneNumber: null }
    },
    reconnectWhatsApp:
      env.WHATSAPP_PROVIDER === 'baileys' && env.WHATSAPP_ENABLED && baileys
        ? () => baileys!.resetAndReconnect()
        : undefined,
    botMode: env.BOT_MODE,
    autoPauseMinutes: env.AUTO_PAUSE_MINUTES,
    logger
  })

  await webServer.start()
  if (env.OPEN_BROWSER) {
    openBrowserOnce(`http://localhost:${env.PORT}`)
  }
  if (env.WHATSAPP_PROVIDER === 'meta') {
    logger.info('WhatsApp provider: Meta Cloud API (webhook at /webhook)')
  } else if (env.WHATSAPP_ENABLED && baileys) {
    await baileys.start()
  } else {
    logger.info('WHATSAPP_ENABLED=false — running in Web Voice Demo mode without WhatsApp socket')
  }
  scheduler.start()

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Shutting down gracefully...')
    scheduler.stop()
    webServer.stop()
    baileys?.stop()
    db.close()
    process.exit(0)
  }

  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))
}

main().catch((err) => {
  console.error('Fatal startup error:', err)
  process.exit(1)
})
