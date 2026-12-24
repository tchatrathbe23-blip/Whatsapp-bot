import {
  Activity,
  Calendar,
  CreditCard,
  Download,
  ExternalLink,
  MessageCircle,
  Mic,
  Moon,
  RefreshCw,
  Send,
  Square,
  StickyNote,
  Sun,
  Trash2,
  UserCheck,
  Volume2,
  X
} from 'lucide-react'
import QRCode from 'qrcode'
import { useEffect, useMemo, useRef, useState } from 'react'
import MetricCard, { type MetricPoint } from './components/kokonutui/metric-card'
import SpendingRing, { type SpendingCategory } from './components/kokonutui/spending-ring'

type TabId = 'calendar' | 'care' | 'notes' | 'expenses' | 'handoff'

interface StatusResponse {
  whatsapp: {
    state: 'connecting' | 'qr' | 'open' | 'closed'
    qr: string | null
    phoneNumber: string | null
    isOwnerLocal?: boolean
  }
  botMode: 'all' | 'mention'
  autoPauseMinutes: number
  stats: {
    pendingReminders: number
    notesCount: number
    expensesTotal30d: number
    vitalsCount: number
    caregiversCount: number
    chatsCount: number
  }
}

interface ReminderItem {
  id: number
  chatId: string
  text: string
  remindAt: string
  status: string
}

interface NoteItem {
  id: number
  chatId: string
  title: string
  content: string
  tags: string
}

interface ExpenseItem {
  id: number
  chatId: string
  amount: number
  category: string
  description: string
  createdAt: string
}

interface VitalItem {
  id: number
  chatId: string
  vitalType: string
  value: string
  unit: string
  note: string
  createdAt: string
}

interface CaregiverItem {
  chatId: string
  name: string
  phone: string
  relation: string
  updatedAt: string
}

interface ChatItem {
  chatId: string
  aiEnabled: boolean
  pausedUntil: string | null
}

const RING_PALETTE = [
  { stroke: 'stroke-emerald-500 dark:stroke-emerald-400', dot: 'bg-emerald-500 dark:bg-emerald-400' },
  { stroke: 'stroke-sky-500 dark:stroke-sky-400', dot: 'bg-sky-500 dark:bg-sky-400' },
  { stroke: 'stroke-amber-500 dark:stroke-amber-400', dot: 'bg-amber-500 dark:bg-amber-400' },
  { stroke: 'stroke-rose-500 dark:stroke-rose-400', dot: 'bg-rose-500 dark:bg-rose-400' },
  { stroke: 'stroke-zinc-500 dark:stroke-zinc-400', dot: 'bg-zinc-500 dark:bg-zinc-400' }
]

function googleCalendarUrl(reminder: ReminderItem): string {
  const start = new Date(reminder.remindAt)
  const end = new Date(start.getTime() + 30 * 60_000)
  const fmt = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: reminder.text,
    dates: `${fmt(start)}/${fmt(end)}`,
    details: 'Scheduled via WhatsApp Assistant'
  })
  return `https://calendar.google.com/calendar/render?${params.toString()}`
}

export default function App() {
  const [dark, setDark] = useState<boolean>(() => localStorage.getItem('wa_theme') === 'dark')
  const [tab, setTab] = useState<TabId>('calendar')
  const [drawerOpen, setDrawerOpen] = useState(false)

  const [status, setStatus] = useState<StatusResponse | null>(null)
  const [reminders, setReminders] = useState<ReminderItem[]>([])
  const [notes, setNotes] = useState<NoteItem[]>([])
  const [noteQuery, setNoteQuery] = useState('')
  const [expensesData, setExpensesData] = useState<{
    total: number
    byCategory: Array<{ category: string; total: number }>
    items: ExpenseItem[]
  }>({ total: 0, byCategory: [], items: [] })
  const [vitals, setVitals] = useState<VitalItem[]>([])
  const [caregivers, setCaregivers] = useState<CaregiverItem[]>([])
  const [chats, setChats] = useState<ChatItem[]>([])

  const [messages, setMessages] = useState<Array<{ role: 'user' | 'bot'; text: string }>>([
    {
      role: 'bot',
      text: 'Send a text or voice note (Hindi / Hinglish / English) to test how the WhatsApp bot responds.'
    }
  ])
  const [simInput, setSimInput] = useState('')
  const [simLoading, setSimLoading] = useState(false)
  const [recording, setRecording] = useState(false)
  const [speakAloud, setSpeakAloud] = useState(true)

  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const audioChunksRef = useRef<Blob[]>([])
  const activeAudioRef = useRef<HTMLAudioElement | null>(null)
  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const lastQrRef = useRef<string | null>(null)
  const chatEndRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark)
    localStorage.setItem('wa_theme', dark ? 'dark' : 'light')
  }, [dark])

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, simLoading])

  const refreshAll = async () => {
    const [st, rem, nts, exp, vit, cg, ch] = await Promise.all([
      fetch('/api/status').then(r => r.json()),
      fetch('/api/reminders').then(r => r.json()),
      fetch(`/api/notes${noteQuery.trim() ? `?q=${encodeURIComponent(noteQuery.trim())}` : ''}`).then(r => r.json()),
      fetch('/api/expenses').then(r => r.json()),
      fetch('/api/vitals').then(r => r.json()),
      fetch('/api/caregivers').then(r => r.json()),
      fetch('/api/chats').then(r => r.json())
    ])
    setStatus(st)
    setReminders(rem.items || [])
    setNotes(nts.items || [])
    setExpensesData(exp)
    setVitals(vit.items || [])
    setCaregivers(cg.items || [])
    setChats(ch.items || [])
  }

  useEffect(() => {
    void refreshAll()
    const timer = setInterval(() => {
      void fetch('/api/status')
        .then(r => r.json())
        .then((st: StatusResponse) => setStatus(st))
        .catch(() => undefined)
    }, 4000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    const qr = status?.whatsapp.qr
    if (status?.whatsapp.state === 'qr' && qr && qrCanvasRef.current && qr !== lastQrRef.current) {
      lastQrRef.current = qr
      void QRCode.toCanvas(qrCanvasRef.current, qr, { width: 168, margin: 1 })
    }
  }, [status])

  const spendingCategories: SpendingCategory[] = useMemo(() => {
    if (!expensesData.byCategory.length) {
      return [{ name: 'No expenses', amount: 1, stroke: 'stroke-zinc-300 dark:stroke-zinc-700', dot: 'bg-zinc-400' }]
    }
    return expensesData.byCategory.map((c, idx) => ({
      name: c.category,
      amount: c.total,
      stroke: RING_PALETTE[idx % RING_PALETTE.length].stroke,
      dot: RING_PALETTE[idx % RING_PALETTE.length].dot
    }))
  }, [expensesData])

  const metricSeries: MetricPoint[] = useMemo(() => {
    const days = 14
    const today = new Date()
    const byDate = new Map<string, number>()
    for (const item of expensesData.items) {
      const key = item.createdAt.slice(0, 10)
      byDate.set(key, (byDate.get(key) ?? 0) + item.amount)
    }
    const points: MetricPoint[] = []
    for (let i = days - 1; i >= 0; i -= 1) {
      const d = new Date(today.getTime() - i * 86_400_000)
      const iso = d.toISOString().slice(0, 10)
      points.push({ date: iso, parts: [byDate.get(iso) ?? 0] })
    }
    return points
  }, [expensesData])

  const stopAllAudio = () => {
    if ('speechSynthesis' in window) {
      window.speechSynthesis.cancel()
    }
    if (activeAudioRef.current) {
      activeAudioRef.current.pause()
      activeAudioRef.current.currentTime = 0
      activeAudioRef.current = null
    }
  }

  const toggleMute = () => {
    setSpeakAloud(prev => {
      const next = !prev
      if (!next) stopAllAudio()
      return next
    })
  }

  const speakWithBrowser = (text: string) => {
    if (!('speechSynthesis' in window)) return
    stopAllAudio()
    const clean = text.replace(/https?:\/\/\S+/g, '').replace(/[*_`~]/g, '')
    const utter = new SpeechSynthesisUtterance(clean)
    utter.rate = 0.95
    window.speechSynthesis.speak(utter)
  }

  const handleSendSim = async (e: React.FormEvent) => {
    e.preventDefault()
    const text = simInput.trim()
    if (!text || simLoading) return

    setMessages(prev => [...prev, { role: 'user', text }])
    setSimInput('')
    setSimLoading(true)

    try {
      const res = await fetch('/api/simulate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text })
      })
      const data = await res.json()
      const replyText = data.paused
        ? '[AI is paused for web-simulator@local. Send /bot to resume.]'
        : data.reply || data.error || 'No response'
      setMessages(prev => [...prev, { role: 'bot', text: replyText }])
      if (speakAloud && !data.paused) speakWithBrowser(replyText)
      await refreshAll()
    } finally {
      setSimLoading(false)
    }
  }

  const toggleVoiceRecording = async () => {
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop()
      setRecording(false)
      return
    }

    const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
    const recorder = new MediaRecorder(stream)
    audioChunksRef.current = []

    recorder.ondataavailable = ev => {
      if (ev.data.size > 0) audioChunksRef.current.push(ev.data)
    }

    recorder.onstop = async () => {
      stream.getTracks().forEach(t => t.stop())
      const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' })
      const bytes = new Uint8Array(await blob.arrayBuffer())
      let binary = ''
      for (let i = 0; i < bytes.byteLength; i += 1) binary += String.fromCharCode(bytes[i])

      setSimLoading(true)
      try {
        const res = await fetch('/api/simulate-voice', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ audioBase64: btoa(binary), mimeType: blob.type || 'audio/webm' })
        })
        const data = await res.json()
        if (data.transcript) {
          setMessages(prev => [...prev, { role: 'user', text: `Voice: "${data.transcript}"` }])
        }
        const replyText = data.paused
          ? '[AI is paused. Send /bot to resume.]'
          : data.reply || data.error || 'No response'
        setMessages(prev => [...prev, { role: 'bot', text: replyText }])

        if (data.audioBase64 && speakAloud) {
          stopAllAudio()
          const audio = new Audio(`data:${data.audioMimeType || 'audio/wav'};base64,${data.audioBase64}`)
          activeAudioRef.current = audio
          void audio.play()
        } else if (speakAloud && !data.paused) {
          speakWithBrowser(replyText)
        }
        await refreshAll()
      } finally {
        setSimLoading(false)
      }
    }

    mediaRecorderRef.current = recorder
    recorder.start()
    setRecording(true)
  }

  const wa = status?.whatsapp
  const tabs: Array<{ id: TabId; label: string; icon: typeof Calendar }> = [
    { id: 'calendar', label: 'Calendar & Reminders', icon: Calendar },
    { id: 'care', label: 'Vitals & Caregivers', icon: Activity },
    { id: 'notes', label: 'Notes', icon: StickyNote },
    { id: 'expenses', label: 'Expenses', icon: CreditCard },
    { id: 'handoff', label: 'Human Handoff', icon: UserCheck }
  ]

  return (
    <div className="min-h-screen bg-[var(--background)] text-[var(--foreground)]">
      {/* Minimal Header */}
      <header className="sticky top-0 z-30 border-b border-[var(--border)] bg-[var(--card)]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#16a34a] text-white">
              <MessageCircle className="h-4 w-4" />
            </div>
            <span className="font-display text-base font-semibold tracking-tight">WhatsApp Assistant</span>
            <span className="hidden rounded-md border border-[var(--border)] bg-[var(--muted)] px-2 py-0.5 text-[11px] text-[var(--muted-foreground)] sm:inline-block">
              {wa?.state === 'open'
                ? wa.phoneNumber
                  ? `Connected (+${wa.phoneNumber})`
                  : 'Connected'
                : wa?.isOwnerLocal && wa?.state === 'qr'
                ? 'Scan QR'
                : 'Offline'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {wa?.state === 'open' && wa.phoneNumber && (
              <a
                href={`https://wa.me/${wa.phoneNumber}?text=${encodeURIComponent('/help')}`}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#16a34a] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#15803d]"
              >
                Message on WhatsApp <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}

            <button
              onClick={() => setDrawerOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--muted)]"
            >
              <Mic className="h-3.5 w-3.5 text-[#16a34a]" /> Test Bot
            </button>

            <button
              onClick={() => void refreshAll()}
              aria-label="Refresh"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--muted)]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>

            <button
              onClick={() => setDark(d => !d)}
              aria-label="Toggle theme"
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--card)] hover:bg-[var(--muted)]"
            >
              {dark ? <Sun className="h-3.5 w-3.5" /> : <Moon className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 py-7">
        {/* Owner-Only QR Linking Banner */}
        {wa?.isOwnerLocal && wa?.state === 'qr' && wa.qr && (
          <section className="mb-6 flex flex-wrap items-center gap-5 rounded-xl border border-[var(--border)] bg-[var(--card)] p-4">
            <canvas ref={qrCanvasRef} className="rounded-lg border border-[var(--border)] bg-white p-1.5" />
            <div>
              <h3 className="text-sm font-semibold">Link your WhatsApp number (Owner only)</h3>
              <p className="mt-1 max-w-md text-xs text-[var(--muted-foreground)]">
                Scan once via WhatsApp → Linked Devices. Once connected, anyone can message your number directly without
                installing anything.
              </p>
            </div>
          </section>
        )}

        {/* Simple Summary Strip */}
        <section className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[
            { label: 'Upcoming Reminders', value: status?.stats.pendingReminders ?? 0 },
            { label: 'Vitals Logged', value: status?.stats.vitalsCount ?? 0 },
            { label: 'Caregivers', value: status?.stats.caregiversCount ?? 0 },
            { label: 'Notes', value: status?.stats.notesCount ?? 0 },
            { label: '30d Expenses', value: `₹${status?.stats.expensesTotal30d ?? 0}` }
          ].map(item => (
            <div key={item.label} className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-4">
              <div className="text-xs text-[var(--muted-foreground)]">{item.label}</div>
              <div className="mt-1 font-display text-2xl font-semibold tracking-tight">{item.value}</div>
            </div>
          ))}
        </section>

        {/* Clean Underline/Segment Tabs */}
        <nav className="mb-5 flex flex-wrap gap-1.5 border-b border-[var(--border)] pb-3">
          {tabs.map(t => {
            const Icon = t.icon
            const active = tab === t.id
            return (
              <button
                key={t.id}
                onClick={() => setTab(t.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? 'bg-[var(--foreground)] text-[var(--background)]'
                    : 'text-[var(--muted-foreground)] hover:bg-[var(--muted)] hover:text-[var(--foreground)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            )
          })}
        </nav>

        {/* Calendar & Reminders */}
        {tab === 'calendar' && (
          <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-5">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold">Scheduled Reminders &amp; Calendar</h2>
                <p className="text-xs text-[var(--muted-foreground)]">
                  Created automatically from WhatsApp messages or voice notes. Export any item to Google Calendar or .ics.
                </p>
              </div>
              <button
                onClick={() => {
                  setDrawerOpen(true)
                  setSimInput('Remind me tomorrow at 9am to take BP medicine')
                }}
                className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--muted)]"
              >
                + Schedule via Bot
              </button>
            </div>

            {reminders.length === 0 ? (
              <p className="py-10 text-center text-xs text-[var(--muted-foreground)]">
                No reminders scheduled yet. Message the bot on WhatsApp: &ldquo;Remind me tomorrow at 9am to take medicine&rdquo;.
              </p>
            ) : (
              <div className="divide-y divide-[var(--border)]">
                {reminders.map(r => (
                  <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5">
                    <div>
                      <div className="text-sm font-medium">{r.text}</div>
                      <div className="mt-0.5 text-xs text-[var(--muted-foreground)]">
                        {new Date(r.remindAt).toLocaleString()} • {r.status}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <a
                        href={googleCalendarUrl(r)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs hover:bg-[var(--muted)]"
                      >
                        <Calendar className="h-3 w-3" /> Google Cal
                      </a>
                      <a
                        href={`/api/reminders/${r.id}/ics`}
                        className="inline-flex items-center gap-1 rounded-md border border-[var(--border)] px-2.5 py-1 text-xs hover:bg-[var(--muted)]"
                      >
                        <Download className="h-3 w-3" /> .ics
                      </a>
                      {r.status === 'pending' && (
                        <button
                          onClick={async () => {
                            await fetch(`/api/reminders/${r.id}`, { method: 'DELETE' })
                            await refreshAll()
                          }}
                          className="rounded-md border border-[var(--border)] px-2.5 py-1 text-xs text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/30"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Vitals & Caregivers */}
        {tab === 'care' && (
          <section className="grid gap-5 lg:grid-cols-2">
            <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-5">
              <h2 className="mb-3 text-sm font-semibold">Health Vitals</h2>
              {vitals.length === 0 ? (
                <p className="py-8 text-center text-xs text-[var(--muted-foreground)]">
                  No vitals logged yet. Say on WhatsApp: &ldquo;Mera BP 125/80 aaya hai&rdquo;.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border)]">
                  {vitals.map(v => (
                    <div key={v.id} className="flex items-center justify-between gap-3 py-3">
                      <div>
                        <div className="text-sm font-medium capitalize">
                          {v.vitalType.replace(/_/g, ' ')}: {v.value} {v.unit}
                        </div>
                        <div className="text-xs text-[var(--muted-foreground)]">
                          {v.createdAt} {v.note ? `• ${v.note}` : ''}
                        </div>
                      </div>
                      <button
                        onClick={async () => {
                          await fetch(`/api/vitals/${v.id}`, { method: 'DELETE' })
                          await refreshAll()
                        }}
                        className="rounded-md border border-[var(--border)] p-1.5 hover:bg-[var(--muted)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-5">
              <h2 className="mb-3 text-sm font-semibold">Family Caregivers</h2>
              {caregivers.length === 0 ? (
                <p className="py-8 text-center text-xs text-[var(--muted-foreground)]">
                  No caregiver saved. Say on WhatsApp: &ldquo;Save my son Rahul 919876543210 as caregiver&rdquo;.
                </p>
              ) : (
                <div className="divide-y divide-[var(--border)]">
                  {caregivers.map(c => (
                    <div key={c.chatId} className="py-3">
                      <div className="text-sm font-medium">
                        {c.name} <span className="text-xs font-normal text-[var(--muted-foreground)]">({c.relation})</span>
                      </div>
                      <div className="text-xs text-[var(--muted-foreground)]">+{c.phone}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* Notes */}
        {tab === 'notes' && (
          <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-5">
            <div className="mb-4 flex gap-2">
              <input
                type="text"
                value={noteQuery}
                onChange={e => setNoteQuery(e.target.value)}
                placeholder="Search notes..."
                className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-1.5 text-sm outline-none focus:border-[#16a34a]"
              />
              <button
                onClick={() => void refreshAll()}
                className="rounded-lg bg-[var(--foreground)] px-4 py-1.5 text-xs font-medium text-[var(--background)]"
              >
                Search
              </button>
            </div>
            {notes.length === 0 ? (
              <p className="py-8 text-center text-xs text-[var(--muted-foreground)]">No notes saved yet.</p>
            ) : (
              <div className="divide-y divide-[var(--border)]">
                {notes.map(n => (
                  <div key={n.id} className="flex items-center justify-between gap-3 py-3">
                    <div>
                      <div className="text-sm font-medium">
                        {n.title}{' '}
                        {n.tags && (
                          <span className="ml-1.5 rounded bg-[var(--muted)] px-2 py-0.5 text-[11px] font-normal">
                            {n.tags}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-[var(--muted-foreground)]">{n.content}</div>
                    </div>
                    <button
                      onClick={async () => {
                        await fetch(`/api/notes/${n.id}`, { method: 'DELETE' })
                        await refreshAll()
                      }}
                      className="rounded-md border border-[var(--border)] p-1.5 hover:bg-[var(--muted)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Expenses */}
        {tab === 'expenses' && (
          <section className="space-y-5">
            <div className="grid gap-5 lg:grid-cols-2">
              <SpendingRing
                title="30-Day Spending"
                categories={spendingCategories}
                currency="INR"
                locale="en-IN"
                className="w-full max-w-none"
              />
              <MetricCard
                label="Daily Expense Trend"
                segments={['Spending']}
                data={metricSeries}
                periods={[7, 14]}
                defaultPeriod={7}
                format="currency"
                currency="INR"
                locale="en-IN"
                className="w-full max-w-none"
              />
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-5">
              <h3 className="mb-3 text-sm font-semibold">Recent Entries</h3>
              {expensesData.items.length === 0 ? (
                <p className="py-6 text-center text-xs text-[var(--muted-foreground)]">No expenses logged yet.</p>
              ) : (
                <div className="divide-y divide-[var(--border)]">
                  {expensesData.items.map(e => (
                    <div key={e.id} className="flex items-center justify-between py-3">
                      <div>
                        <div className="text-sm font-medium">
                          {e.description}{' '}
                          <span className="ml-1.5 rounded bg-[var(--muted)] px-2 py-0.5 text-[11px] font-normal">
                            {e.category}
                          </span>
                        </div>
                        <div className="text-xs text-[var(--muted-foreground)]">{e.createdAt}</div>
                      </div>
                      <div className="text-sm font-semibold">₹{e.amount}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}

        {/* Human Handoff */}
        {tab === 'handoff' && (
          <section className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-5">
            <div className="mb-3">
              <h2 className="text-sm font-semibold">Chat Controls &amp; Human Handoff</h2>
              <p className="text-xs text-[var(--muted-foreground)]">
                AI automatically pauses when you reply manually from your phone, or you can toggle any chat below.
              </p>
            </div>
            {chats.length === 0 ? (
              <p className="py-8 text-center text-xs text-[var(--muted-foreground)]">No chats recorded yet.</p>
            ) : (
              <div className="divide-y divide-[var(--border)]">
                {chats.map(c => {
                  const isPaused = !c.aiEnabled || Boolean(c.pausedUntil && new Date(c.pausedUntil).getTime() > Date.now())
                  return (
                    <div key={c.chatId} className="flex items-center justify-between py-3">
                      <div>
                        <div className="text-sm font-medium">{c.chatId}</div>
                        <div className="text-xs text-[var(--muted-foreground)]">
                          {isPaused ? 'Paused (Human replying)' : 'AI Active'}
                        </div>
                      </div>
                      <button
                        onClick={async () => {
                          await fetch(`/api/chats/${encodeURIComponent(c.chatId)}/toggle`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({ aiEnabled: isPaused })
                          })
                          await refreshAll()
                        }}
                        className="rounded-lg border border-[var(--border)] px-3 py-1.5 text-xs font-medium hover:bg-[var(--muted)]"
                      >
                        {isPaused ? 'Resume AI' : 'Pause AI'}
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        )}
      </main>

      {/* Compact Slide-Over Bot Tester Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex justify-end bg-black/40 backdrop-blur-xs">
          <div className="flex h-full w-full max-w-md flex-col border-l border-[var(--border)] bg-[var(--card)] p-5 shadow-xl">
            <div className="mb-3 flex items-center justify-between border-b border-[var(--border)] pb-3">
              <div>
                <h3 className="text-sm font-semibold">Test Voice / Text Bot</h3>
                <p className="text-xs text-[var(--muted-foreground)]">Runs the same pipeline as WhatsApp</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={toggleMute}
                  className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1 text-xs ${
                    speakAloud ? 'border-[#16a34a] text-[#16a34a]' : 'border-[var(--border)] text-[var(--muted-foreground)]'
                  }`}
                >
                  <Volume2 className="h-3.5 w-3.5" /> {speakAloud ? 'Audio On' : 'Muted'}
                </button>
                <button
                  onClick={() => {
                    stopAllAudio()
                    setDrawerOpen(false)
                  }}
                  className="rounded-md p-1 hover:bg-[var(--muted)]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="mb-2 flex flex-wrap gap-1.5">
              {[
                'Kal subah 8 baje dawai yaad dilana',
                'Mera BP 125/80 aaya hai',
                'Spent 200 on pharmacy'
              ].map(p => (
                <button
                  key={p}
                  onClick={() => setSimInput(p)}
                  className="rounded-md border border-[var(--border)] bg-[var(--muted)] px-2.5 py-1 text-[11px] hover:opacity-80"
                >
                  {p}
                </button>
              ))}
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto py-2">
              {messages.map((m, i) => (
                <div
                  key={i}
                  className={`max-w-[85%] whitespace-pre-wrap rounded-xl px-3.5 py-2 text-xs leading-relaxed ${
                    m.role === 'user'
                      ? 'ml-auto bg-[#16a34a] text-white'
                      : 'mr-auto bg-[var(--muted)] text-[var(--foreground)]'
                  }`}
                >
                  {m.text}
                </div>
              ))}
              <div ref={chatEndRef} />
            </div>

            <form onSubmit={e => void handleSendSim(e)} className="mt-3 flex gap-2 border-t border-[var(--border)] pt-3">
              <button
                type="button"
                onClick={() => void toggleVoiceRecording()}
                disabled={simLoading}
                className={`inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-medium ${
                  recording
                    ? 'bg-rose-600 text-white'
                    : 'border border-[var(--border)] bg-[var(--muted)] hover:opacity-80'
                }`}
              >
                {recording ? <Square className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                {recording ? 'Stop' : 'Speak'}
              </button>
              <input
                type="text"
                value={simInput}
                onChange={e => setSimInput(e.target.value)}
                placeholder="Type or speak..."
                className="flex-1 rounded-lg border border-[var(--border)] bg-[var(--background)] px-3 py-2 text-xs outline-none focus:border-[#16a34a]"
              />
              <button
                type="submit"
                disabled={simLoading}
                className="inline-flex items-center gap-1 rounded-lg bg-[#16a34a] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#15803d] disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
