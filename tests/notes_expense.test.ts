import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppDatabase } from '../src/db/database'
import { ExpenseService } from '../src/services/expense.service'
import { NotesService } from '../src/services/notes.service'

describe('NotesService & ExpenseService', () => {
  let db: AppDatabase
  let notes: NotesService
  let expenses: ExpenseService
  const chatId = '12345@s.whatsapp.net'

  beforeEach(() => {
    db = new AppDatabase(':memory:')
    notes = new NotesService(db)
    expenses = new ExpenseService(db)
  })

  afterEach(() => {
    db.close()
  })

  it('saves, searches, and deletes notes', () => {
    const n1 = notes.saveNote(chatId, 'DSA', 'Practice BFS and DFS', ['graphs', 'interview'])
    notes.saveNote(chatId, 'Groceries', 'Milk and eggs', ['home'])

    expect(notes.searchNotes(chatId, 'graphs')).toHaveLength(1)
    expect(notes.searchNotes(chatId)).toHaveLength(2)
    expect(notes.deleteNote(chatId, n1.id)).toBe(true)
    expect(notes.searchNotes(chatId)).toHaveLength(1)
  })

  it('logs expenses and aggregates category totals', () => {
    expenses.logExpense(chatId, 120.5, 'Food', 'Lunch')
    expenses.logExpense(chatId, 80, 'food', 'Coffee')
    expenses.logExpense(chatId, 300, 'Transport', 'Cab')

    const summary = expenses.getSummary(chatId, 7)
    expect(summary.count).toBe(3)
    expect(summary.total).toBe(500.5)
    expect(summary.byCategory[0]).toEqual({ category: 'transport', total: 300 })
    expect(summary.byCategory[1]).toEqual({ category: 'food', total: 200.5 })
  })
})
