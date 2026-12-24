import { createLogger, loadEnv } from './config/env'
import { AppDatabase } from './db/database'
import { MessageHandler } from './handlers/message.handler'
import { ReminderScheduler } from './jobs/reminder.scheduler'
import { WebServer } from './server/web.server'
import { CareService } from './services/care.service'
import { ExpenseService } from './services/expense.service'
import { GroqService } from './services/groq.service'
import { NotesService } from './services/notes.service'
import { ReminderService } from './services/reminder.service'
import { VoiceService } from './services/voice.service'
import { WhatsAppService } from './services/whatsapp.service'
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

  let whatsapp!: WhatsAppService
  const careService = new CareService(db, (chatId, text) => whatsapp.sendText(chatId, text))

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

  whatsapp = new WhatsAppService(
    env.AUTH_DIR,
    logger,
    async ({ chatId, text, audioBuffer, audioMimeType }) => {
      let inputText = text
      const isVoiceNote = Boolean(audioBuffer)

      if (audioBuffer) {
        const transcript = await voiceService.transcribe(audioBuffer, 'voice.ogg', audioMimeType || 'audio/ogg')
        if (!transcript) {
          await whatsapp.sendText(chatId, 'Sorry, I could not hear that clearly. Please try speaking again.')
          return
        }
        logger.info({ chatId, transcript }, 'Transcribed WhatsApp voice note')
        inputText = transcript
      }

      if (!inputText) return

      const reply = await messageHandler.handle(chatId, inputText)
      if (reply !== null) {
        await whatsapp.sendText(chatId, reply)
        if (isVoiceNote) {
          const speech = await voiceService.synthesize(reply)
          if (speech) {
            await whatsapp.sendVoiceNote(chatId, speech.buffer, speech.mimeType)
          }
        }
      }
    },
    async ({ chatId, text }) => {
      if (text) {
        messageHandler.handleOwnerActivity(chatId, text)
      }
    }
  )

  const scheduler = new ReminderScheduler(
    reminderService,
    (chatId, text) => whatsapp.sendText(chatId, text),
    logger
  )

  const webServer = new WebServer({
    port: env.PORT,
    db,
    messageHandler,
    voiceService,
    getWhatsAppStatus: () =>
      env.WHATSAPP_ENABLED
        ? whatsapp.getStatus()
        : { state: 'closed', qr: null, phoneNumber: null },
    reconnectWhatsApp: env.WHATSAPP_ENABLED ? () => whatsapp.resetAndReconnect() : undefined,
    botMode: env.BOT_MODE,
    autoPauseMinutes: env.AUTO_PAUSE_MINUTES,
    logger
  })

  await webServer.start()
  if (env.OPEN_BROWSER) {
    openBrowserOnce(`http://localhost:${env.PORT}`)
  }
  if (env.WHATSAPP_ENABLED) {
    await whatsapp.start()
  } else {
    logger.info('WHATSAPP_ENABLED=false — running in Web Voice Demo mode without WhatsApp socket')
  }
  scheduler.start()

  const shutdown = (signal: string) => {
    logger.info({ signal }, 'Shutting down gracefully...')
    scheduler.stop()
    webServer.stop()
    whatsapp.stop()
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
