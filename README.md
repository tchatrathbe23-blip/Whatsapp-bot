# Voice-to-Action WhatsApp AI Companion

An event-driven, 100% free-tier **Voice-First WhatsApp AI Companion** built with **TypeScript**, **Baileys** (WhatsApp Web multi-device), **Groq Whisper STT (`whisper-large-v3-turbo`)**, **Groq LLM tool-calling (`openai/gpt-oss-120b`)**, **Groq Orpheus TTS**, **SQLite**, and a **React + Kokonut UI** dashboard.

> Designed for elderly & non-tech users: send a **WhatsApp voice note** in **Hindi, Hinglish, or English** (e.g., *"Kal subah 8 baje BP ki dawai yaad dilana"*), and the companion transcribes it, schedules the reminder in SQLite, and replies with text + spoken audio.

## Architecture

```mermaid
flowchart LR
    U[WhatsApp User] <-->|Multi-Device WebSocket| WA[Baileys WhatsAppService]
    WA --> MH[MessageHandler + Rate Limiter]
    MH -->|Slash Commands| RS[ReminderService]
    MH -->|Natural Language| AI[GroqService + Tool Calling]
    AI --> RS
    RS <--> DB[(SQLite via node:sqlite)]
    CRON[ReminderScheduler 30s] -->|Poll Due| RS
    CRON -->|Send Reminder| WA
```

## Features

- **Zero Paid APIs:** Uses `@whiskeysockets/baileys` (QR-code login) and Groq's free API tier.
- **Studio Web Dashboard (`http://localhost:3000`):** Live WhatsApp QR pairing, KPI cards, Reminders/Notes/Expenses explorer, one-click Human Handoff toggles, and a built-in **Live Simulator** so anyone can test the assistant even without linking WhatsApp.
- **Natural-Language Tool Calling:** Groq (`openai/gpt-oss-120b`) resolves relative times and invokes tools for reminders (`create_reminder`, `list_reminders`, `cancel_reminder`), personal notes (`save_note`, `search_notes`, `delete_note`), expenses (`log_expense`, `get_expense_summary`), and human handoff (`request_human`).
- **Human-in-the-Loop (HITL) Handoff:**
  - Auto-pauses AI in a chat for `AUTO_PAUSE_MINUTES` (default `30`) whenever you reply manually from your phone, so normal human conversations aren't interrupted.
  - Supports `/pause` (or `/human`) and `/bot` (or `/resume`), plus `BOT_MODE=mention` (`@bot ...`) if you only want the AI to respond when explicitly mentioned.
- **Persistent Storage:** Reminders, notes, expenses, per-chat AI state, and conversation history are stored in SQLite (`WAL` mode).
- **Reliable Background Scheduler:** `node-cron` worker delivers due reminders and prevents duplicate sends.
- **Fast Deterministic Commands:** `/help`, `/list`, `/cancel <id>`, `/notes`, `/expenses`, `/pause`, and `/bot` execute without burning LLM tokens.
- **Rate Limiting & Graceful Shutdown:** Per-user sliding-window rate limiter and clean `SIGINT`/`SIGTERM` teardown.

## Quick Start

### 1. Prerequisites
- **Node.js `>= 22.0.0`** (uses built-in `node:sqlite`)
- A free **Groq API Key** from [console.groq.com/keys](https://console.groq.com/keys)

### 2. Install & Configure
```bash
npm install
cp .env.example .env
```
Edit `.env` and add your `GROQ_API_KEY`.

### 3. Run
```bash
# Development (auto-reload)
npm run dev

# Production build
npm run build
npm start
```
Scan the QR code printed in your terminal using **WhatsApp → Linked Devices → Link a Device**.

### 4. Run Tests & Typecheck
```bash
npm run typecheck
npm test
```

## Project Structure

```text
src/
├── config/env.ts              # Zod-validated environment configuration & Pino logger
├── db/database.ts             # SQLite schema & typed repositories
├── handlers/message.handler.ts # Inbound router, rate limiter, slash commands & AI tools
├── jobs/reminder.scheduler.ts # Cron worker for delivering due reminders
├── services/
│   ├── groq.service.ts        # Groq SDK client + function calling
│   ├── reminder.service.ts    # Reminder validation & business logic
│   └── whatsapp.service.ts    # Baileys socket lifecycle & QR auth
└── index.ts                   # App bootstrap & graceful shutdown
tests/
├── message.handler.test.ts
└── reminder.service.test.ts
```
