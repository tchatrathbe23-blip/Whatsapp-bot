import { AppDatabase, NoteRecord } from '../db/database'

export class NotesService {
  constructor(private readonly db: AppDatabase) {}

  saveNote(chatId: string, title: string, content: string, tags: string[] = []): NoteRecord {
    const cleanTitle = title.trim()
    const cleanContent = content.trim()

    if (cleanTitle.length < 1 || cleanTitle.length > 100) {
      throw new Error('Note title must be between 1 and 100 characters.')
    }
    if (cleanContent.length < 1 || cleanContent.length > 1000) {
      throw new Error('Note content must be between 1 and 1000 characters.')
    }

    const cleanTags = tags
      .map(t => t.trim().toLowerCase())
      .filter(Boolean)
      .slice(0, 10)
      .join(', ')

    return this.db.createNote(chatId, cleanTitle, cleanContent, cleanTags)
  }

  searchNotes(chatId: string, query?: string): NoteRecord[] {
    return this.db.searchNotes(chatId, query, 10)
  }

  deleteNote(chatId: string, noteId: number): boolean {
    if (!Number.isInteger(noteId) || noteId <= 0) {
      throw new Error('Note ID must be a positive integer.')
    }
    return this.db.deleteNote(chatId, noteId)
  }

  updateNote(chatId: string, noteId: number, title?: string, content?: string, tags?: string[]): NoteRecord | null {
    if (!Number.isInteger(noteId) || noteId <= 0) {
      throw new Error('Note ID must be a positive integer.')
    }
    const cleanTags = tags
      ? tags.map(t => t.trim().toLowerCase()).filter(Boolean).slice(0, 10).join(', ')
      : undefined
    return this.db.updateNote(chatId, noteId, title?.trim(), content?.trim(), cleanTags)
  }
}
