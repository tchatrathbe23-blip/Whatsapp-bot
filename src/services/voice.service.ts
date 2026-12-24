import Groq from 'groq-sdk'
import { toFile } from 'groq-sdk/uploads'
import type { Logger } from 'pino'

export interface SpeechResult {
  buffer: Buffer
  mimeType: string
}

export class VoiceService {
  private readonly client: Groq
  private ttsBlockedReason: string | null = null

  constructor(
    private readonly apiKey: string,
    private readonly logger: Logger,
    private readonly sttModel: string = 'whisper-large-v3-turbo',
    private readonly ttsModel: string = 'canopylabs/orpheus-v1-english'
  ) {
    this.client = new Groq({ apiKey })
  }

  async transcribe(audioBuffer: Buffer, filename = 'voice.ogg', mimeType = 'audio/ogg'): Promise<string> {
    const file = await toFile(audioBuffer, filename, { type: mimeType })
    const result = await this.client.audio.transcriptions.create({
      file,
      model: this.sttModel,
      response_format: 'json'
    })
    return result.text.trim()
  }

  async synthesize(text: string): Promise<SpeechResult | null> {
    if (this.ttsBlockedReason) {
      return null
    }

    // Keep TTS concise and clean (strip markdown asterisks/links)
    const cleanText = text
      .replace(/https?:\/\/\S+/g, '')
      .replace(/[*_`~]/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 400)

    if (!cleanText) return null

    try {
      const res = await fetch('https://api.groq.com/openai/v1/audio/speech', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          model: this.ttsModel,
          input: cleanText,
          voice: 'autumn',
          response_format: 'wav'
        })
      })

      if (!res.ok) {
        const errBody = await res.text()
        if (errBody.includes('model_terms_required')) {
          this.ttsBlockedReason = 'Groq Orpheus TTS terms not accepted yet'
          this.logger.warn(
            'Groq Orpheus TTS requires one-time terms acceptance at https://console.groq.com/playground?model=canopylabs%2Forpheus-v1-english — falling back to text/browser speech.'
          )
        } else {
          this.logger.warn({ status: res.status, errBody }, 'Groq TTS request failed')
        }
        return null
      }

      const arrayBuf = await res.arrayBuffer()
      return {
        buffer: Buffer.from(arrayBuf),
        mimeType: 'audio/wav'
      }
    } catch (err) {
      this.logger.warn({ err }, 'Groq TTS error, falling back to text')
      return null
    }
  }
}
