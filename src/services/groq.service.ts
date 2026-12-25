import Groq from 'groq-sdk'
import type {
  ChatCompletionMessageParam,
  ChatCompletionTool
} from 'groq-sdk/resources/chat/completions'
import { z } from 'zod'

export interface ToolExecutionContext {
  createReminder: (text: string, remindAtIso: string) => Promise<unknown>
  listReminders: () => Promise<unknown>
  cancelReminder: (reminderId: number) => Promise<unknown>
  saveNote: (title: string, content: string, tags?: string[]) => Promise<unknown>
  searchNotes: (query?: string) => Promise<unknown>
  updateNote: (noteId: number, title?: string, content?: string, tags?: string[]) => Promise<unknown>
  deleteNote: (noteId: number) => Promise<unknown>
  logExpense: (amount: number, category: string, description: string) => Promise<unknown>
  getExpenseSummary: (days?: number) => Promise<unknown>
  logVital: (vitalType: string, value: string, unit?: string, note?: string) => Promise<unknown>
  getVitalsSummary: () => Promise<unknown>
  saveCaregiver: (name: string, phone: string, relation?: string) => Promise<unknown>
  notifyCaregiver: (message: string, urgent?: boolean) => Promise<unknown>
  findPlaces: (query: string, city?: string) => Promise<unknown>
  getDistance: (origin: string, destination: string) => Promise<unknown>
  getBookingLinks: (input: {
    type: 'movie' | 'concert' | 'train' | 'flight'
    query?: string
    origin?: string
    destination?: string
    city?: string
    date?: string
  }) => Promise<unknown>
  requestHuman: (reason?: string) => Promise<unknown>
}

const createReminderArgsSchema = z.object({
  text: z.string().min(1),
  remindAtIso: z.string().min(1)
})

const cancelReminderArgsSchema = z.object({
  reminderId: z.coerce.number().int().positive()
})

const saveNoteArgsSchema = z.object({
  title: z.string().min(1),
  content: z.string().min(1),
  tags: z.array(z.string()).optional()
})

const searchNotesArgsSchema = z.object({
  query: z.string().optional()
})

const deleteNoteArgsSchema = z.object({
  noteId: z.coerce.number().int().positive()
})

const updateNoteArgsSchema = z.object({
  noteId: z.coerce.number().int().positive(),
  title: z.string().optional(),
  content: z.string().optional(),
  tags: z.array(z.string()).optional()
})

const logExpenseArgsSchema = z.object({
  amount: z.coerce.number().positive(),
  category: z.string().min(1),
  description: z.string().min(1)
})

const expenseSummaryArgsSchema = z.object({
  days: z.coerce.number().int().positive().optional()
})

const requestHumanArgsSchema = z.object({
  reason: z.string().optional()
})

const logVitalArgsSchema = z.object({
  vitalType: z.string().min(1),
  value: z.string().min(1),
  unit: z.string().optional(),
  note: z.string().optional()
})

const saveCaregiverArgsSchema = z.object({
  name: z.string().min(1),
  phone: z.string().min(8),
  relation: z.string().optional()
})

const notifyCaregiverArgsSchema = z.object({
  message: z.string().min(1),
  urgent: z.boolean().optional()
})

const findPlacesArgsSchema = z.object({
  query: z.string().min(1),
  city: z.string().optional()
})

const getDistanceArgsSchema = z.object({
  origin: z.string().min(1),
  destination: z.string().min(1)
})

const bookingLinksArgsSchema = z.object({
  type: z.enum(['movie', 'concert', 'train', 'flight']),
  query: z.string().optional(),
  origin: z.string().optional(),
  destination: z.string().optional(),
  city: z.string().optional(),
  date: z.string().optional()
})

const ASSISTANT_TOOLS: ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'create_reminder',
      description: 'Create a scheduled reminder for the user at a specific future ISO-8601 date/time.',
      parameters: {
        type: 'object',
        properties: {
          text: {
            type: 'string',
            description: 'What the user wants to be reminded about (2-200 chars).'
          },
          remindAtIso: {
            type: 'string',
            description: 'Future date/time in ISO-8601 format with timezone offset or Z (e.g. 2026-12-25T18:00:00+05:30).'
          }
        },
        required: ['text', 'remindAtIso']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_reminders',
      description: 'List all active pending reminders for the current user.',
      parameters: {
        type: 'object',
        properties: {}
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'cancel_reminder',
      description: 'Cancel an active pending reminder by its numeric ID.',
      parameters: {
        type: 'object',
        properties: {
          reminderId: {
            type: 'number',
            description: 'The numeric ID of the reminder to cancel.'
          }
        },
        required: ['reminderId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'save_note',
      description: 'Save a persistent personal note or snippet for the user (study notes, links, ideas, credentials-free info).',
      parameters: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Short title for the note.'
          },
          content: {
            type: 'string',
            description: 'Full note content.'
          },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: 'Optional topic tags (e.g. ["aws", "interview"]).'
          }
        },
        required: ['title', 'content']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'search_notes',
      description: 'Search saved notes by keyword or list recent notes if query is omitted.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Optional search keyword to match against title, content, or tags.'
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'update_note',
      description: 'Update an existing saved note by its numeric ID (use when the user asks to edit, fix, or change a note).',
      parameters: {
        type: 'object',
        properties: {
          noteId: { type: 'number', description: 'Numeric ID of the note to update.' },
          title: { type: 'string', description: 'New title (optional).' },
          content: { type: 'string', description: 'New content (optional).' },
          tags: { type: 'array', items: { type: 'string' }, description: 'New tags (optional).' }
        },
        required: ['noteId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'delete_note',
      description: 'Delete a saved note by its numeric ID.',
      parameters: {
        type: 'object',
        properties: {
          noteId: {
            type: 'number',
            description: 'Numeric ID of the note to delete.'
          }
        },
        required: ['noteId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'log_expense',
      description: 'Log a spending/expense entry (e.g. food, travel, bills, shopping).',
      parameters: {
        type: 'object',
        properties: {
          amount: {
            type: 'number',
            description: 'Numeric amount spent.'
          },
          category: {
            type: 'string',
            description: 'Short category name (e.g. food, transport, bills, shopping).'
          },
          description: {
            type: 'string',
            description: 'What the expense was for.'
          }
        },
        required: ['amount', 'category', 'description']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_expense_summary',
      description: 'Get total spending and breakdown by category over the last N days (default 7).',
      parameters: {
        type: 'object',
        properties: {
          days: {
            type: 'number',
            description: 'Number of days to summarize (e.g. 7 for this week, 30 for this month).'
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'log_vital',
      description: 'Log a health vital reading (blood pressure, blood sugar, heart rate, temperature, weight).',
      parameters: {
        type: 'object',
        properties: {
          vitalType: { type: 'string', description: 'e.g. blood_pressure, blood_sugar, heart_rate, weight, temperature' },
          value: { type: 'string', description: 'Reading value (e.g. 120/80, 115, 98.4)' },
          unit: { type: 'string', description: 'Optional unit (e.g. mmHg, mg/dL, bpm, kg, F)' },
          note: { type: 'string', description: 'Optional context (e.g. fasting, after lunch)' }
        },
        required: ['vitalType', 'value']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_vitals_summary',
      description: 'Retrieve recent logged health vital readings for this user.',
      parameters: {
        type: 'object',
        properties: {}
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'save_caregiver',
      description: 'Save a family member or caregiver WhatsApp contact for check-ins and urgent alerts.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Caregiver name (e.g. Rahul, Beta, Dr. Sharma)' },
          phone: { type: 'string', description: 'Phone number with country code (e.g. 919876543210)' },
          relation: { type: 'string', description: 'Relation (e.g. son, daughter, doctor)' }
        },
        required: ['name', 'phone']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'notify_caregiver',
      description: 'Send a WhatsApp check-in or urgent alert to the saved family caregiver.',
      parameters: {
        type: 'object',
        properties: {
          message: { type: 'string', description: 'Message to deliver to the caregiver' },
          urgent: { type: 'boolean', description: 'True if the user feels unwell or needs urgent help' }
        },
        required: ['message']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'find_places',
      description: 'Find real places, hospitals, pharmacies, restaurants, or addresses using OpenStreetMap and return Google Maps links.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Place or category to search (e.g. Apollo Hospital, pharmacy, coffee shop)' },
          city: { type: 'string', description: 'Optional city or area (e.g. Patiala, Mumbai, Delhi)' }
        },
        required: ['query']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_distance',
      description: 'Calculate the distance in km between two places and return a Google Maps directions link.',
      parameters: {
        type: 'object',
        properties: {
          origin: { type: 'string', description: 'Starting place or city (e.g. Jalandhar)' },
          destination: { type: 'string', description: 'Destination place or city (e.g. Chandigarh)' }
        },
        required: ['origin', 'destination']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_booking_links',
      description: 'Generate direct pre-filled booking links for BookMyShow (movies/concerts), IRCTC/ConfirmTkt (trains), or Google Flights/Skyscanner (flights).',
      parameters: {
        type: 'object',
        properties: {
          type: { type: 'string', enum: ['movie', 'concert', 'train', 'flight'] },
          query: { type: 'string', description: 'Movie or concert name (for movie/concert)' },
          origin: { type: 'string', description: 'Origin city/station/airport (for train/flight)' },
          destination: { type: 'string', description: 'Destination city/station/airport (for train/flight)' },
          city: { type: 'string', description: 'City for BookMyShow (default: mumbai)' },
          date: { type: 'string', description: 'Optional travel/event date (YYYY-MM-DD)' }
        },
        required: ['type']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'request_human',
      description: 'Pause AI auto-replies in this chat when the sender wants to talk directly to the human owner.',
      parameters: {
        type: 'object',
        properties: {
          reason: {
            type: 'string',
            description: 'Brief reason the sender requested the human.'
          }
        }
      }
    }
  }
]

export class GroqService {
  private readonly client: Groq

  constructor(
    apiKey: string,
    private readonly model: string = 'openai/gpt-oss-120b',
    private readonly defaultTimezone: string = 'Asia/Kolkata'
  ) {
    this.client = new Groq({ apiKey })
  }

  async generateReply(
    userMessage: string,
    history: Array<{ role: 'user' | 'assistant'; content: string }>,
    toolsCtx: ToolExecutionContext
  ): Promise<string> {
    const now = new Date()
    const offsetMinutes = -now.getTimezoneOffset()
    const sign = offsetMinutes >= 0 ? '+' : '-'
    const absMin = Math.abs(offsetMinutes)
    const offsetStr = `${sign}${String(Math.floor(absMin / 60)).padStart(2, '0')}:${String(absMin % 60).padStart(2, '0')}`
    const localIso = new Date(now.getTime() + offsetMinutes * 60_000)
      .toISOString()
      .slice(0, 19) + offsetStr

    const systemPrompt = [
      'You are a helpful, friendly WhatsApp Assistant.',
      'Users may message or send voice notes in English, Hindi, or Hinglish.',
      'Answer ALL general knowledge questions, facts, advice, translations, and casual conversation directly and helpfully—never refuse or restrict yourself to only tool tasks.',
      'Even if a voice transcript is a short statement, fragment, or casual remark (not a formal question), always reply naturally and conversationally.',
      `Current UTC time: ${now.toISOString()}.`,
      `Current local time (${this.defaultTimezone}, offset ${offsetStr}): ${localIso}.`,
      'IMPORTANT for reminders: Always output remindAtIso in full ISO-8601 format WITH the local timezone offset (e.g. ' + localIso + '), never omit the offset.',
      'When relevant, you also have tools for reminders/calendar events, health vitals, family caregiver contacts & alerts, notes, expenses, and human handoff.',
      'If the sender asks to talk to a real person/human, call request_human.',
      'Keep replies brief, natural, and under 3 sentences.'
    ].join('\n')

    const messages: ChatCompletionMessageParam[] = [
      { role: 'system', content: systemPrompt },
      ...history.map(m => ({ role: m.role, content: m.content })),
      { role: 'user', content: userMessage }
    ]

    for (let round = 0; round < 5; round += 1) {
      const response = await this.client.chat.completions.create({
        model: this.model,
        messages,
        tools: ASSISTANT_TOOLS,
        tool_choice: 'auto',
        temperature: 0.3,
        max_tokens: 512
      })

      const choice = response.choices[0]?.message
      if (!choice) {
        return 'Sorry, I could not generate a response right now.'
      }

      if (!choice.tool_calls || choice.tool_calls.length === 0) {
        return choice.content?.trim() || 'Done!'
      }

      messages.push(choice)

      for (const toolCall of choice.tool_calls) {
        const result = await this.executeToolCall(
          toolCall.function.name,
          toolCall.function.arguments,
          toolsCtx
        )
        messages.push({
          role: 'tool',
          tool_call_id: toolCall.id,
          content: JSON.stringify(result)
        })
      }
    }

    const finalRes = await this.client.chat.completions.create({
      model: this.model,
      messages,
      temperature: 0.3,
      max_tokens: 512
    })
    return finalRes.choices[0]?.message?.content?.trim() || 'Done!'
  }

  private async executeToolCall(
    name: string,
    rawArgs: string,
    ctx: ToolExecutionContext
  ): Promise<unknown> {
    try {
      const parsedJson = rawArgs ? JSON.parse(rawArgs) : {}

      switch (name) {
        case 'create_reminder': {
          const args = createReminderArgsSchema.parse(parsedJson)
          return await ctx.createReminder(args.text, args.remindAtIso)
        }
        case 'list_reminders':
          return await ctx.listReminders()
        case 'cancel_reminder': {
          const args = cancelReminderArgsSchema.parse(parsedJson)
          return await ctx.cancelReminder(args.reminderId)
        }
        case 'save_note': {
          const args = saveNoteArgsSchema.parse(parsedJson)
          return await ctx.saveNote(args.title, args.content, args.tags)
        }
        case 'search_notes': {
          const args = searchNotesArgsSchema.parse(parsedJson)
          return await ctx.searchNotes(args.query)
        }
        case 'update_note': {
          const args = updateNoteArgsSchema.parse(parsedJson)
          return await ctx.updateNote(args.noteId, args.title, args.content, args.tags)
        }
        case 'delete_note': {
          const args = deleteNoteArgsSchema.parse(parsedJson)
          return await ctx.deleteNote(args.noteId)
        }
        case 'log_expense': {
          const args = logExpenseArgsSchema.parse(parsedJson)
          return await ctx.logExpense(args.amount, args.category, args.description)
        }
        case 'get_expense_summary': {
          const args = expenseSummaryArgsSchema.parse(parsedJson)
          return await ctx.getExpenseSummary(args.days)
        }
        case 'log_vital': {
          const args = logVitalArgsSchema.parse(parsedJson)
          return await ctx.logVital(args.vitalType, args.value, args.unit, args.note)
        }
        case 'get_vitals_summary':
          return await ctx.getVitalsSummary()
        case 'save_caregiver': {
          const args = saveCaregiverArgsSchema.parse(parsedJson)
          return await ctx.saveCaregiver(args.name, args.phone, args.relation)
        }
        case 'notify_caregiver': {
          const args = notifyCaregiverArgsSchema.parse(parsedJson)
          return await ctx.notifyCaregiver(args.message, args.urgent)
        }
        case 'find_places': {
          const args = findPlacesArgsSchema.parse(parsedJson)
          return await ctx.findPlaces(args.query, args.city)
        }
        case 'get_distance': {
          const args = getDistanceArgsSchema.parse(parsedJson)
          return await ctx.getDistance(args.origin, args.destination)
        }
        case 'get_booking_links': {
          const args = bookingLinksArgsSchema.parse(parsedJson)
          return await ctx.getBookingLinks(args)
        }
        case 'request_human': {
          const args = requestHumanArgsSchema.parse(parsedJson)
          return await ctx.requestHuman(args.reason)
        }
        default:
          return { error: `Unknown tool: ${name}` }
      }
    } catch (err) {
      return { error: err instanceof Error ? err.message : 'Tool execution failed' }
    }
  }
}
