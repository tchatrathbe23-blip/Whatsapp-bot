import { AppDatabase, ExpenseRecord } from '../db/database'

export interface ExpenseSummary {
  days: number
  total: number
  count: number
  byCategory: Array<{ category: string; total: number }>
  recent: ExpenseRecord[]
}

export class ExpenseService {
  constructor(private readonly db: AppDatabase) {}

  logExpense(chatId: string, amount: number, category: string, description: string): ExpenseRecord {
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error('Expense amount must be a positive number.')
    }

    const cleanCategory = category.trim().toLowerCase() || 'general'
    const cleanDescription = description.trim()
    if (cleanDescription.length < 1 || cleanDescription.length > 200) {
      throw new Error('Expense description must be between 1 and 200 characters.')
    }

    return this.db.createExpense(chatId, Math.round(amount * 100) / 100, cleanCategory, cleanDescription)
  }

  getSummary(chatId: string, days = 7): ExpenseSummary {
    const safeDays = Math.min(Math.max(Math.trunc(days) || 7, 1), 365)
    const since = new Date(Date.now() - safeDays * 24 * 60 * 60 * 1000)
      .toISOString()
      .replace('T', ' ')
      .slice(0, 19)

    const items = this.db.listExpensesSince(chatId, since)
    const categoryTotals = new Map<string, number>()
    let total = 0

    for (const item of items) {
      total += item.amount
      categoryTotals.set(item.category, (categoryTotals.get(item.category) ?? 0) + item.amount)
    }

    const byCategory = Array.from(categoryTotals.entries())
      .map(([category, catTotal]) => ({
        category,
        total: Math.round(catTotal * 100) / 100
      }))
      .sort((a, b) => b.total - a.total)

    return {
      days: safeDays,
      total: Math.round(total * 100) / 100,
      count: items.length,
      byCategory,
      recent: items.slice(0, 5)
    }
  }
}
