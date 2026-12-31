import { db } from "./db";
import { isDeepStrictEqual } from "node:util"
import { books, bookRevisions, bookDrafts, comments, type CreateBookRequest, type UpdateBookRequest, type BookResponse, type Comment } from "@shared/schema";
import { eq, and, desc, getTableColumns, inArray, isNull, sql } from "drizzle-orm";
import type { PublicationAcceptance } from "@shared/legal"
import { lockManuscript } from "./manuscriptLock"
import { recordPublicationAcceptance } from "./legal"

export type BookChangeType = "create" | "update" | "publish" | "unpublish" | "restore" | "delete"

export class BookRevisionConflictError extends Error {
  constructor(public readonly currentRevision: number) {
    super("El manuscrito cambió en otra sesión")
    this.name = "BookRevisionConflictError"
  }
}

type BookUpdateOptions = {
  expectedDraftRevision?: number
  expectedRevision?: number
  changedBy?: number | null
  changeType?: BookChangeType
  legalAcceptance?: PublicationAcceptance
}

type CatalogOptions = {
  before?: number
  limit?: number
  author?: string
  authorId?: number | null
  manageClassic?: boolean
  search?: string
  title?: string
}

export interface IStorage {
  getBooks(options?: CatalogOptions): Promise<any[]>;
  getBooksByAuthor(authorId: number): Promise<any[]>;
  getBook(id: number): Promise<BookResponse | undefined>;
  findBookByGutenbergId(gutenbergId: number): Promise<BookResponse | undefined>;
  getGutenbergReferences(ids: number[]): Promise<Pick<BookResponse, "id" | "gutenbergId" | "status" | "rightsHold">[]>;
  createBook(book: CreateBookRequest, options?: BookUpdateOptions): Promise<BookResponse>;
  updateBook(id: number, updates: UpdateBookRequest, options?: BookUpdateOptions): Promise<BookResponse>;
  deleteBook(id: number, changedBy?: number | null): Promise<void>;
}

export class DatabaseStorage implements IStorage {
  async getBooks(options: CatalogOptions = {}): Promise<any[]> {
    // El catálogo es una vista ligera: mandar el texto y todos los capítulos
    // de cada obra hacía crecer el primer arranque con toda la biblioteca.
    // El contenido completo se obtiene únicamente al abrir /api/books/:id.
    const { content: _content, chapters: _chapters, clientDraftId: _draftId, ...summaryColumns } = getTableColumns(books)
    // Keep literal % and _ searches. Fold diacritics without installing a PG extension.
    const fold = (column: typeof books.title | typeof books.author | typeof books.genre) =>
      sql`lower(translate(normalize(${column}, NFC), 'ÁÉÍÓÚÜáéíóúüÑ', 'AEIOUUaeiouuñ'))`
    const query = (options.title || options.search || "").normalize("NFC").toLowerCase()
      .replace(/[áéíóúü]/g, ch => ch.normalize("NFD")[0])
    const pattern = `%${query.replace(/[\\%_]/g, "\\$&")}%`
    const linked = options.author && options.authorId === null
      ? sql<boolean>`exists(select 1 from classic_links l where l.book_id=${books.id} and l.profile_key=${options.author.trim().normalize("NFC").toLowerCase()})`
      : sql<boolean>`false`
    const visible = options.manageClassic && options.authorId === null
      ? sql`(${books.status}='published' or (${books.status}='draft' and ${books.isClassic}=true and ${books.gutenbergId} > 0 and ${books.sourceMetadata}->>'provider'='gutenberg'))`
      : eq(books.status, "published")
    return await db.select({
      ...summaryColumns,
      editorialLink: linked,
      chapterCount: sql<number>`case
        when jsonb_typeof(${books.chapters}) = 'array' then jsonb_array_length(${books.chapters})
        when length(${books.content}) > 0 then 1 else 0 end`,
      openingLine: sql<string>`left(coalesce(nullif(${books.chapters}->0->>'content', ''), ${books.content}, ''), 320)`,
    }).from(books).where(and(visible, eq(books.rightsHold, false),
      options.before ? sql`${books.id} < ${options.before}` : undefined,
      options.author ? sql`(lower(${books.author}) = lower(${options.author}) or ${linked})` : undefined,
      options.authorId === null ? isNull(books.authorId) : options.authorId === undefined ? undefined : eq(books.authorId, options.authorId),
      options.title ? sql`${fold(books.title)} like ${pattern}`
        : options.search ? sql`(${fold(books.title)} like ${pattern} or ${fold(books.author)} like ${pattern} or ${fold(books.genre)} like ${pattern})` : undefined,
    )).orderBy(desc(books.id)).limit(Math.min(100, Math.max(1, Math.floor(options.limit || 50))))
  }

  async getBooksByAuthor(authorId: number): Promise<any[]> {
    const { content: _content, chapters: _chapters, ...summaryColumns } = getTableColumns(books)
    return db.select({
      ...summaryColumns,
      chapterCount: sql<number>`case
        when jsonb_typeof(${books.chapters}) = 'array' then jsonb_array_length(${books.chapters})
        when length(${books.content}) > 0 then 1 else 0 end`,
      openingLine: sql<string>`left(coalesce(nullif(${books.chapters}->0->>'content', ''), ${books.content}, ''), 320)`,
    }).from(books).where(and(
      eq(books.authorId, authorId),
      sql`${books.status} <> 'deleted'`,
    )).orderBy(desc(books.updatedAt))
  }

  async getBook(id: number): Promise<BookResponse | undefined> {
    const [book] = await db.select().from(books).where(eq(books.id, id));
    return book;
  }

  async findBookByGutenbergId(gutenbergId: number): Promise<BookResponse | undefined> {
    const [book] = await db.select().from(books).where(eq(books.gutenbergId, gutenbergId)).limit(1);
    return book;
  }

  async getGutenbergReferences(ids: number[]) {
    if (!ids.length) return []
    return db.select({ id: books.id, gutenbergId: books.gutenbergId, status: books.status, rightsHold: books.rightsHold })
      .from(books).where(inArray(books.gutenbergId, ids.slice(0, 32)))
  }

  async createBook(insertBook: CreateBookRequest, options: BookUpdateOptions = {}): Promise<BookResponse> {
    return db.transaction(async tx => {
      const [book] = await tx.insert(books).values({ ...insertBook, revision: 1, updatedAt: new Date() }).returning();
      await tx.insert(bookRevisions).values({
        bookId: book.id,
        revision: book.revision,
        snapshot: book as unknown as Record<string, unknown>,
        changeType: "create",
        createdBy: book.authorId,
      })
      await recordPublicationAcceptance(tx, book, options.changedBy ?? book.authorId, options.legalAcceptance)
      return book;
    })
  }

  async updateBook(id: number, updates: UpdateBookRequest, options: BookUpdateOptions = {}): Promise<BookResponse> {
    return db.transaction(async tx => {
      await lockManuscript(tx, id)
      // revision y timestamps son propiedad del servidor, incluso para admin.
      const safeUpdates = { ...updates } as Record<string, unknown>
      delete safeUpdates.revision
      delete safeUpdates.createdAt
      delete safeUpdates.updatedAt
      delete safeUpdates.rightsHold

      const condition = options.expectedRevision === undefined
        ? eq(books.id, id)
        : and(eq(books.id, id), eq(books.revision, options.expectedRevision))
      const [currentBook] = await tx.select().from(books).where(condition).for("update")
      const clearAcknowledgedDraft = async () => {
        if (!currentBook || options.expectedDraftRevision === undefined || !options.changedBy) return
        await tx.delete(bookDrafts).where(and(eq(bookDrafts.bookId, id),
          eq(bookDrafts.authorId, options.changedBy), eq(bookDrafts.baseRevision, currentBook.revision),
          eq(bookDrafts.draftRevision, options.expectedDraftRevision)))
      }
      if (currentBook && !options.legalAcceptance && Object.entries(safeUpdates).every(([key, value]) => value === undefined || isDeepStrictEqual((currentBook as any)[key], value))) {
        await clearAcknowledgedDraft(); return currentBook
      }
      const [updated] = await tx.update(books)
        .set({
          ...safeUpdates,
          revision: sql`${books.revision} + 1`,
          updatedAt: new Date(),
        })
        .where(condition)
        .returning()

      if (!updated) {
        const [current] = await tx.select({ revision: books.revision }).from(books).where(eq(books.id, id))
        if (current) throw new BookRevisionConflictError(current.revision)
        throw new Error("Book not found")
      }

      await tx.insert(bookRevisions).values({
        bookId: updated.id,
        revision: updated.revision,
        snapshot: updated as unknown as Record<string, unknown>,
        changeType: options.changeType ?? "update",
        createdBy: options.changedBy ?? null,
      })
      await recordPublicationAcceptance(tx, updated, options.changedBy, options.legalAcceptance, currentBook)
      await clearAcknowledgedDraft()
      return updated
    })
  }

  async deleteBook(id: number, changedBy: number | null = null): Promise<void> {
    // Retiro lógico: las órdenes, ejemplares, cartas, desbloqueos y ganancias
    // conservan sus claves foráneas. La obra deja de ser pública sin destruir
    // el historial económico ni las colecciones de los lectores.
    await db.transaction(async tx => {
      await lockManuscript(tx, id)
      const [updated] = await tx.update(books)
        .set({ status: "deleted", revision: sql`${books.revision} + 1`, updatedAt: new Date() })
        .where(eq(books.id, id))
        .returning()
      if (!updated) throw new Error("Book not found")
      await tx.delete(bookDrafts).where(eq(bookDrafts.bookId, id))
      await tx.insert(bookRevisions).values({
        bookId: updated.id,
        revision: updated.revision,
        snapshot: updated as unknown as Record<string, unknown>,
        changeType: "delete",
        createdBy: changedBy,
      })
    })
  }

  // ── COMENTARIOS ──────────────────────────────────────────
  async getComments(bookId: number, opts?: { chapterIndex?: number; includeHidden?: boolean }): Promise<Comment[]> {
    const conds = [eq(comments.bookId, bookId)]
    if (opts?.chapterIndex !== undefined) conds.push(eq(comments.chapterIndex, opts.chapterIndex))
    if (!opts?.includeHidden) conds.push(eq(comments.status, "visible"))
    return await db.select().from(comments)
      .where(and(...conds))
      .orderBy(desc(comments.createdAt))
  }

  async getComment(id: number): Promise<Comment | undefined> {
    const [c] = await db.select().from(comments).where(eq(comments.id, id))
    return c
  }

  async createComment(data: {
    bookId: number; chapterIndex: number; userId: number;
    userName: string; userAvatar: string; content: string;
  }): Promise<Comment> {
    const [c] = await db.insert(comments).values(data).returning()
    return c
  }

  async setCommentStatus(id: number, status: "visible" | "hidden"): Promise<Comment> {
    const [c] = await db.update(comments).set({ status }).where(eq(comments.id, id)).returning()
    return c
  }
}

export const storage = new DatabaseStorage();
