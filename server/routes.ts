import { registerAuthorRoutes } from "./authorRoutes"
import { isValidAuthorName } from "@shared/author-path"
import { preparePrintCopy, printCopySummary, PrintPreparationError } from "./printPreparation"
import type { Express } from "express";
import type { Server } from "http";
import { storage, BookRevisionConflictError, type BookChangeType } from "./storage";
import { api } from "@shared/routes";
import { z } from "zod";
import { requireAdmin, hasCapability, FOUNDER_EMAIL } from "./auth";
import { db } from "./db";
import { admins, books, licensedEditions, bookDrafts, bookRevisions, users, comments, authorProfiles, userState, readingProgress, savedBooks, bookTokens, printCopies, printCopyEvents, notifications, unlockedBooks, tokenOrders, authorEarnings, walletLedger, walletOrders, paperUsageEvents, bookCards, userCards, frames, userFrames, gachaConfig, gachaPity, gachaDraws, insertCommentSchema } from "@shared/schema";
import { randomBytes, createHash } from "crypto";
import { ADMIN_ROLES } from "../shared/admin-permissions";
import { rateLimit } from "./rateLimit";
import {
  validateCard, MAX_CARDS_PER_BOOK, MAX_LOOSE_CARDS,
  CARD_PRICE_MIN, CARD_PRICE_MAX,
} from "./cards";
import { validateFrame } from "./frames";
import { drawTicket } from "./gachaEngine";
import { registerAudioRoutes } from "./audio";
import { registerNarrativeRoutes } from "./narrative";
import { registerSpeechRoutes } from "./speech";
import { registerDirectionAgentRoutes } from "./directionAgent";
import { computeAllScores, canUseRarity, quotasFor, rungFor, LADDER, TYPE_SCALE } from "./rarity";
import { RARITIES, TICKET, PITY, pityCountdown, poolStatus } from "@shared/gacha";
import { PRICES, TINTA_PACKS, TINTA_CENTS, AUTHOR_SHARE_STORY, AUTHOR_SHARE_BOOK, priceFor, isStory, stripeEnabled, betaPaymentsEnabled, createCheckoutSession, economySnapshotForBook, refundStripePayment, verifyStripeWebhook, splitEarnings } from "./payments";
import { debitTinta } from "./economy";
import { COMMERCE_VERSION, tintaOrderCents } from "@shared/commerce";
import { displayTinta, TINTA_CURRENCY, PAID_TINTA_POLICY, paidFunding } from "@shared/tinta";
import { registerPayoutRoutes } from "./payouts";
import { isProtectedClaimKey, protectClaimKey, revealClaimKey, verifyClaimKey } from "./claimKeys";
import { lockPayment, reconcilePayment, recordPaymentIncident, registerPaymentIncidentRoutes } from "./paymentIncidents";
import { eq, and, inArray, desc, sql, getTableColumns } from "drizzle-orm";
import { narrativeProjects, experienceProfiles, speechProjects, speechProfiles, advancedDirectionProjects, directionAgentRuns, audiobookJobs, aiRequests, visualUploads, voiceProfiles } from "@shared/schema"
import { ACCOUNT_DELETION_NOTICE } from "@shared/account-retention"
import { isSafeHttpsUrl, isSafeImageSource } from "@shared/media";
import { PAPER_PLANS, PAPER_RATES } from "@shared/paper";
import { publicOriginForRequest } from "./security";
import { lookupDictionary, normalizeDictionaryLanguage } from "./dictionary";
import { translateText, SUPPORTED_LANGUAGES } from "./gutenberg";
import { registerGutenbergRoutes } from "./gutenberg-routes";
import { registerVisualUploadRoutes } from "./visualUploads";
import { registerLegalRoutes, LegalRequirementError, hasBookRight, rightsForBooks, offlineEdition, bookAcceptance, publicLegalBundle } from "./legal"
import { tokenAcceptanceSchema, tokenRightsFailure } from "@shared/legal"
import { freezeLicensedEdition, tokenEdition } from "./tokenEditions"
import { commercialApproval, registerRightsRoutes } from "./rightsCases"
import { grantAuthorizedSupportCards } from "./collectibleRights"
import { gachaLegalReady } from "./legalConfig"
import { legalAcceptances } from "@shared/schema"
import { patchSchema } from "@shared/patch-schema"
import { quoteToken } from "./tokenQuote"
import { lockManuscript } from "./manuscriptLock"
import { quoteCard, cardFingerprint } from "./cardQuote"
import { canEditBookFor, canViewBookFor, entitledBookIdsFor, readableEditionsFor, publicBookFor, withoutPremiumArt } from "./bookAccess"

const cloudBookDraftSchema = z.object({
  baseRevision: z.number().int().min(1),
  expectedDraftRevision: z.number().int().min(0),
  data: patchSchema(api.books.create.input),
}).strict()

const restoreBookRevisionSchema = z.object({
  asDraft: z.boolean().default(false),
  expectedDraftRevision: z.number().int().min(0).default(0),
  expectedRevision: z.number().int().min(1),
}).strict()

export async function registerRoutes(
  httpServer: Server,
  app: Express
): Promise<Server> {

  registerLegalRoutes(app)
  registerRightsRoutes(app)
  registerAudioRoutes(app)
  registerVisualUploadRoutes(app)
  registerNarrativeRoutes(app)
  registerSpeechRoutes(app)
  registerDirectionAgentRoutes(app)
  registerPayoutRoutes(app)
  registerPaymentIncidentRoutes(app)

  const AUTHOR_BOOK_FIELDS = [
    "title", "author", "coverUrl", "coverFx", "content", "synopsis", "genre",
    "chapters", "type", "status", "spotifyLink", "backCoverUrl", "premiumCoverUrl",
    "premiumBackUrl", "commentsEnabled", "publicationYear", "originalLanguage",
  ] as const
  function authorBookInput(input: any, user: any) {
    const safe: any = {}
    for (const key of AUTHOR_BOOK_FIELDS) if (input[key] !== undefined) safe[key] = input[key]
    safe.author = user?.name || input.author
    if (safe.status !== undefined && safe.status !== "published" && safe.status !== "draft") safe.status = "draft"
    return safe
  }

  const principal = (req: any) => req.isAuthenticated() ? req.user : null
  const canViewBook = (req: any, book: any) => canViewBookFor(principal(req), book)
  const canEditBook = (req: any, book: any) => canEditBookFor(principal(req), book)
  const entitledBookIds = (req: any, catalog: any[]) => entitledBookIdsFor(principal(req), catalog)
  const readableEditions = (req: any, catalog: any[], entitled?: Set<number>) => readableEditionsFor(principal(req), catalog, entitled)

  const PROFILE_FRAMES_BASE = new Set(["", "silver", "purple", "crimson", "azure", "emerald"])
  const PROFILE_FRAMES_ALL = new Set([...PROFILE_FRAMES_BASE, "metallic", "cosmic", "oldgold"])

  function cleanProfileFrame(value: unknown, admin: boolean, current = ""): string | null {
    if (typeof value !== "string") return null
    const frame = value.trim()
    if (PROFILE_FRAMES_BASE.has(frame) || (admin && PROFILE_FRAMES_ALL.has(frame)) || frame === current) return frame
    return null
  }

  async function allowedProfileFrame(value: unknown, userId: number, admin: boolean, current = ""): Promise<string | null> {
    if (typeof value !== "string") return null
    const requested = value.trim()
    const match = requested.match(/^gallery:(\d+)$/)
    if (!match) return cleanProfileFrame(requested, admin, current)
    const frameId = Number(match[1])
    const [frame] = await db.select().from(frames).where(eq(frames.id, frameId))
    if (!frame || (frame.target !== "profile" && frame.target !== "both")) return null
    if (admin || requested === current || (frame.visible && frame.priceTinta <= 0)) return requested
    const [owned] = await db.select().from(userFrames).where(and(
      eq(userFrames.userId, userId), eq(userFrames.frameId, frameId),
    ))
    return owned ? requested : null
  }

  const EXTERNAL_LANGS = new Set(Object.keys(SUPPORTED_LANGUAGES))
  function externalLanguage(value: unknown, fallback = "es"): string {
    const code = String(value || "").trim().toLowerCase().replace(/_/g, "-").split("-", 1)[0]
    return EXTERNAL_LANGS.has(code) ? code : fallback
  }

  function cleanSocialValue(value: unknown): string | null {
    if (typeof value !== "string") return null
    const clean = value.trim().slice(0, 300)
    if (!clean || /[\u0000-\u001f\u007f]/.test(clean)) return null
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(clean) && !isSafeHttpsUrl(clean, 300)) return null
    return clean
  }

  // ── GET /api/books ────────────────────────────────────
  app.get(api.books.list.path, async (req, res) => {
    try {
      const before = Number(req.query.before)
      const limit = Math.min(100, Math.max(1, Math.floor(Number(req.query.limit) || 50)))
      const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 120) : undefined
      const catalog = await storage.getBooks({ before: Number.isSafeInteger(before) && before > 0 ? before : undefined, limit, search });
      if (catalog.length === limit) res.setHeader("X-Next-Cursor", String(catalog.at(-1)!.id))
      const entitled = await entitledBookIds(req, catalog)
      res.json(catalog.map(book => withoutPremiumArt(book, entitled.has(book.id))));
    } catch (err) {
      res.status(500).json({ message: "Failed to fetch books" });
    }
  });

  // Fuente canónica de la biblioteca del autor, incluidos borradores. La
  // respuesta es ligera; el manuscrito completo se pide al abrir el editor.
  app.get("/api/books/mine", async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      res.setHeader("Cache-Control", "no-store")
      res.json(await storage.getBooksByAuthor((req.user as any).id))
    } catch {
      res.status(500).json({ message: "No se pudieron cargar tus obras" })
    }
  })

  // ── GET /api/books/:id ────────────────────────────────
  app.get("/api/books/:id/offline", async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const current = await storage.getBook(Number(req.params.id))
      if (!current) return res.status(404).json({ message: "Libro no encontrado" })
      const [book] = await readableEditions(req, [current])
      if (!book) return res.status(404).json({ message: "Libro no encontrado" })
      const edition = await offlineEdition(book, (req.user as any).id)
      const entitled = await entitledBookIds(req, [book])
      res.setHeader("Cache-Control", "private, no-store")
      res.json(withoutPremiumArt(edition, entitled.has(book.id)))
    } catch (err) {
      if (err instanceof LegalRequirementError) return res.status(err.status).json({ code: err.code, message: err.message })
      res.status(500).json({ message: "No se pudo preparar la descarga offline" })
    }
  })

  app.get(api.books.get.path, async (req, res) => {
    try {
      const currentBook = await storage.getBook(Number(req.params.id));
      if (!currentBook) return res.status(404).json({ message: "Book not found" });

      const [book] = await readableEditions(req, [currentBook])
      if (!book) return res.status(404).json({ message: "Book not found" });

      // Enriquecer con la foto y marco del autor (para la tarjeta de la sinopsis)
      let authorAvatar = "", authorFrame = ""
      try {
        if ((book as any).authorId) {
          const [u] = await db.select().from(users).where(eq(users.id, (book as any).authorId))
          authorAvatar = u?.avatar || ""
          authorFrame  = (u as any)?.frame || ""
        } else if (book.author) {
          const [ap] = await db.select().from(authorProfiles)
            .where(eq(authorProfiles.nameKey, book.author.toLowerCase()))
          authorAvatar = ap?.avatar || ""
          authorFrame  = (ap as any)?.frame || ""
        }
      } catch { /* si falla, simplemente no hay avatar */ }

      const entitled = await entitledBookIds(req, [book])
      res.json({ ...withoutPremiumArt(book as any, entitled.has(book.id)), authorAvatar, authorFrame });
    } catch (err) {
      res.status(500).json({ message: "Failed to fetch book" });
    }
  });

  // ── POST /api/books ───────────────────────────────────
  app.post("/api/books/drafts", rateLimit(60_000, 12), async (req, res) => {
    if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión para respaldar el borrador" })
    const draftId = z.string().regex(/^[a-zA-Z0-9_-]{1,80}$/).safeParse(req.body?.draftId)
    const parsed = api.books.create.input.safeParse({ ...req.body?.data, status: "draft", author: (req.user as any).name })
    if (!draftId.success || !parsed.success) return res.status(400).json({ message: "Borrador inválido" })
    const authorId = (req.user as any).id as number
    const book = await db.transaction(async tx => {
      await tx.execute(sql`select pg_advisory_xact_lock(72003, ${authorId})`)
      const [existing] = await tx.select().from(books).where(and(eq(books.authorId, authorId), eq(books.clientDraftId, draftId.data)))
      if (existing) return existing
      const [created] = await tx.insert(books).values({ ...authorBookInput(parsed.data, req.user), authorId, status: "draft", isAuthored: true, clientDraftId: draftId.data }).returning()
      await tx.insert(bookRevisions).values({ bookId: created.id, revision: created.revision, snapshot: created as unknown as Record<string, unknown>, changeType: "create", createdBy: authorId })
      return created
    })
    res.status(201).json(book)
  })

  // Asocia el libro al usuario autenticado si hay sesión activa
  app.post(api.books.create.path, rateLimit(60_000, 6), async (req, res) => {
    try {
      // Publicar requiere sesión (evita spam anónimo al catálogo)
      if (!req.isAuthenticated()) {
        return res.status(401).json({ message: "Inicia sesión para publicar" });
      }
      const { legalAcceptance, ...input } = api.books.create.input.parse(req.body);

      // El autor es SIEMPRE quien está en la sesión (no se acepta del body)
      const authorId = (req.user as any)?.id ?? null;

      const book = await storage.createBook({
        ...authorBookInput(input, req.user),
        authorId,
      }, { changedBy: authorId, legalAcceptance });
      res.status(201).json(book);
    } catch (err) {
      if (err instanceof LegalRequirementError) return res.status(err.status).json({ message: err.message, code: err.code })
      if (err instanceof z.ZodError) {
        return res.status(400).json({
          message: err.issues[0].message,
          field:   err.issues[0].path.join("."),
        });
      }
      res.status(500).json({ message: "Failed to create book" });
    }
  });

  // ── PUT /api/books/:id ────────────────────────────────
  // Solo el autor puede actualizar su propio libro
  app.put(api.books.update.path, rateLimit(60_000, 24), async (req, res) => {
    try {
      const id      = Number(req.params.id);
      const existing = await storage.getBook(id);

      if (!existing) return res.status(404).json({ message: "Book not found" });

      const userIsAdmin = req.isAuthenticated() && hasCapability(req.user, "manageCatalog");

      // Autorización:
      //  - Admin puede editar cualquier libro (incluidos los clásicos).
      //  - Si el libro tiene autor, solo ese autor (o un admin) puede editarlo.
      //  - Si el libro NO tiene autor (clásico/catálogo), solo un admin puede editarlo.
      if (!userIsAdmin) {
        if (existing.authorId) {
          const userId = req.isAuthenticated() ? (req.user as any)?.id : null;
          if (existing.authorId !== userId) {
            return res.status(403).json({ message: "No tienes permiso para editar este libro" });
          }
        } else {
          return res.status(403).json({ message: "Solo un administrador puede editar este libro" });
        }
      }

      const input = api.books.update.input.parse(req.body)
      const { expectedRevision, expectedDraftRevision, legalAcceptance, ...requestedUpdates } = input
      const updates = userIsAdmin ? requestedUpdates : authorBookInput(requestedUpdates, req.user)
      // A catalog edit cannot transfer ownership or overwrite the original Gutenberg credit.
      if (existing.isClassic && existing.authorId === null && existing.gutenbergId) {
        for (const key of ["author", "authorId", "isClassic", "sourceMetadata", "gutenbergId", "isAuthored"]) delete (updates as any)[key]
      }
      // Un autor puede corregir una obra moderada, pero no levantar su propia
      // revisión. Sólo el flujo administrativo de visibilidad puede hacerlo.
      if (!userIsAdmin && existing.status === "review") updates.status = "review"
      let changeType: BookChangeType = "update"
      if (existing.status !== "published" && updates.status === "published") changeType = "publish"
      if (existing.status === "published" && updates.status === "draft") changeType = "unpublish"
      const updated = await storage.updateBook(id, updates, {
        expectedRevision, expectedDraftRevision,
        changedBy: req.isAuthenticated() ? (req.user as any).id : null,
        changeType,
        legalAcceptance,
      });
      res.json(updated);
    } catch (err) {
      if (err instanceof LegalRequirementError) return res.status(err.status).json({ message: err.message, code: err.code })
      if (err instanceof BookRevisionConflictError) {
        return res.status(409).json({
          message: "El manuscrito cambió en otra sesión. Conservamos tu borrador para que puedas compararlo.",
          currentRevision: err.currentRevision,
        })
      }
      if (err instanceof z.ZodError) {
        return res.status(400).json({
          message: err.issues[0].message,
          field:   err.issues[0].path.join("."),
        });
      }
      res.status(500).json({ message: "Failed to update book" });
    }
  });

  // ── BORRADOR CLOUD DEL EDITOR NORMAL ───────────────────
  app.get("/api/books/:id/draft", async (req, res) => {
    try {
      const id = Number(req.params.id)
      const book = await storage.getBook(id)
      if (!book) return res.status(404).json({ message: "Libro no encontrado" })
      if (!canEditBook(req, book)) return res.status(403).json({ message: "No tienes permiso para editar este libro" })
      const [draft] = await db.select().from(bookDrafts).where(and(eq(bookDrafts.bookId, id), eq(bookDrafts.authorId, (req.user as any).id)))
      res.json({ draft: draft ?? null, currentRevision: book.revision })
    } catch {
      res.status(500).json({ message: "No se pudo cargar el borrador" })
    }
  })

  async function persistDraft(req: import("express").Request, res: import("express").Response, id: number,
    parsed: z.infer<typeof cloudBookDraftSchema>, restored = false) {
      const userId = (req.user as any).id as number
      const saved = await db.transaction(async tx => {
        await lockManuscript(tx, id)
        const [book] = await tx.select().from(books).where(eq(books.id, id)).for("update")
        if (!book || book.status === "deleted") return { code: 404, message: "Libro no encontrado" } as const
        if (!canEditBook(req, book)) return { code: 403, message: "No tienes permiso para editar este libro" } as const
        if (book.rightsHold || !["published", "draft"].includes(book.status)) return { code: 409, message: "La obra está retenida o en revisión" } as const
        if (parsed.baseRevision !== book.revision) {
          return { code: 409, message: "La obra cambió desde que comenzó este borrador.", currentRevision: book.revision } as const
        }
        const [current] = await tx.select().from(bookDrafts).where(eq(bookDrafts.bookId, id))
        const expected = parsed.expectedDraftRevision
        if ((current && current.authorId !== userId) || (current?.draftRevision ?? 0) !== expected) {
          return { conflict: current?.draftRevision ?? 0, draft: null }
        }
        const nextRevision = expected + 1
        const [draft] = await tx.insert(bookDrafts).values({
          bookId: id,
          authorId: userId,
          baseRevision: parsed.baseRevision,
          draftRevision: nextRevision,
          data: parsed.data as Record<string, unknown>,
          updatedAt: new Date(),
        }).onConflictDoUpdate({
          target: bookDrafts.bookId,
          set: {
            authorId: userId,
            baseRevision: parsed.baseRevision,
            draftRevision: nextRevision,
            data: parsed.data as Record<string, unknown>,
            updatedAt: new Date(),
          },
        }).returning()
        return { conflict: null, draft }
      })
      if ("code" in saved) return res.status(saved.code!).json(saved)
      if (saved.conflict !== null) {
        return res.status(409).json({
          message: "Existe un borrador más reciente en otra sesión.",
          currentDraftRevision: saved.conflict,
        })
      }
      return res.json({ draft: saved.draft, ...(restored ? { restoredToDraft: true } : {}) })
  }

  app.put("/api/books/:id/draft", rateLimit(60_000, 30), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const id = Number(req.params.id)
      const parsed = cloudBookDraftSchema.parse(req.body)
      return await persistDraft(req, res, id, parsed)
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.issues[0].message })
      res.status(500).json({ message: "No se pudo guardar el borrador" })
    }
  })

  app.delete("/api/books/:id/draft", rateLimit(60_000, 30), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const id = Number(req.params.id)
      const expected = z.number().int().min(0).parse(req.body?.expectedDraftRevision)
      const result = await db.transaction(async tx => {
        await lockManuscript(tx, id)
        const [book] = await tx.select().from(books).where(eq(books.id, id)).for("update")
        if (!book || book.status === "deleted") return 404
        if (!canEditBook(req, book)) return 403
        const [draft] = await tx.select().from(bookDrafts).where(eq(bookDrafts.bookId, id))
        if ((draft && draft.authorId !== (req.user as any).id) || (draft?.draftRevision ?? 0) !== expected) return 409
        await tx.delete(bookDrafts).where(eq(bookDrafts.bookId, id))
        return 204
      })
      if (result !== 204) return res.status(result).json({ message: result === 409 ? "Existe un borrador más reciente. Recárgalo antes de descartarlo." : "Borrador no disponible" })
      res.status(204).send()
    } catch (err) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: "Indica la revisión del borrador que quieres descartar" })
      res.status(500).json({ message: "No se pudo eliminar el borrador" })
    }
  })

  // ── HISTORIAL DE MANUSCRITOS ───────────────────────────
  app.get("/api/books/:id/revisions", async (req, res) => {
    try {
      const id = Number(req.params.id)
      const [book] = await db.select({ authorId: books.authorId, revision: books.revision }).from(books).where(and(eq(books.id, id), sql`${books.status} <> 'deleted'`))
      if (!book) return res.status(404).json({ message: "Libro no encontrado" })
      if (!canEditBook(req, book)) return res.status(403).json({ message: "No tienes permiso para ver el historial" })
      const before = Number(req.query.before)
      const revisions = await db.select({ id: bookRevisions.id, revision: bookRevisions.revision, changeType: bookRevisions.changeType, createdAt: bookRevisions.createdAt, createdBy: bookRevisions.createdBy }).from(bookRevisions)
        .where(and(eq(bookRevisions.bookId, id), Number.isSafeInteger(before) && before > 0 ? sql`${bookRevisions.revision} < ${before}` : undefined))
        .orderBy(desc(bookRevisions.revision))
        .limit(50)
      res.json({ currentRevision: book.revision, revisions, nextBefore: revisions.length === 50 ? revisions.at(-1)!.revision : null })
    } catch {
      res.status(500).json({ message: "No se pudo cargar el historial" })
    }
  })

  app.post("/api/books/:id/revisions/:revision/restore", rateLimit(60_000, 6), async (req, res) => {
    try {
      const id = Number(req.params.id)
      const revision = Number(req.params.revision)
      const parsed = restoreBookRevisionSchema.parse(req.body)
      const book = await storage.getBook(id)
      if (!book) return res.status(404).json({ message: "Libro no encontrado" })
      if (!canEditBook(req, book)) return res.status(403).json({ message: "No tienes permiso para restaurar esta obra" })
      const [historic] = await db.select().from(bookRevisions).where(and(
        eq(bookRevisions.bookId, id), eq(bookRevisions.revision, revision),
      ))
      if (!historic) return res.status(404).json({ message: "Revisión no encontrada" })
      const safeSnapshot: any = {}
      for (const key of AUTHOR_BOOK_FIELDS) {
        if ((historic.snapshot as any)?.[key] !== undefined) safeSnapshot[key] = (historic.snapshot as any)[key]
      }
      // Restaurar texto/diseño no debe publicar, retirar o reasignar la obra
      // como efecto lateral. El autor visible de un clásico también se conserva.
      safeSnapshot.status = book.status
      if (!hasCapability(req.user, "manageCatalog")) safeSnapshot.author = (req.user as any)?.name || book.author
      if (parsed.asDraft || book.status === "published") {
        safeSnapshot.status = "draft"
        safeSnapshot.author = book.author
        return await persistDraft(req, res, id, cloudBookDraftSchema.parse({
          baseRevision: parsed.expectedRevision, expectedDraftRevision: parsed.expectedDraftRevision, data: safeSnapshot,
        }), true)
      }
      const restored = await storage.updateBook(id, safeSnapshot, {
        expectedRevision: parsed.expectedRevision,
        changedBy: (req.user as any).id,
        changeType: "restore",
      })
      res.json(restored)
    } catch (err) {
      if (err instanceof LegalRequirementError) return res.status(err.status).json({ message: err.message, code: err.code })
      if (err instanceof BookRevisionConflictError) {
        return res.status(409).json({ message: err.message, currentRevision: err.currentRevision })
      }
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.issues[0].message })
      res.status(500).json({ message: "No se pudo restaurar la revisión" })
    }
  })

  // ── DELETE /api/books/:id ─────────────────────────────
  app.delete(api.books.delete.path, rateLimit(60_000, 12), async (req, res) => {
    try {
      const id       = Number(req.params.id);
      const existing = await storage.getBook(id);

      if (!existing) return res.status(404).json({ message: "Book not found" });

      // Autorización estricta:
      //  - Hay que estar autenticado SIEMPRE.
      //  - Admin puede borrar cualquier libro.
      //  - El autor solo puede borrar los suyos.
      //  - Libros sin autor (clásicos) solo los borra un admin.
      if (!req.isAuthenticated()) {
        return res.status(401).json({ message: "Inicia sesión" });
      }
      const userIsAdmin = hasCapability(req.user, "manageCatalog");
      const userId      = (req.user as any)?.id;
      const isOwner     = !!existing.authorId && existing.authorId === userId;
      if (!userIsAdmin && !isOwner) {
        return res.status(403).json({ message: "No tienes permiso para eliminar este libro" });
      }

      await storage.deleteBook(id, userId);
      res.status(204).send();
    } catch (err) {
      res.status(500).json({ message: "Failed to delete book" });
    }
  });

  // ════════════════════════════════════════════════════════
  // COMENTARIOS
  // ════════════════════════════════════════════════════════

  // Helper: ¿el usuario puede moderar este libro? (autor o admin)
  async function canModerate(req: any, book: any): Promise<boolean> {
    if (!req.isAuthenticated()) return false
    if (hasCapability(req.user, "manageCatalog")) return true
    const userId = (req.user as any)?.id
    return !!(book.authorId && book.authorId === userId)
  }

  // LISTAR comentarios de un libro (opcionalmente de un capítulo)
  // El autor/admin ve también los ocultos (para moderar).
  app.get("/api/books/:id/comments", async (req, res) => {
    try {
      const bookId = Number(req.params.id)
      if (isNaN(bookId)) return res.status(400).json({ message: "ID inválido" })

      const book = await storage.getBook(bookId)
      if (!book) return res.status(404).json({ message: "Libro no encontrado" })
      if (!canViewBook(req, book)) return res.status(404).json({ message: "Libro no encontrado" })

      const chapterParam = req.query.chapter
      const chapterIndex = chapterParam !== undefined ? Number(chapterParam) : undefined

      const moderator = await canModerate(req, book)
      const list = await storage.getComments(bookId, {
        chapterIndex: chapterIndex !== undefined && !isNaN(chapterIndex) ? chapterIndex : undefined,
        includeHidden: moderator,
      })

      res.json({
        commentsEnabled: book.commentsEnabled !== false,
        canModerate:     moderator,
        comments:        list,
      })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error cargando comentarios" })
    }
  })

  // PUBLICAR un comentario (requiere sesión)
  app.post("/api/books/:id/comments", rateLimit(60_000, 6), async (req, res) => {
    try {
      if (!req.isAuthenticated()) {
        return res.status(401).json({ message: "Inicia sesión para comentar" })
      }
      const bookId = Number(req.params.id)
      if (isNaN(bookId)) return res.status(400).json({ message: "ID inválido" })

      const book = await storage.getBook(bookId)
      if (!book) return res.status(404).json({ message: "Libro no encontrado" })
      if (!canViewBook(req, book)) return res.status(404).json({ message: "Libro no encontrado" })
      if (book.commentsEnabled === false) {
        return res.status(403).json({ message: "Los comentarios están desactivados en esta obra" })
      }

      const parsed = insertCommentSchema.safeParse({
        bookId,
        chapterIndex: req.body?.chapterIndex ?? 0,
        content:      req.body?.content ?? "",
      })
      if (!parsed.success) {
        return res.status(400).json({ message: parsed.error.issues[0]?.message || "Comentario inválido" })
      }
      const chapterCount = Array.isArray(book.chapters) && book.chapters.length ? book.chapters.length : 1
      const chapterIndex = parsed.data.chapterIndex ?? 0
      if (!Number.isInteger(chapterIndex) || chapterIndex < -1 || chapterIndex >= chapterCount) {
        return res.status(400).json({ message: "El capítulo no existe" })
      }

      const user = req.user as any
      const created = await storage.createComment({
        bookId,
        chapterIndex,
        userId:       user.id,
        userName:     user.name || "Lector",
        userAvatar:   user.avatar || "",
        content:      parsed.data.content,
      })
      res.status(201).json(created)
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error publicando comentario" })
    }
  })

  // MODERAR un comentario: ocultar o restaurar (autor del libro o admin)
  app.patch("/api/comments/:id/status", rateLimit(60_000, 30), async (req, res) => {
    try {
      const id = Number(req.params.id)
      if (isNaN(id)) return res.status(400).json({ message: "ID inválido" })

      const status = String(req.body?.status || "")
      if (status !== "visible" && status !== "hidden") {
        return res.status(400).json({ message: "Estado inválido" })
      }

      const comment = await storage.getComment(id)
      if (!comment) return res.status(404).json({ message: "Comentario no encontrado" })

      const book = await storage.getBook(comment.bookId)
      if (!book || !(await canModerate(req, book))) {
        return res.status(403).json({ message: "No tienes permiso para moderar" })
      }

      const updated = await storage.setCommentStatus(id, status as "visible" | "hidden")
      res.json(updated)
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error moderando" })
    }
  })

  // ENCENDER/APAGAR comentarios en una obra (autor del libro o admin)
  app.patch("/api/books/:id/comments-enabled", rateLimit(60_000, 20), async (req, res) => {
    try {
      const bookId = Number(req.params.id)
      if (isNaN(bookId)) return res.status(400).json({ message: "ID inválido" })

      const book = await storage.getBook(bookId)
      if (!book) return res.status(404).json({ message: "Libro no encontrado" })
      if (!(await canModerate(req, book))) {
        return res.status(403).json({ message: "No tienes permiso" })
      }

      const enabled = !!req.body?.enabled
      const updated = await storage.updateBook(bookId, { commentsEnabled: enabled } as any, {
        changedBy: (req.user as any).id,
      })
      res.json({ commentsEnabled: updated.commentsEnabled })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  registerGutenbergRoutes(app, { storage, requireAdmin, isAdmin: user => hasCapability(user, "manageCatalog"), rateLimit, projectPublicBook: (req, book) => publicBookFor(principal(req), book) })

  // ── ADMIN: ELIMINAR LIBRO DEL CATÁLOGO ──────────────────
  app.delete("/api/admin/books/:id", requireAdmin, rateLimit(60_000, 10), async (req, res) => {
    try {
      const id = Number(req.params.id)
      if (isNaN(id)) return res.status(400).json({ message: "ID inválido" })

      const existing = await storage.getBook(id)
      if (!existing) return res.status(404).json({ message: "Libro no encontrado" })

      await storage.deleteBook(id, (req.user as any).id)
      res.status(204).send()
    } catch (err: any) {
      console.error("Admin delete error:", err)
      res.status(500).json({ message: err.message || "Error eliminando libro" })
    }
  })

  // ── ADMIN: LISTAR TODOS LOS LIBROS (incluye ocultos/borradores) ──
  // Para que el admin pueda ver y auditar los libros "en revisión"
  app.get("/api/admin/books/all", requireAdmin, async (req, res) => {
    try {
      const before = Number(req.query.before)
      if (req.query.status === "gutenberg-drafts") {
        res.setHeader("Cache-Control", "private, no-store")
        const queue = await db.select({ id: books.id, title: books.title, author: books.author, status: books.status,
          gutenbergId: books.gutenbergId }).from(books).where(and(
            eq(books.status, "draft"), eq(books.isClassic, true), eq(books.rightsHold, false),
            sql`${books.authorId} is null and ${books.gutenbergId} > 0 and ${books.sourceMetadata}->>'provider'='gutenberg'`,
            Number.isSafeInteger(before) && before > 0 ? sql`${books.id} < ${before}` : undefined
          )).orderBy(desc(books.id)).limit(13)
        if (queue.length > 12) res.setHeader("X-Next-Cursor", String(queue[11].id))
        return res.json(queue.slice(0, 12))
      }
      const { content: _content, chapters: _chapters, ...columns } = getTableColumns(books)
      const all = await db.select({ ...columns, chapterCount: sql<number>`jsonb_array_length(${books.chapters})` }).from(books)
        .where(and(Number.isSafeInteger(before) && before > 0 ? sql`${books.id} < ${before}` : undefined,
          req.query.status === "review" ? eq(books.status, "review") : undefined))
        .orderBy(desc(books.id)).limit(50)
      if (all.length === 50) res.setHeader("X-Next-Cursor", String(all.at(-1)!.id))
      res.json(all)
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // ── ADMIN: CAMBIAR VISIBILIDAD DE UN LIBRO ──
  // Ocultar para revisión ("review") o volver a publicar ("published")
  app.patch("/api/admin/books/:id/visibility", requireAdmin, rateLimit(60_000, 30), async (req, res) => {
    try {
      const id = Number(req.params.id)
      if (isNaN(id)) return res.status(400).json({ message: "ID inválido" })

      const status = String(req.body?.status || "")
      if (status !== "review" && status !== "published") {
        return res.status(400).json({ message: "Estado inválido" })
      }

      const existing = await storage.getBook(id)
      if (!existing) return res.status(404).json({ message: "Libro no encontrado" })

      const updated = await storage.updateBook(id, { status } as any, {
        changedBy: (req.user as any).id,
        changeType: status === "published" ? "publish" : "unpublish",
        legalAcceptance: req.body?.legalAcceptance,
      })
      res.json(updated)
    } catch (err: any) {
      console.error("Visibility error:", err)
      if (err instanceof LegalRequirementError) return res.status(err.status).json({ message: err.message, code: err.code })
      res.status(500).json({ message: err.message || "Error cambiando visibilidad" })
    }
  })

  // ── ADMIN: VERIFICAR ROL ──────────────────────────────────
  app.get("/api/admin/me", requireAdmin, (req, res) => {
    res.json({ isAdmin: true, user: req.user })
  })

  // ── ADMIN: LISTAR ADMINISTRADORES ────────────────────────
  app.get("/api/admin/admins", requireAdmin, async (_req, res) => {
    try {
      const rows = await db.select().from(admins)
      res.json(rows.map(row => ({ ...row, isFounder: row.email.trim().toLowerCase() === FOUNDER_EMAIL })))
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // ── ADMIN: AGREGAR ADMINISTRADOR ─────────────────────────
  app.post("/api/admin/admins", requireAdmin, rateLimit(60_000, 10), async (req, res) => {
    try {
      const parsedEmail = z.string().trim().email().max(254).safeParse(req.body?.email)
      if (!parsedEmail.success) {
        return res.status(400).json({ message: "Email inválido" })
      }
      const email = parsedEmail.data.toLowerCase()
      const addedBy = (req.user as any)?.email || "unknown"
      const existing = await db.select().from(admins).where(eq(admins.email, email))
      if (existing.length > 0) {
        return res.status(409).json({ message: "Este email ya es administrador" })
      }
      const parsedRole = z.enum(ADMIN_ROLES).safeParse(req.body?.role ?? "catalog")
      if (!parsedRole.success) return res.status(400).json({ message: "Selecciona un rol válido" })
      const role = parsedRole.data
      const [row] = await db.insert(admins).values({ email, addedBy, role }).returning()
      res.status(201).json(row)
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  app.patch("/api/admin/admins/:email", requireAdmin, rateLimit(60_000, 10), async (req, res) => {
    const role = z.enum(ADMIN_ROLES).safeParse(req.body?.role)
    if (!role.success) return res.status(400).json({ message: "Selecciona un rol válido" })
    const email = String(req.params.email).trim().toLowerCase()
    if (email === FOUNDER_EMAIL) return res.status(403).json({ message: "El fundador conserva sus permisos" })
    const [updated] = await db.update(admins).set({ role: role.data })
      .where(eq(admins.email, email)).returning()
    if (!updated) return res.status(404).json({ message: "Administrador no encontrado" })
    res.json(updated)
  })

  // ── ADMIN: ELIMINAR ADMINISTRADOR ────────────────────────
  app.delete("/api/admin/admins/:email", requireAdmin, rateLimit(60_000, 10), async (req, res) => {
    try {
      const emailToRemove = decodeURIComponent(String(req.params.email)).trim().toLowerCase()
      // El fundador no puede ser eliminado
      if (emailToRemove === FOUNDER_EMAIL) {
        return res.status(403).json({ message: "No puedes eliminar al administrador fundador" })
      }
      await db.delete(admins).where(eq(admins.email, emailToRemove))
      res.status(204).send()
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })


  // ── PROXY DICCIONARIO ────────────────────────────────────
  app.get("/api/dictionary/:word", rateLimit(60_000, 30), async (req, res) => {
    const word     = String(req.params.word || "").normalize("NFKC").trim().slice(0, 80)
    const userLang = normalizeDictionaryLanguage(externalLanguage(req.query.lang))
    const target   = normalizeDictionaryLanguage(externalLanguage(req.query.target, userLang), userLang)
    if (!word || word.length < 2 || !/^[\p{L}\p{M}'’-]+$/u.test(word)) {
      return res.status(400).json({
        word, sourceLanguage: userLang, targetLanguage: target,
        definitionLanguage: target, senses: [], translation: "", source: "", sourceUrl: "",
      })
    }
    try {
      res.json(await lookupDictionary(word, userLang, target, translateText))
    } catch {
      res.json({
        word, sourceLanguage: userLang, targetLanguage: target,
        definitionLanguage: target, senses: [], translation: "", source: "", sourceUrl: "",
      })
    }
  })


  // ── PERFIL DE AUTOR ──────────────────────────────────────
  registerAuthorRoutes(app)

  // CORAZONES de una obra: señal de mérito orgánico (sin estrellas).
  // Se compone de apoyos (unlockedBooks) + lectores que avanzaron de verdad.
  // No es un ranking comparativo, solo un reflejo de que la obra resonó.
  app.get("/api/books/:id/hearts", async (req, res) => {
    try {
      const bookId = Number(req.params.id)
      if (isNaN(bookId)) return res.status(400).json({ message: "ID inválido" })

      const book = await storage.getBook(bookId)
      if (!book || !canViewBook(req, book)) return res.status(404).json({ message: "Libro no encontrado" })
      const totalChapters = Array.isArray(book?.chapters) ? book.chapters.length : 1

      // Apoyos: cuántos desbloquearon la obra apoyándola (no reclamos físicos)
      const supports = await db.select().from(unlockedBooks)
        .where(and(eq(unlockedBooks.bookId, bookId), eq(unlockedBooks.source, "support")))
      const supportCount = supports.length

      // Retención: lectores cuyo capítulo más lejano llegó cerca del final
      const progresses = await db.select().from(readingProgress)
        .where(eq(readingProgress.bookId, String(bookId)))
      const readers = progresses.length
      const finishers = progresses.filter(p => p.completed).length

      // El corazón pondera sobre todo la RETENCIÓN: quien termina de leer pesa
      // más que un apoyo. Terminar=4, apoyar=3, empezar=1. La lectura manda.
      const hearts = finishers * 4 + supportCount * 3 + Math.max(0, readers - finishers)

      res.json({ hearts, supportCount, readers, finishers, totalChapters })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // ── PERFIL: el autor edita su bio y enlaces sociales ──
  app.patch("/api/profile", rateLimit(60_000, 12), async (req, res) => {
    try {
      if (!req.isAuthenticated()) {
        return res.status(401).json({ message: "Inicia sesión" })
      }
      const userId = (req.user as any)?.id

      // Solo se permiten estas redes (lista curada). Cada valor es texto.
      const ALLOWED = ["instagram", "x", "telegram", "youtube", "tiktok", "wikipedia", "website", "patreon", "kofi"]
      const incoming = (req.body?.socialLinks || {}) as Record<string, string>
      const clean: Record<string, string> = {}
      for (const key of ALLOWED) {
        const val = cleanSocialValue(incoming[key])
        if (val) clean[key] = val
      }

      const bio = typeof req.body?.bio === "string"
        ? req.body.bio.trim().slice(0, 500)
        : undefined

      const updates: any = { updatedAt: new Date() }
      if (req.body?.socialLinks !== undefined) {
        if (!req.body.socialLinks || typeof req.body.socialLinks !== "object" || Array.isArray(req.body.socialLinks)) {
          return res.status(400).json({ message: "Enlaces sociales inválidos" })
        }
        updates.socialLinks = clean
      }
      if (bio !== undefined) updates.bio = bio

      // Marco del avatar (id corto)
      if (typeof req.body?.frame === "string") {
        const frame = await allowedProfileFrame(
          req.body.frame, userId, hasCapability(req.user, "manageFrames"), String((req.user as any)?.frame || ""),
        )
        if (frame === null) return res.status(403).json({ message: "No tienes acceso a ese marco" })
        updates.frame = frame
      }

      // Foto propia (base64 o enlace). Marca customAvatar para no perderla al re-loguear.
      if (typeof req.body?.avatar === "string") {
        const av = req.body.avatar.trim().slice(0, 3_000_000)
        if (!isSafeImageSource(av)) return res.status(400).json({ message: "Imagen de perfil no permitida" })
        updates.avatar = av
        updates.customAvatar = av.length > 0   // si la quita, vuelve a tomar la de Google al loguear
      }

      // Banner (portada del perfil)
      if (typeof req.body?.banner === "string") {
        const banner = req.body.banner.trim().slice(0, 3_000_000)
        if (!isSafeImageSource(banner)) return res.status(400).json({ message: "Banner no permitido" })
        updates.banner = banner
      }

      const [updated] = await db.update(users).set(updates).where(eq(users.id, userId)).returning()
      res.json({
        bio:         (updated as any)?.bio || "",
        avatar:      (updated as any)?.avatar || "",
        banner:      (updated as any)?.banner || "",
        frame:       (updated as any)?.frame || "",
        socialLinks: (updated as any)?.socialLinks || {},
      })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error guardando perfil" })
    }
  })

  // ── ADMIN: editar el perfil de un autor CLÁSICO (sin cuenta) ──
  app.patch("/api/admin/authors/:name", requireAdmin, rateLimit(60_000, 12), async (req, res) => {
    try {
      const name    = String(req.params.name)
      if (!isValidAuthorName(name)) return res.status(400).json({ message: "Autor inválido" })
      const nameKey = name.toLowerCase()

      const ALLOWED = ["instagram", "x", "telegram", "youtube", "tiktok", "wikipedia", "website", "patreon", "kofi"]
      const incoming = (req.body?.socialLinks || {}) as Record<string, string>
      const clean: Record<string, string> = {}
      for (const key of ALLOWED) {
        const val = cleanSocialValue(incoming[key])
        if (val) clean[key] = val
      }

      const bio    = typeof req.body?.bio === "string"    ? req.body.bio.trim().slice(0, 500)    : ""
      // El avatar puede ser una foto en base64 (larga) o un enlace (corto).
      const avatar = typeof req.body?.avatar === "string" ? req.body.avatar.trim().slice(0, 3_000_000) : ""
      const frame  = await allowedProfileFrame(req.body?.frame, (req.user as any)?.id, true) ?? ""
      const banner = typeof req.body?.banner === "string" ? req.body.banner.trim().slice(0, 3_000_000) : ""
      if (!isSafeImageSource(avatar) || !isSafeImageSource(banner)) {
        return res.status(400).json({ message: "Imagen no permitida" })
      }

      const fields = { bio, avatar, banner, frame, socialLinks: clean, updatedAt: new Date() }
      const [profile] = await db.insert(authorProfiles).values({ nameKey, displayName: name, ...fields })
        .onConflictDoUpdate({ target: authorProfiles.nameKey, set: fields }).returning()
      res.json(profile)
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error guardando perfil del clásico" })
    }
  })

  // ════════════════════════════════════════════════════════
  // SINCRONIZACIÓN (racha + progreso de lectura)
  // ════════════════════════════════════════════════════════

  // Leer el estado del usuario (para juntarlo con lo local al abrir la app)
  app.get("/api/sync/state", async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id

      const [state] = await db.select().from(userState).where(eq(userState.userId, userId))
      const progress = await db.select().from(readingProgress).where(eq(readingProgress.userId, userId))

      res.json({
        streak: state
          ? { days: state.streakDays, lastDate: state.streakLastDate || "" }
          : null,
        progress: progress.map(p => ({
          bookId: p.bookId, chapter: p.chapter, maxChapter: p.maxChapter, completed: p.completed,
          updatedAt: p.updatedAt,
        })),
      })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // Subir la racha (lo local manda; el servidor solo respalda el valor)
  app.put("/api/sync/streak", rateLimit(60_000, 30), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id

      const rawDays = Number(req.body?.days)
      if (!Number.isInteger(rawDays) || rawDays < 0 || rawDays > 36_500) {
        return res.status(400).json({ message: "Racha inválida" })
      }
      const days     = rawDays
      const lastDate = typeof req.body?.lastDate === "string" ? req.body.lastDate.slice(0, 40) : ""

      const [existing] = await db.select().from(userState).where(eq(userState.userId, userId))
      if (existing) {
        await db.update(userState)
          .set({ streakDays: days, streakLastDate: lastDate, updatedAt: new Date() })
          .where(eq(userState.userId, userId))
      } else {
        await db.insert(userState).values({ userId, streakDays: days, streakLastDate: lastDate })
      }
      res.json({ ok: true })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // El capítulo actual puede retroceder; maxChapter conserva el avance máximo.
  app.put("/api/sync/progress", rateLimit(60_000, 60), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id

      const numericBookId = Number(req.body?.bookId)
      if (!Number.isInteger(numericBookId) || numericBookId <= 0 || numericBookId > 2_147_483_647) {
        return res.status(400).json({ message: "Libro inválido" })
      }
      const currentBook = await storage.getBook(numericBookId)
      const [book] = await readableEditions(req, currentBook ? [currentBook] : [])
      if (!book) return res.status(404).json({ message: "Libro no encontrado" })
      const rawChapter = Number(req.body?.chapter)
      const rawMaxChapter = Number(req.body?.maxChapter)
      if (!Number.isInteger(rawChapter) || !Number.isInteger(rawMaxChapter)
          || rawChapter < 0 || rawMaxChapter < 0) {
        return res.status(400).json({ message: "Progreso inválido" })
      }
      const chapterCount = Array.isArray(book.chapters) && book.chapters.length > 0 ? book.chapters.length : 1
      const lastChapter = Math.max(0, chapterCount - 1)
      if (rawChapter > lastChapter || rawMaxChapter > lastChapter) {
        return res.status(400).json({ message: "El capítulo no existe" })
      }
      const bookId = String(numericBookId)
      const chapter = rawChapter
      const maxChapter = rawMaxChapter

      const completed = req.body?.completed === true && chapter === lastChapter
      await db.insert(readingProgress).values({ userId, bookId, chapter, maxChapter, completed }).onConflictDoUpdate({
        target: [readingProgress.userId, readingProgress.bookId],
        set: { chapter, maxChapter: sql`greatest(least(${readingProgress.maxChapter}, ${lastChapter}), ${maxChapter})`, completed: sql`${readingProgress.completed} OR ${completed}`, updatedAt: new Date() },
      })
      res.json({ ok: true })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // Biblioteca guardada en la nube ──────────────────────────
  // Restore bookmarks without implicitly delivering a new offline manuscript.
  app.get("/api/sync/library", async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id

      const rows = await db.select().from(savedBooks).where(eq(savedBooks.userId, userId))
      if (rows.length === 0) return res.json({ books: [] })

      const ids  = rows.map(r => r.bookId)
      const list = await db.select().from(books).where(inArray(books.id, ids))
      const entitled = await entitledBookIds(req, list)
      const readable = await readableEditions(req, list, entitled)
      const rights = await rightsForBooks(readable)
      res.json({ books: readable.map(book => {
        const { chapters, content, ...metadata } = withoutPremiumArt(book, entitled.has(book.id))
        return { ...metadata, chapterCount: Array.isArray(chapters) ? chapters.length : 0,
          hasOfflineContent: false, offlineAvailable: book.authorId === userId || rights.get(book.id)?.offline === true }
      }) })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // PUT: marcar un libro como guardado (idempotente)
  app.put("/api/sync/library/:bookId", rateLimit(60_000, 60), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const bookId = Number(req.params.bookId)
      if (isNaN(bookId)) return res.status(400).json({ message: "ID inválido" })

      const book = await storage.getBook(bookId)
      if (!book) return res.status(404).json({ message: "Libro no encontrado" })
      if (!(await readableEditions(req, [book])).length) return res.status(404).json({ message: "Libro no encontrado" })

      const [existing] = await db.select().from(savedBooks)
        .where(and(eq(savedBooks.userId, userId), eq(savedBooks.bookId, bookId)))
      if (!existing) {
        await db.insert(savedBooks).values({ userId, bookId })
      }
      res.json({ ok: true })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // DELETE: quitar un libro de guardados
  app.delete("/api/sync/library/:bookId", rateLimit(60_000, 60), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const bookId = Number(req.params.bookId)
      if (isNaN(bookId)) return res.status(400).json({ message: "ID inválido" })

      await db.delete(savedBooks)
        .where(and(eq(savedBooks.userId, userId), eq(savedBooks.bookId, bookId)))
      res.json({ ok: true })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // ════════════════════════════════════════════════════════
  // SISTEMA DE TOKENS — fase 1 (plomería, sin pagos todavía)
  // ════════════════════════════════════════════════════════

  // Alfabeto sin caracteres ambiguos (sin 0/O, 1/I/L) — legible en papel
  const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"
  function randomCode(len: number): string {
    const bytes = randomBytes(len)
    let out = ""
    for (let i = 0; i < len; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length]
    return out
  }
  const makeFolio = () => `TLQ-${randomCode(4)}-${randomCode(4)}`
  const makeKey   = () => `${randomCode(4)}-${randomCode(4)}`

  async function uniqueFolio(executor: any = db): Promise<string> {
    for (let i = 0; i < 8; i++) {
      const f = makeFolio()
      const [dup] = await executor.select().from(printCopies).where(eq(printCopies.folio, f))
      if (!dup) return f
    }
    throw new Error("No se pudo generar un folio único")
  }

  async function ensureUnlock(userId: number, bookId: number, source: string, executor: any = db) {
    await executor.insert(unlockedBooks).values({ userId, bookId, source }).onConflictDoNothing()
  }

  // Emite un token dentro del ejecutor/transacción recibido.
  async function issueTokenWith(executor: any, userId: number, bookId: number, kind: "support" | "sale", editionId?: number | null) {
    const copiesToMake = kind === "support" ? 3 : 1
    const [token] = await executor.insert(bookTokens)
      .values({ kind, bookId, ownerUserId: userId, editionId }).returning()
    const copies = []
    for (let i = 0; i < copiesToMake; i++) {
      const folio = await uniqueFolio(executor)
      const isOwnerCopy = kind === "support" && i === 0
      const plainClaimKey = makeKey()
      const protectedClaimKey = protectClaimKey(plainClaimKey)
      const [copy] = await executor.insert(printCopies).values({
        tokenId: token.id,
        folio,
        claimKey: protectedClaimKey.ciphertext,
        claimKeyHash: protectedClaimKey.digest,
        claimedByUserId: isOwnerCopy ? userId : null,
        claimedAt: isOwnerCopy ? new Date() : null,
        // Historic copies retain their existing benefits. New personal folios
        // are printing permissions; they do not mint extra digital licences.
        digitalClaimAllowed: !editionId || kind === "sale",
      }).returning()
      const { claimKeyHash: _claimKeyHash, ...safeCopy } = copy
      copies.push({ ...safeCopy, claimKey: plainClaimKey })
    }
    if (kind === "support") await ensureUnlock(userId, bookId, "support", executor)
    return { token, copies }
  }

  // Valida si un usuario puede adquirir un token de este libro
  async function validateAcquire(userId: number, bookId: number, kind: string, executor: any = db) {
    const [book] = await executor.select().from(books).where(eq(books.id, bookId)).for("update")
    if (!book || book.status !== "published" || book.rightsHold) return { error: "Libro no encontrado", code: 404, book: null }
    if (book.isClassic || !book.authorId) {
      return { error: "Los clásicos son de dominio público: no necesitan token", code: 400, book: null }
    }
    if (kind === "support" && book.authorId === userId) {
      return { error: "Esta obra es tuya: ya tienes acceso completo", code: 400, book: null }
    }
    if (kind === "support") {
      const mine = await executor.select().from(bookTokens)
        .where(and(eq(bookTokens.bookId, bookId), eq(bookTokens.ownerUserId, userId), eq(bookTokens.kind, "support"), sql`${bookTokens.licenseStatus} <> 'revoked'`))
      if (mine.length > 0) return { error: "Ya tienes el token de apoyo de esta obra", code: 409, book: null }
    }
    return { error: null, code: 200, book }
  }

  // ADQUIRIR un token → crea una ORDEN.
  //  · Sin Stripe configurado (beta): se confirma gratis al instante y emite.
  //  · Con Stripe: devuelve la URL de pago; el webhook emitirá al confirmarse.
  // Saldo de una moneda = SUMA del libro contable (fuente única de verdad)
  async function walletBalance(userId: number, currency: "tinta" | "papel"): Promise<number> {
    const [row] = await db.select({ bal: sql<number>`coalesce(sum(${walletLedger.delta}), 0)` })
      .from(walletLedger)
      .where(and(eq(walletLedger.userId, userId), eq(walletLedger.currency, currency)))
    return Number(row?.bal || 0)
  }

  // Asienta la ganancia del autor de una orden pagada (reparto según tipo de obra:
  // cuentos 50/50 · libros 90/10)
  async function settleEarnings(order: {
    id: number; bookId: number; amountCents: number; currency: string
    authorUserId?: number | null; authorShareBps?: number | null
    purchaseTerms?: Record<string, any> | null
  }, options: {
    shareOverride?: number
    grossCents?: number
    payoutEligible?: boolean
  } = {}, executor: any = db) {
    let authorUserId = order.authorUserId ?? null
    let share = order.authorShareBps ? order.authorShareBps / 10_000 : options.shareOverride
    // Compatibilidad exclusiva para órdenes anteriores a la instantánea.
    if (!authorUserId || share === undefined) {
      const legacyBook = await storage.getBook(order.bookId)
      if (!legacyBook?.authorId) return
      authorUserId = legacyBook.authorId
      share = options.shareOverride ?? (isStory(legacyBook) ? AUTHOR_SHARE_STORY : AUTHOR_SHARE_BOOK)
    }
    const grossCents = Math.max(0, Math.floor(options.grossCents ?? order.amountCents))
    const economic = order.purchaseTerms?.economics
    if (economic && (economic.cashBasisCents !== grossCents || economic.authorShareBps !== Math.round((share ?? 0) * 10_000))) throw new Error("La entrega no coincide con el cálculo económico aceptado")
    if (grossCents <= 0 && !economic) return
    const { authorCents, platformCents } = economic ?? splitEarnings(grossCents, share)
    if (![authorCents, platformCents].every(Number.isSafeInteger) || authorCents < 0 || platformCents < 0 || authorCents + platformCents !== grossCents) throw new Error("El reparto aceptado no conserva el efectivo")
    await executor.insert(authorEarnings).values({
      authorUserId, orderId: order.id, bookId: order.bookId,
      grossCents, authorCents, platformCents,
      currency: order.currency,
      payoutEligible: options.payoutEligible === true,
    }).onConflictDoNothing()
  }

  async function purchaseReply(tx: any, order: typeof tokenOrders.$inferSelect) {
    if (!order.tokenId) return { code: 409, body: { message: "La compra todavía no está confirmada", orderId: order.id } }
    const [token] = await tx.select().from(bookTokens).where(eq(bookTokens.id, order.tokenId))
    if (!token || token.licenseStatus !== "active") {
      return { code: 409, body: { message: "El permiso está suspendido o reembolsado", orderId: order.id } }
    }
    const rows = await tx.select().from(printCopies).where(eq(printCopies.tokenId, token.id)).orderBy(printCopies.id)
    const copies = rows.map(({ claimKey, claimKeyHash: _hash, claimedByUserId, ...copy }: any) => ({
      ...copy, claimKey: revealClaimKey(claimKey), digitalClaimed: claimedByUserId != null,
      claimedByOwner: claimedByUserId === order.userId,
    }))
    return { code: 201, body: {
      mode: order.provider === "beta" ? "free_beta" : order.provider === "tinta" ? "tinta" : "paid",
      ...(order.provider === "tinta" ? { spent: order.checkoutRequest?.spent } : {}),
      orderId: order.id, token, copies,
      purchaseTerms: order.purchaseTerms,
    } }
  }

  app.get("/api/tokens/quote", rateLimit(60_000, 120), async (req, res, next) => {
    if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
    const bookId = Number(req.query.bookId), kind = String(req.query.kind || ""), payWith = String(req.query.payWith || "")
    if (!Number.isSafeInteger(bookId) || bookId < 1 || !["support", "sale"].includes(kind) || !["money", "tinta"].includes(payWith)) return res.status(400).json({ message: "Solicitud inválida" })
    try {
      const userId = (req.user as any).id
      const result = await db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(${userId})`)
        const check = await validateAcquire(userId, bookId, kind, tx)
        if (check.error) return { code: check.code, body: { message: check.error } }
        return { code: 200, body: await quoteToken(tx, userId, check.book!, kind as "support" | "sale", payWith as "money" | "tinta") }
      })
      res.setHeader("Cache-Control", "private, no-store"); res.status(result.code).json(result.body)
    } catch (error) {
      if (error instanceof LegalRequirementError) { res.locals.publicErrorMessage = true; return res.status(error.status).json({ code: error.code, message: error.message }) }
      next(error)
    }
  })

  app.post("/api/tokens/acquire", rateLimit(60_000, 10), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const bookId = Number(req.body?.bookId)
      const kind = String(req.body?.kind || "")
      const payWith = String(req.body?.payWith || "money")
      const purchaseKey = String(req.get("Idempotency-Key") || "")
      if (!Number.isSafeInteger(bookId) || bookId <= 0 || !["support", "sale"].includes(kind)
        || !["money", "tinta"].includes(payWith) || !/^[A-Za-z0-9_-]{16,128}$/.test(purchaseKey)) {
        return res.status(400).json({ message: "Solicitud inválida: actualiza la página antes de comprar" })
      }
      const purchaseFingerprint = createHash("sha256").update(JSON.stringify({ bookId, kind, payWith })).digest("hex")
      const outcome = await db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(${userId})`)
        const [existing] = await tx.select().from(tokenOrders).where(and(
          eq(tokenOrders.userId, userId), eq(tokenOrders.purchaseKey, purchaseKey),
        ))
        if (existing) {
          if (existing.purchaseFingerprint !== purchaseFingerprint) {
            return { reply: { code: 409, body: { message: "La clave de compra ya se usó para otra solicitud" } } }
          }
          if (existing.tokenId) return { reply: await purchaseReply(tx, existing) }
          if (existing.provider !== "stripe" || existing.status !== "pending") {
            return { reply: { code: 409, body: { message: "Esta operación ya terminó; inicia una nueva compra" } } }
          }
          if (Number(existing.checkoutRequest?.expiresAt) <= Math.floor(Date.now() / 1000)) {
            return { reply: { code: 409, body: { message: "La sesión de pago venció; inicia una nueva compra" } } }
          }
          return { order: existing }
        }
        const check = await validateAcquire(userId, bookId, kind, tx)
        if (check.error) return { reply: { code: check.code, body: { message: check.error } } }
        const book = check.book!
        const permission = await bookAcceptance(book, tx)
        const failure = tokenRightsFailure(permission?.choices, kind as "support" | "sale")
        if (failure) return { reply: { code: 428, body: { code: "TOKEN_RIGHTS_REQUIRED", message: failure } } }
        if (!await commercialApproval(book.id, permission!.receipt.id, permission!.receipt.workHash, tx)) {
          return { reply: { code: 428, body: { code: "WORK_COMMERCIAL_REVIEW_REQUIRED", message: "Esta edición necesita registrar la revisión de sus permisos y su acuerdo comercial antes de vender tokens." } } }
        }
        const bundle = publicLegalBundle()
        const accepted = tokenAcceptanceSchema.safeParse(req.body?.acceptance)
        if (!accepted.success) return { reply: { code: 428, body: { code: "TOKEN_ACCEPTANCE_REQUIRED", message: "Lee y acepta las condiciones del token antes de comprar." } } }
        if (accepted.data.documentHash !== bundle.hash) return { reply: { code: 409, body: { code: "LEGAL_DOCUMENT_CHANGED", message: "Las condiciones cambiaron. Vuelve a leerlas antes de comprar." } } }
        const quoted = await quoteToken(tx, userId, book, kind as "support" | "sale", payWith as "money" | "tinta")
        if (!quoted.canPay) return { reply: { code: 402, body: { message: "tinta_insuficiente", needed: quoted.economics.units } } }
        if (accepted.data.quoteHash !== quoted.hash) return { reply: { code: accepted.data.quoteHash ? 409 : 428, body: { code: "ECONOMIC_QUOTE_CHANGED", message: "Revisa el desglose actualizado y vuelve a aceptar antes de pagar." } } }
        const edition = await freezeLicensedEdition(tx, book, permission!.receipt.id, permission!.choices)
        const price = priceFor(kind as "support" | "sale", book)
        const provider = payWith === "tinta" ? "tinta" : stripeEnabled() ? "stripe" : "beta"
        if (provider === "beta" && !betaPaymentsEnabled()) {
          return { reply: { code: 503, body: { message: "Los pagos no están configurados" } } }
        }
        if (provider === "stripe" && kind === "support") {
          const [pending] = await tx.select().from(tokenOrders).where(and(
            eq(tokenOrders.userId, userId), eq(tokenOrders.bookId, bookId), eq(tokenOrders.kind, "support"),
            eq(tokenOrders.provider, "stripe"), eq(tokenOrders.status, "pending"),
            sql`coalesce((${tokenOrders.checkoutRequest}->>'expiresAt')::bigint, extract(epoch from ${tokenOrders.createdAt})::bigint + 2700) > extract(epoch from now())`,
          ))
          if (pending) return { reply: { code: 409, body: { message: "Ya existe un pago pendiente para esta obra" } } }
        }
        const [order] = await tx.insert(tokenOrders).values({
          userId, bookId, kind, amountCents: provider === "beta" ? 0 : provider === "tinta" ? tintaOrderCents(price.cents, quoted.economics) : price.cents, currency: price.currency,
          status: "pending", provider, purchaseKey, purchaseFingerprint, ...economySnapshotForBook(book, quoted.economics.authorShareBps / 10_000),
          editionId: edition.id,
          purchaseTerms: { accepted: true, documentHash: bundle.hash, version: bundle.version,
            documents: bundle.documents, editionId: edition.id, workHash: edition.workHash,
            rewardPolicy: "tinta-patronage-only-v1", kind, price, acceptedAt: new Date().toISOString(), economics: quoted.economics, quoteHash: quoted.hash, commercialAgreement: quoted.agreement },
        }).returning()
        if (provider === "stripe") {
          const checkoutRequest = {
            orderId: order.id, bookTitle: book.title, kindLabel: kind === "support" ? "Apoyo al autor" : "Permiso de venta",
            cents: price.cents, currency: price.currency, origin: publicOriginForRequest(req), bookId,
            expiresAt: Math.floor(Date.now() / 1000) + 60 * 60,
          }
          const [pending] = await tx.update(tokenOrders).set({ checkoutRequest }).where(eq(tokenOrders.id, order.id)).returning()
          return { order: pending }
        }
        const debit = provider === "tinta" ? await debitTinta(tx, {
          userId, amount: price.tinta, reason: "spend_token", refType: "token_order", refId: order.id,
        }) : null
        if (provider === "tinta" && !debit) {
          await tx.update(tokenOrders).set({ status: "failed" }).where(eq(tokenOrders.id, order.id))
          return { reply: { code: 402, body: { message: "tinta_insuficiente", needed: price.tinta } } }
        }
        if (debit && (debit.cashBackingCents !== quoted.economics.cashBasisCents || JSON.stringify(debit.funding) !== JSON.stringify(quoted.economics.tintaFunding))) throw new Error("El respaldo cambió durante la compra")
        const issued = await issueTokenWith(tx, userId, bookId, kind as "support" | "sale", order.editionId)
        const [paid] = await tx.update(tokenOrders).set({
          status: "paid", paidAt: new Date(), tokenId: issued.token.id,
          cashBackingCents: debit?.cashBackingCents || 0, checkoutRequest: { spent: price.tinta },
        }).where(eq(tokenOrders.id, order.id)).returning()
        if (debit) await settleEarnings(paid, { grossCents: debit.cashBackingCents, payoutEligible: debit.cashBackingCents > 0 }, tx)
        return { reply: await purchaseReply(tx, paid) }
      })
      if (outcome.reply) return res.status(outcome.reply.code).json(outcome.reply.body)
      const order = outcome.order!
      if (order.checkoutUrl) return res.status(201).json({ mode: "checkout", url: order.checkoutUrl, orderId: order.id })
      // The body and provider idempotency key stay identical after a timeout.
      // A network error cannot tell us whether Stripe created the session.
      const session = await createCheckoutSession(order.checkoutRequest as Parameters<typeof createCheckoutSession>[0])
      await db.update(tokenOrders).set({ providerRef: session.id, checkoutUrl: session.url }).where(eq(tokenOrders.id, order.id))
      res.status(201).json({ mode: "checkout", url: session.url, orderId: order.id })
    } catch {
      res.status(503).json({ message: "No se pudo confirmar la compra. Reintenta: conservaremos la misma operación." })
    }
  })

  // WEBHOOK de Stripe: confirma la orden, emite el token y asienta la ganancia.
  app.post("/api/payments/webhook", async (req, res) => {
    try {
      const secret = process.env.STRIPE_WEBHOOK_SECRET || ""
      if (!secret) return res.status(501).json({ message: "Webhook no configurado" })

      const event = verifyStripeWebhook(
        (req as any).rawBody as Buffer,
        req.headers["stripe-signature"] as string | undefined,
        secret,
      )
      if (!event) return res.status(400).json({ message: "Firma inválida" })

      if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
        const session = event.data?.object || {}
        const paymentRef = typeof session.payment_intent === "string"
          && /^pi_[A-Za-z0-9]+$/.test(session.payment_intent)
          ? session.payment_intent
          : ""
        // Solo metadata explícita: el client_reference_id lo comparten
        // tokens y monedero, y cruzarlos emitiría tokens equivocados.
        const orderId = Number(session.metadata?.orderId)
        if (Number.isSafeInteger(orderId) && orderId > 0 && paymentRef) {
          const tokenOutcome = await db.transaction(async (tx) => {
            await lockPayment(tx, paymentRef)
            await tx.execute(sql`select pg_advisory_xact_lock(71001, ${orderId})`)
            const [order] = await tx.select().from(tokenOrders).where(eq(tokenOrders.id, orderId))
            const validPayment = order?.provider === "stripe"
              && order.providerRef === session.id
              && Boolean(paymentRef)
              && session.payment_status === "paid"
              && Number(session.amount_total) === order.amountCents
              && String(session.currency || "").toLowerCase() === order.currency.toLowerCase()
            if (!order || !validPayment) return { state: "ignored" as const }
            if (order.status === "needs_refund") return { state: "refund" as const, orderId: order.id }
            if (order.status !== "pending") return { state: "ignored" as const }
            await tx.execute(sql`select pg_advisory_xact_lock(${order.userId})`)
            if (order.kind === "support") {
              const [owned] = await tx.select().from(bookTokens).where(and(
                eq(bookTokens.bookId, order.bookId),
                eq(bookTokens.ownerUserId, order.userId),
                eq(bookTokens.kind, "support"), sql`${bookTokens.licenseStatus} <> 'revoked'`,
              ))
              if (owned) {
                console.error(`Paid duplicate support order requires refund: ${order.id}`)
                await tx.update(tokenOrders).set({ status: "needs_refund", paymentRef }).where(eq(tokenOrders.id, order.id))
                return { state: "refund" as const, orderId: order.id }
              }
            }
            // A moderation hold is different from a voluntary catalogue withdrawal.
            const [current] = await tx.select().from(books).where(eq(books.id, order.bookId))
            if (!current || current.status === "review" || current.rightsHold) {
              await tx.update(tokenOrders).set({ status: "needs_refund", paymentRef }).where(eq(tokenOrders.id, order.id))
              return { state: "refund" as const, orderId: order.id }
            }
            const result = await issueTokenWith(tx, order.userId, order.bookId, order.kind as "support" | "sale", order.editionId)
            await tx.update(tokenOrders)
              .set({
                status: "paid", paidAt: new Date(), tokenId: result.token.id,
                cashBackingCents: order.amountCents,
                paymentRef,
              })
              .where(and(eq(tokenOrders.id, orderId), eq(tokenOrders.status, "pending")))
            await settleEarnings(order, {
              grossCents: order.amountCents,
              payoutEligible: true,
            }, tx)
            await reconcilePayment(tx, paymentRef)
            return { state: "paid" as const }
          })
          if (tokenOutcome?.state === "refund") {
            const paymentIntent = typeof session.payment_intent === "string"
              ? session.payment_intent
              : String(session.payment_intent?.id || "")
            const refundRef = await refundStripePayment(paymentIntent, tokenOutcome.orderId)
            await db.update(tokenOrders).set({
              status: "refunded",
              refundRef,
              refundedAt: new Date(),
            }).where(and(
              eq(tokenOrders.id, tokenOutcome.orderId),
              eq(tokenOrders.status, "needs_refund"),
            ))
          }
        }
        // ── Compra de TINTA: acreditar el monedero ──
        const walletOrderId = Number(session.metadata?.walletOrderId)
        if (Number.isSafeInteger(walletOrderId) && walletOrderId > 0 && paymentRef) {
          await db.transaction(async (tx) => {
            await lockPayment(tx, paymentRef)
            await tx.execute(sql`select pg_advisory_xact_lock(71002, ${walletOrderId})`)
            const [wo] = await tx.select().from(walletOrders).where(eq(walletOrders.id, walletOrderId))
            const validPayment = wo?.provider === "stripe"
              && wo.providerRef === session.id
              && Boolean(paymentRef)
              && session.payment_status === "paid"
              && Number(session.amount_total) === wo.amountCents
              && String(session.currency || "").toLowerCase() === "mxn"
            if (!wo || wo.status !== "pending" || !validPayment) return
            await tx.execute(sql`select pg_advisory_xact_lock(${wo.userId})`)
            await tx.update(walletOrders)
              .set({ status: "paid", paidAt: new Date(), paymentRef })
              .where(and(eq(walletOrders.id, walletOrderId), eq(walletOrders.status, "pending")))
            await tx.insert(walletLedger).values({
              userId: wo.userId, currency: wo.currency, delta: wo.amount,
              reason: "purchase", refType: "wallet_order", refId: wo.id,
              cashBackingCents: wo.amountCents,
              funding: wo.fundingPolicy === PAID_TINTA_POLICY ? paidFunding(wo.amount, wo.amountCents) : null,
            })
            await reconcilePayment(tx, paymentRef)
          })
        }
      } else {
        await recordPaymentIncident(event)
      }
      res.json({ received: true })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // Config pública de pagos. Con ?bookId= devuelve el precio EXACTO de esa
  // obra (cuento 5 🪙 · libro 10 🪙) en centavos y en Tinta.
  app.get("/api/payments/config", async (req, res) => {
    try {
      const bookId = Number(req.query.bookId)
      if (!isNaN(bookId) && bookId > 0) {
        const book = await storage.getBook(bookId)
        if (book) {
          const permission = await bookAcceptance(book)
          const reviewed = permission && await commercialApproval(book.id, permission.receipt.id, permission.receipt.workHash, db)
          const bundle = publicLegalBundle()
          const unavailable = book.status !== "published" || book.rightsHold || book.isClassic || !book.authorId
            ? "Esta obra no admite nuevas compras." : !bundle.commercialReady
              ? "Las compras están pendientes de habilitación comercial."
              : !reviewed ? "Falta completar la revisión de permisos y el acuerdo comercial de esta edición." : null
          return res.json({
            enabled: stripeEnabled(), beta: betaPaymentsEnabled(),
            offers: { support: unavailable || tokenRightsFailure(permission?.choices, "support"), sale: unavailable || tokenRightsFailure(permission?.choices, "sale") },
            requiresSupport: false,
            tintaDisplayScale: 20,
            tintaCents: TINTA_CENTS,
            prices: {
              support: priceFor("support", book),
              sale:    priceFor("sale", book),
            },
          })
        }
      }
      res.json({ enabled: stripeEnabled(), beta: betaPaymentsEnabled(), tintaCents: TINTA_CENTS, tintaDisplayScale: 20, prices: PRICES })
    } catch {
      res.json({ enabled: stripeEnabled(), beta: betaPaymentsEnabled(), tintaCents: TINTA_CENTS, tintaDisplayScale: 20, prices: PRICES })
    }
  })

  // ════════════════════════════════════════════════════════
  // MONEDERO — Tinta (apoyo) y Papel (medición de IA)
  // ════════════════════════════════════════════════════════

  // Saldos del usuario
  app.get("/api/wallet", async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const [tinta, papel] = await Promise.all([
        walletBalance(userId, "tinta"),
        walletBalance(userId, "papel"),
      ])
      res.json({ tinta, papel, tintaDisplayScale: 20 })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // Exportación real de datos propios. Incluye las obras del usuario, pero no
  // el contenido de terceros ni secretos de proveedores de pago/reclamo.
  app.get("/api/account/export", rateLimit(60_000, 3), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      res.setHeader("Cache-Control", "no-store")
      const [
        accountRows, stateRows, progressRows, savedRows, commentRows,
        workRows, authoredCardRows, collectedCardRows, ownedFrameRows,
        tokenRows, copyRows, ledgerRows, usageRows,
      ] = await Promise.all([
        db.select({
          id: users.id, email: users.email, name: users.name, avatar: users.avatar,
          banner: users.banner, bio: users.bio, frame: users.frame,
          socialLinks: users.socialLinks, createdAt: users.createdAt, updatedAt: users.updatedAt,
        }).from(users).where(eq(users.id, userId)),
        db.select().from(userState).where(eq(userState.userId, userId)),
        db.select().from(readingProgress).where(eq(readingProgress.userId, userId)),
        db.select().from(savedBooks).where(eq(savedBooks.userId, userId)),
        db.select().from(comments).where(eq(comments.userId, userId)),
        db.select().from(books).where(eq(books.authorId, userId)),
        db.select().from(bookCards).where(eq(bookCards.authorId, userId)),
        db.select().from(userCards).where(eq(userCards.userId, userId)),
        db.select().from(userFrames).where(eq(userFrames.userId, userId)),
        db.select({ id: bookTokens.id, kind: bookTokens.kind, bookId: bookTokens.bookId, createdAt: bookTokens.createdAt })
          .from(bookTokens).where(eq(bookTokens.ownerUserId, userId)),
        db.select({
          id: printCopies.id, tokenId: printCopies.tokenId, folio: printCopies.folio,
          digitalClaimed: sql<boolean>`${printCopies.claimedByUserId} IS NOT NULL`,
          claimedAt: printCopies.claimedAt,
        }).from(printCopies)
          .innerJoin(bookTokens, eq(printCopies.tokenId, bookTokens.id))
          .where(eq(bookTokens.ownerUserId, userId)),
        db.select().from(walletLedger).where(eq(walletLedger.userId, userId)).orderBy(desc(walletLedger.createdAt)),
        db.select().from(paperUsageEvents).where(eq(paperUsageEvents.userId, userId)).orderBy(desc(paperUsageEvents.createdAt)),
      ])
      const ownBookIds = workRows.map(work => work.id)
      const byOwnBook = async (table: any) => ownBookIds.length ? db.select().from(table).where(inArray(table.bookId, ownBookIds)) : []
      const [drafts, revisions, narrative, experience, speech, speechReady, direction, runs, jobs, requests, uploads, voices] = await Promise.all([
        db.select().from(bookDrafts).where(eq(bookDrafts.authorId, userId)),
        byOwnBook(bookRevisions), byOwnBook(narrativeProjects), byOwnBook(experienceProfiles),
        byOwnBook(speechProjects), byOwnBook(speechProfiles), byOwnBook(advancedDirectionProjects),
        db.select().from(directionAgentRuns).where(eq(directionAgentRuns.userId, userId)),
        db.select().from(audiobookJobs).where(eq(audiobookJobs.userId, userId)),
        db.select().from(aiRequests).where(eq(aiRequests.userId, userId)),
        db.select().from(visualUploads).where(eq(visualUploads.userId, userId)),
        db.select({ id: voiceProfiles.id, label: voiceProfiles.label, description: voiceProfiles.description,
          language: voiceProfiles.language, role: voiceProfiles.role, license: voiceProfiles.license,
          sourceUrl: voiceProfiles.sourceUrl, status: voiceProfiles.status, createdAt: voiceProfiles.createdAt,
        }).from(voiceProfiles).where(eq(voiceProfiles.createdBy, userId)),
      ])
      const publicationReceipts = await db.select().from(legalAcceptances)
        .where(eq(legalAcceptances.userId, userId)).orderBy(desc(legalAcceptances.id))
      res.json({
        schema: "tloque-account-export@2", exportedAt: new Date().toISOString(),
        account: accountRows[0] || null,
        reading: { state: stateRows[0] || null, progress: progressRows, savedBooks: savedRows },
        activity: { comments: commentRows },
        authorship: { works: workRows, cards: authoredCardRows, drafts, revisions, narrative, experience, speech, speechReady, direction, uploads, voices },
        generation: { runs, jobs: jobs.map(({ claimToken: _token, ...job }) => job), requests },
        retention: { deletion: ACCOUNT_DELETION_NOTICE },
        legal: { publicationReceipts },
        collection: { cards: collectedCardRows, frames: ownedFrameRows },
        print: { tokens: tokenRows, copies: copyRows },
        economy: { ledger: ledgerRows, paperUsage: usageRows },
      })
    } catch {
      res.status(500).json({ message: "No se pudo preparar la exportación" })
    }
  })

  // Eliminación verificable: retira obras del catálogo y seudonimiza la cuenta.
  // Los asientos económicos, créditos editoriales y ediciones adquiridas se
  // conservan. La interfaz distingue esta retención del borrado del perfil.
  app.delete("/api/account", rateLimit(60 * 60_000, 3), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      if (req.body?.confirmation !== "ELIMINAR") {
        return res.status(400).json({ message: "Escribe ELIMINAR para confirmar" })
      }
      const userId = (req.user as any).id as number
      const tombstone = randomBytes(12).toString("hex")
      await db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(84673, ${userId})`)
        const authored = await tx.select().from(books).where(eq(books.authorId, userId))
        for (const book of authored) {
          const [updated] = await tx.update(books).set({
            status: "draft",
            revision: sql`${books.revision} + 1`,
            updatedAt: new Date(),
          }).where(eq(books.id, book.id)).returning()
          await tx.insert(bookRevisions).values({
            bookId: updated.id,
            revision: updated.revision,
            snapshot: updated as unknown as Record<string, unknown>,
            changeType: "unpublish",
            createdBy: userId,
          })
        }
        await tx.delete(bookDrafts).where(eq(bookDrafts.authorId, userId))
        await tx.delete(savedBooks).where(eq(savedBooks.userId, userId))
        await tx.delete(readingProgress).where(eq(readingProgress.userId, userId))
        await tx.delete(userState).where(eq(userState.userId, userId))
        await tx.delete(notifications).where(eq(notifications.userId, userId))
        await tx.update(comments).set({ userName: "Cuenta eliminada", userAvatar: "" }).where(eq(comments.userId, userId))
        await tx.update(users).set({
          googleId: `deleted:${userId}:${tombstone}`,
          email: `deleted-${userId}-${tombstone}@tloque.invalid`,
          name: "Cuenta eliminada",
          avatar: "",
          banner: "",
          bio: "",
          frame: "",
          socialLinks: {},
          customAvatar: false,
          subscriptionPlan: "reader",
          subscriptionStatus: "inactive",
          subscriptionExpiresAt: null,
          deletedAt: new Date(),
          updatedAt: new Date(),
        }).where(eq(users.id, userId))
      })
      // Revocar también otras sesiones del mismo usuario cuando la tabla ya
      // fue creada por connect-pg-simple.
      await db.execute(sql`delete from user_sessions where sess->'passport'->>'user' = ${String(userId)}`)
        .catch(() => undefined)
      req.logout(() => {
        req.session.destroy(() => {
          res.clearCookie("tloque.sid")
          res.status(204).send()
        })
      })
    } catch {
      res.status(500).json({ message: "No se pudo eliminar la cuenta" })
    }
  })

  // Paquetes de Tinta disponibles
  app.get("/api/wallet/packs", (_req, res) => {
    res.json({ enabled: stripeEnabled(), beta: betaPaymentsEnabled(), currencyDefinition: TINTA_CURRENCY, commerceVersion: COMMERCE_VERSION, tintaCents: TINTA_CENTS, tintaDisplayScale: 20, packs: TINTA_PACKS })
  })

  // Catálogo único de Papel. Es informativo hasta conectar suscripciones,
  // Oráculo y ElevenLabs; no acredita ni descuenta unidades por sí mismo.
  app.get("/api/paper/catalog", (_req, res) => {
    res.json({ beta: true, plans: PAPER_PLANS, rates: PAPER_RATES })
  })

  const walletOrderStatus = (order: typeof walletOrders.$inferSelect) => ({
    id: order.id, status: order.status === "pending" && Number(order.checkoutRequest?.expiresAt) <= Math.floor(Date.now() / 1000) ? "expired" : order.status,
    units: order.amount, packId: order.checkoutRequest?.walletTerms?.packId,
    commerceVersion: order.checkoutRequest?.walletTerms?.version,
    purchaseKey: order.purchaseKey,
  })
  app.get("/api/wallet/orders/lookup", async (req, res) => {
    if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
    res.setHeader("Cache-Control", "private, no-store")
    const key = String(req.get("Idempotency-Key") || "")
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(key)) return res.status(400).json({ message: "Operación inválida" })
    const [order] = await db.select().from(walletOrders).where(and(eq(walletOrders.userId, (req.user as any).id), eq(walletOrders.purchaseKey, key)))
    return order ? res.json(walletOrderStatus(order)) : res.status(404).json({ message: "Operación no encontrada" })
  })
  app.get("/api/wallet/orders/:id", async (req, res) => {
    if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
    res.setHeader("Cache-Control", "private, no-store")
    const id = Number(req.params.id)
    if (!Number.isSafeInteger(id) || id < 1) return res.status(400).json({ message: "Operación inválida" })
    const [order] = await db.select().from(walletOrders).where(and(eq(walletOrders.userId, (req.user as any).id), eq(walletOrders.id, id)))
    return order ? res.json(walletOrderStatus(order)) : res.status(404).json({ message: "Operación no encontrada" })
  })

  // Comprar un paquete (beta: se acredita gratis · Stripe: checkout)
  app.post("/api/wallet/buy", rateLimit(60_000, 6), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const packId = String(req.body?.packId || "")
      const purchaseKey = String(req.get("Idempotency-Key") || "")
      if (!/^[A-Za-z0-9_-]{16,128}$/.test(purchaseKey)) {
        return res.status(400).json({ message: "Actualiza la página antes de comprar" })
      }
      const purchaseFingerprint = createHash("sha256").update(JSON.stringify({ packId })).digest("hex")
      const outcome = await db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(${userId})`)
        const [existing] = await tx.select().from(walletOrders).where(and(
          eq(walletOrders.userId, userId), eq(walletOrders.purchaseKey, purchaseKey),
        ))
        if (existing) {
          if (existing.purchaseFingerprint !== purchaseFingerprint) {
            return { reply: { code: 409, body: { message: "La clave de compra ya se usó para otra solicitud" } } }
          }
          if (existing.status === "paid") return { reply: { code: 201, body: {
            mode: existing.provider === "beta" ? "free_beta" : "paid", credited: 0, replayed: true, orderId: existing.id,
          } } }
          if (existing.status !== "pending" || Number(existing.checkoutRequest?.expiresAt) <= Math.floor(Date.now() / 1000)) {
            return { reply: { code: 409, body: { message: "Esta operación terminó o venció; inicia una nueva compra" } } }
          }
          return { order: existing }
        }
        const pack = TINTA_PACKS.find(p => p.id === packId)
        if (!pack) return { reply: { code: 400, body: { message: "Paquete inválido" } } }
        const accepted = req.body?.acceptance
        const bundle = publicLegalBundle()
        if (accepted?.accepted !== true || accepted.documentHash !== bundle.hash || accepted.commerceVersion !== COMMERCE_VERSION
          || accepted.packCents !== pack.cents || accepted.packUnits !== pack.tinta) {
          return { reply: { code: 409, body: { message: "Revisa el precio y las condiciones actualizadas del paquete antes de pagar." } } }
        }
        const walletTerms = { version: COMMERCE_VERSION, documentHash: bundle.hash, documents: bundle.documents,
          acceptedAt: new Date().toISOString(), packId: pack.id, units: pack.tinta, displayScale: 20, priceCents: pack.cents,
          fundingPolicy: PAID_TINTA_POLICY }
        const paid = stripeEnabled()
        if (!paid && !betaPaymentsEnabled()) return { reply: { code: 503, body: { message: "Los pagos no están configurados" } } }
        const [order] = await tx.insert(walletOrders).values({
          userId, currency: "tinta", amount: pack.tinta, amountCents: paid ? pack.cents : 0,
          fundingPolicy: paid ? PAID_TINTA_POLICY : null, checkoutRequest: { walletTerms },
          provider: paid ? "stripe" : "beta", status: paid ? "pending" : "paid", paidAt: paid ? null : new Date(),
          purchaseKey, purchaseFingerprint,
        }).returning()
        if (!paid) {
          await tx.insert(walletLedger).values({
            userId, currency: "tinta", delta: pack.tinta, reason: "purchase", refType: "wallet_order", refId: order.id,
          })
          return { reply: { code: 201, body: { mode: "free_beta", credited: pack.tinta, orderId: order.id } } }
        }
        const checkoutRequest = {
          walletTerms, orderId: order.id, bookTitle: `${displayTinta(pack.tinta)} Tintas`, kindLabel: "Paquete de Tinta",
          cents: pack.cents, currency: "mxn", origin: publicOriginForRequest(req), bookId: 0,
          metaKey: "walletOrderId", successPath: `/?tinta=${order.id}`, cancelPath: "/",
          expiresAt: Math.floor(Date.now() / 1000) + 60 * 60,
        }
        const [pending] = await tx.update(walletOrders).set({ checkoutRequest }).where(eq(walletOrders.id, order.id)).returning()
        return { order: pending }
      })
      if (outcome.reply) return res.status(outcome.reply.code).json(outcome.reply.body)
      const order = outcome.order!
      if (order.checkoutUrl) return res.status(201).json({ mode: "checkout", url: order.checkoutUrl, orderId: order.id })
      const session = await createCheckoutSession(order.checkoutRequest as Parameters<typeof createCheckoutSession>[0])
      await db.update(walletOrders).set({ providerRef: session.id, checkoutUrl: session.url }).where(eq(walletOrders.id, order.id))
      res.status(201).json({ mode: "checkout", url: session.url, orderId: order.id })
    } catch {
      res.status(503).json({ message: "No se pudo confirmar la recarga. Reintenta: conservaremos la misma operación." })
    }
  })

  // Movimientos recientes (transparencia del monedero)
  app.get("/api/wallet/history", async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const rows = await db.select().from(walletLedger)
        .where(eq(walletLedger.userId, userId))
        .orderBy(desc(walletLedger.createdAt))
        .limit(20)
      res.json({ entries: rows, tintaDisplayScale: 20 })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // Ganancias acumuladas del autor (para su perfil)
  app.get("/api/earnings/mine", async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const rows = await db.select().from(authorEarnings)
        .where(eq(authorEarnings.authorUserId, userId))
      // Compatibilidad con clientes antiguos: jamás presentar como efectivo
      // retirable una ganancia sin respaldo conciliado.
      const accrued = rows.filter(r => r.status === "accrued" && r.payoutEligible)
      const totalCents = accrued.reduce((s, r) => s + r.authorCents, 0)
      res.json({
        currency:   rows[0]?.currency || "mxn",
        totalCents,
        count:      accrued.length,
      })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // ESTADÍSTICAS PRIVADAS del autor: apoyos y retención de TODAS sus obras.
  // Solo el propio autor las ve (nunca visibles para otros).
  app.get("/api/author/stats", async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id

      // Obras del autor
      const allBooks = await db.select().from(books).where(eq(books.authorId, userId))
      const bookIds = allBooks.map(b => b.id)
      if (bookIds.length === 0) {
        return res.json({ totalHearts: 0, totalSupports: 0, totalReaders: 0, perBook: [] })
      }

      // Apoyos por obra
      const allSupports = await db.select().from(unlockedBooks)
        .where(and(inArray(unlockedBooks.bookId, bookIds), eq(unlockedBooks.source, "support")))
      // Lecturas por obra (readingProgress guarda bookId como texto)
      const allProgress = await db.select().from(readingProgress)
        .where(inArray(readingProgress.bookId, bookIds.map(String)))

      let totalHearts = 0, totalSupports = 0, totalReaders = 0
      const perBook = allBooks.map(b => {
        const sup = allSupports.filter(s => s.bookId === b.id).length
        const prog = allProgress.filter(p => p.bookId === String(b.id))
        const readers = prog.length
        const finishers = prog.filter(p => p.completed).length
        const hearts = finishers * 4 + sup * 3 + Math.max(0, readers - finishers)
        totalHearts += hearts; totalSupports += sup; totalReaders += readers
        return { bookId: b.id, title: b.title, hearts, supports: sup, readers, finishers }
      }).sort((a, b) => b.hearts - a.hearts)

      res.json({ totalHearts, totalSupports, totalReaders, perBook })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // EJEMPLARES COMERCIALES del usuario. Un permiso de venta pertenece a
  // quien lo adquirió, no necesariamente al autor de la obra. Nunca se revela
  // la identidad de quien reclamó la copia digital ni la clave impresa.
  app.get("/api/author/editions", async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id as number
      const tokens = await db.select().from(bookTokens).where(and(
        eq(bookTokens.ownerUserId, userId), eq(bookTokens.kind, "sale"),
      ))
      const tokenIds = tokens.map(token => token.id)
      const bookIds = [...new Set(tokens.map(token => token.bookId))]
      const [copyRows, bookRows] = await Promise.all([
        tokenIds.length ? db.select().from(printCopies).where(inArray(printCopies.tokenId, tokenIds)) : [],
        bookIds.length ? db.select({
          id: books.id, title: books.title, author: books.author, coverUrl: books.coverUrl,
        }).from(books).where(inArray(books.id, bookIds)) : [],
      ])
      const bookById = new Map(bookRows.map(book => [book.id, book]))
      const tokenById = new Map(tokens.map(token => [token.id, token]))
      const editions = copyRows.map(copy => {
        const token = tokenById.get(copy.tokenId)!
        const { claimKey: _claimKey, claimKeyHash: _claimKeyHash, claimedByUserId, ...safeCopy } = copy
        return {
          ...safeCopy,
          book: bookById.get(token.bookId) || null,
          licenseStatus: token.licenseStatus,
          digitalClaimed: claimedByUserId != null,
        }
      }).sort((a, b) => b.id - a.id)
      res.setHeader("Cache-Control", "no-store")
      res.json({
        editions,
        summary: {
          total: editions.length,
          available: editions.filter(copy => copy.saleStatus === "available" && copy.licenseStatus === "active").length,
          sold: editions.filter(copy => copy.saleStatus === "sold").length,
          returned: editions.filter(copy => copy.saleStatus === "returned").length,
          digitalClaimed: editions.filter(copy => copy.digitalClaimed).length,
        },
      })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "No se pudieron cargar los ejemplares" })
    }
  })

  const commercialCopyUpdate = z.object({
    status: z.enum(["available", "sold", "returned"]),
    priceCents: z.number().int().min(0).max(100_000_000).nullable().optional(),
    channel: z.string().trim().max(80).optional().default(""),
    note: z.string().trim().max(300).optional().default(""),
  })

  app.patch("/api/author/editions/:copyId", rateLimit(60_000, 30), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const copyId = Number(req.params.copyId)
      if (!Number.isInteger(copyId) || copyId <= 0) return res.status(400).json({ message: "Ejemplar inválido" })
      const input = commercialCopyUpdate.parse(req.body)
      const userId = (req.user as any).id as number
      const [copy] = await db.select().from(printCopies).where(eq(printCopies.id, copyId))
      if (!copy) return res.status(404).json({ message: "Ejemplar no encontrado" })
      const [token] = await db.select().from(bookTokens).where(eq(bookTokens.id, copy.tokenId))
      if (!token || token.kind !== "sale") return res.status(404).json({ message: "Permiso comercial no encontrado" })
      if (token.ownerUserId !== userId && !hasCapability(req.user, "manageFinance")) {
        return res.status(403).json({ message: "No puedes administrar este ejemplar" })
      }
      const now = new Date()
      const [updated] = await db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(${token.ownerUserId})`)
        const [freshToken] = await tx.select().from(bookTokens).where(eq(bookTokens.id, token.id))
        if (freshToken.licenseStatus !== "active" && input.status !== "returned") return []
        const [row] = await tx.update(printCopies).set({
          saleStatus: input.status,
          soldAt: input.status === "sold" ? (copy.soldAt || now) : input.status === "available" ? null : copy.soldAt,
          salePriceCents: input.status === "sold" ? (input.priceCents ?? copy.salePriceCents) : copy.salePriceCents,
          saleChannel: input.channel,
          saleNote: input.note,
          updatedAt: now,
        }).where(eq(printCopies.id, copyId)).returning()
        await tx.insert(printCopyEvents).values({
          copyId, actorUserId: userId,
          eventType: input.status === "sold" ? "marked_sold" : input.status === "returned" ? "marked_returned" : "marked_available",
          metadata: { priceCents: input.priceCents ?? null, channel: input.channel, note: input.note },
        })
        return [row]
      })
      if (!updated) return res.status(409).json({ message: "El permiso de este ejemplar está suspendido o reembolsado" })
      const { claimKey: _claimKey, claimKeyHash: _claimKeyHash, claimedByUserId, ...safeCopy } = updated
      res.json({ ...safeCopy, digitalClaimed: claimedByUserId != null })
    } catch (err: any) {
      if (err instanceof z.ZodError) return res.status(400).json({ message: err.issues[0]?.message || "Datos inválidos" })
      res.status(500).json({ message: err.message || "No se pudo actualizar el ejemplar" })
    }
  })

  // Buzón transaccional: solo lectura/estado. La mensajería directa permanece
  // cerrada hasta contar con bloqueo, silencio, reportes y moderación.
  app.get("/api/notifications", async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id as number
      const rows = await db.select().from(notifications)
        .where(eq(notifications.userId, userId))
        .orderBy(desc(notifications.createdAt)).limit(50)
      res.setHeader("Cache-Control", "no-store")
      res.json({ notifications: rows, unread: rows.filter(row => !row.readAt).length })
    } catch {
      res.status(500).json({ message: "No se pudo cargar el buzón" })
    }
  })

  app.patch("/api/notifications/:id/read", rateLimit(60_000, 60), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const id = Number(req.params.id)
      const userId = (req.user as any).id as number
      if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ message: "Notificación inválida" })
      const [updated] = await db.update(notifications).set({ readAt: new Date() }).where(and(
        eq(notifications.id, id), eq(notifications.userId, userId),
      )).returning({ id: notifications.id })
      if (!updated) return res.status(404).json({ message: "Notificación no encontrada" })
      res.json({ ok: true })
    } catch {
      res.status(500).json({ message: "No se pudo actualizar el buzón" })
    }
  })

  app.post("/api/notifications/read-all", rateLimit(60_000, 12), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id as number
      await db.update(notifications).set({ readAt: new Date() }).where(and(
        eq(notifications.userId, userId), sql`${notifications.readAt} IS NULL`,
      ))
      res.json({ ok: true })
    } catch {
      res.status(500).json({ message: "No se pudo actualizar el buzón" })
    }
  })

  // MIS tokens (con sus ejemplares) para un libro
  app.get("/api/tokens/mine", async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const bookId = Number(req.query.bookId)
      if (isNaN(bookId)) return res.status(400).json({ message: "Falta bookId" })

      const tokens = await db.select().from(bookTokens)
        .where(and(eq(bookTokens.bookId, bookId), eq(bookTokens.ownerUserId, userId)))
      const tokenIds = tokens.map(token => token.id)
      const copies = tokenIds.length
        ? await db.select().from(printCopies).where(inArray(printCopies.tokenId, tokenIds))
        : []
      const copiesByToken = new Map<number, typeof copies>()
      for (const copy of copies) {
        const group = copiesByToken.get(copy.tokenId) || []
        group.push(copy); copiesByToken.set(copy.tokenId, group)
      }
      const out = tokens.map(token => ({
        ...token,
        copies: (copiesByToken.get(token.id) || []).map(copy => printCopySummary(copy, userId, token.licenseStatus === "active")),
      }))
      res.json({ tokens: out })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // Obtain only the selected copy's secret at the moment printing is requested.
  // Retries preserve its folio and key; no new copy, purchase or debit is issued.
  app.post("/api/print-copies/:copyId/prepare", rateLimit(60_000, 20), async (req, res) => {
    if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
    const userId = (req.user as any).id as number
    try {
      const result = await db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(${userId})`)
        const prepared = await preparePrintCopy(userId, Number(req.params.copyId), {
          copy: async id => (await tx.select().from(printCopies).where(eq(printCopies.id, id)))[0],
          token: async id => (await tx.select().from(bookTokens).where(eq(bookTokens.id, id)))[0],
          protect: async (copy, key) => {
            await tx.update(printCopies).set({ claimKey: key.ciphertext, claimKeyHash: key.digest })
              .where(and(eq(printCopies.id, copy.id), eq(printCopies.claimKey, copy.claimKey)))
          },
        })
        const [copy] = await tx.select().from(printCopies).where(eq(printCopies.folio, prepared.copy.folio))
        const [token] = await tx.select().from(bookTokens).where(eq(bookTokens.id, copy.tokenId))
        const [current] = await tx.select().from(books).where(eq(books.id, token.bookId))
        if (!current || current.status === "review" || current.rightsHold) throw new PrintPreparationError(409, "Esta obra está en revisión y no admite nuevas impresiones.")
        const edition = await tokenEdition(token, tx)
        if (!edition) throw new PrintPreparationError(409, "No se encuentra la edición autorizada.")
        const [grant] = token.editionId ? await tx.select().from(licensedEditions).where(eq(licensedEditions.id, token.editionId)) : []
        return { ...prepared, book: edition, copy: { ...prepared.copy, digitalClaimAllowed: copy.digitalClaimAllowed, licenseKind: token.kind, personalGiftsAllowed: grant?.rights?.personalGifts === true } }
      })
      res.setHeader("Cache-Control", "no-store")
      res.json(result)
    } catch (error) {
      if (error instanceof PrintPreparationError) return res.status(error.status).json({ message: error.message })
      res.status(500).json({ message: "No se pudo preparar el permiso de impresión" })
    }
  })

  // INFO pública de un ejemplar (lo que ve quien escanea el QR)
  app.get("/api/claim/:folio", async (req, res) => {
    try {
      const folio = String(req.params.folio || "").toUpperCase().slice(0, 20)
      const [copy] = await db.select().from(printCopies).where(eq(printCopies.folio, folio))
      if (!copy) return res.status(404).json({ message: "Folio no encontrado" })

      const [token] = await db.select().from(bookTokens).where(eq(bookTokens.id, copy.tokenId))
      const current = token ? await storage.getBook(token.bookId) : null
      const book = token ? await tokenEdition(token, db) : null
      if (!book) return res.status(404).json({ message: "Libro no encontrado" })

      const me = req.isAuthenticated() ? (req.user as any).id : null
      const retainedClaim = copy.claimedByUserId != null && copy.claimedByUserId !== token!.ownerUserId
      const status = current?.status === "review" || current?.rightsHold || token!.licenseStatus !== "active" && !retainedClaim ? "unavailable"
        : !copy.digitalClaimAllowed ? "personal" : !copy.claimedByUserId ? "free" : copy.claimedByUserId === me ? "yours" : "taken"
      res.setHeader("Cache-Control", "no-store")

      res.json({
        folio,
        status,                               // free | yours | taken
        kind:   token!.kind,
        digitalClaimAllowed: copy.digitalClaimAllowed,
        bookId: book.id,
        title:  book.title,
        author: book.author,
        coverUrl: book.coverUrl || "",
      })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // RECLAMAR un ejemplar con su clave (folio + clave = reclamo único)
  app.post("/api/claim/:folio", rateLimit(60_000, 10), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión para reclamar" })
      const userId = (req.user as any).id
      const folio  = String(req.params.folio || "").toUpperCase().slice(0, 20)
      const key    = String(req.body?.key || "").toUpperCase().replace(/\s/g, "").slice(0, 20)

      const result = await db.transaction(async (tx) => {
        const [copy] = await tx.select().from(printCopies).where(eq(printCopies.folio, folio))
        if (!copy) return { state: "missing" as const }
        const [candidate] = await tx.select().from(bookTokens).where(eq(bookTokens.id, copy.tokenId))
        if (!candidate) return { state: "token" as const }
        await tx.execute(sql`select pg_advisory_xact_lock(${candidate.ownerUserId})`)
        await tx.execute(sql`select pg_advisory_xact_lock(74001, ${copy.id})`)
        const [fresh] = await tx.select().from(printCopies).where(eq(printCopies.id, copy.id))
        if (!fresh) return { state: "missing" as const }
        if (!fresh.digitalClaimAllowed) return { state: "personal" as const }
        const [current] = await tx.select().from(books).where(eq(books.id, candidate.bookId))
        if (!current || current.status === "review" || current.rightsHold) return { state: "license" as const }
        if (fresh.claimedByUserId && fresh.claimedByUserId !== userId) {
          return { state: "taken" as const }
        }
        if (!verifyClaimKey(key, fresh.claimKey, fresh.claimKeyHash)) {
          return { state: "key" as const }
        }
        if (!isProtectedClaimKey(fresh.claimKey) || !fresh.claimKeyHash) {
          const protectedClaimKey = protectClaimKey(revealClaimKey(fresh.claimKey))
          await tx.update(printCopies).set({
            claimKey: protectedClaimKey.ciphertext,
            claimKeyHash: protectedClaimKey.digest,
          }).where(eq(printCopies.id, fresh.id))
        }
        const [token] = await tx.select().from(bookTokens).where(eq(bookTokens.id, fresh.tokenId))
        if (!token) return { state: "token" as const }
        const retainedClaim = fresh.claimedByUserId === userId && userId !== token.ownerUserId
        if (token.licenseStatus !== "active" && !retainedClaim) return { state: "license" as const }
        if (!fresh.claimedByUserId) {
          const [claimed] = await tx.update(printCopies)
            .set({ claimedByUserId: userId, claimedAt: new Date() })
            .where(and(eq(printCopies.id, fresh.id), sql`${printCopies.claimedByUserId} IS NULL`))
            .returning({ id: printCopies.id })
          if (!claimed) return { state: "taken" as const }
          if (token.ownerUserId !== userId) {
            const [claimedBook] = await tx.select({ title: books.title }).from(books).where(eq(books.id, token.bookId))
            await tx.insert(notifications).values({
              userId: token.ownerUserId,
              kind: "copy_claimed",
              title: claimedBook?.title || "Tloque",
              body: fresh.folio,
              destination: "/editions",
              dedupeKey: `copy-claimed:${fresh.id}`,
            }).onConflictDoNothing()
          }
        }
        await ensureUnlock(userId, token.bookId, "claim", tx)
        return { state: "ok" as const, bookId: token.bookId }
      })

      if (result.state === "missing") return res.status(404).json({ message: "Folio no encontrado" })
      if (result.state === "taken") return res.status(409).json({ message: "taken" })
      if (result.state === "personal") return res.status(409).json({ message: "Este folio permite una impresión personal; no incluye otro canje digital." })
      if (result.state === "key") return res.status(403).json({ message: "Clave incorrecta" })
      if (result.state === "license") return res.status(409).json({ message: "Este ejemplar no admite nuevas activaciones: su permiso está suspendido o reembolsado" })
      if (result.state === "token") return res.status(404).json({ message: "Token no encontrado" })
      res.json({ ok: true, bookId: result.bookId })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error al reclamar" })
    }
  })

  // Libros desbloqueados del usuario (no cuentan para el límite; re-descargables)
  app.get("/api/tokens/orders/:id", async (req, res, next) => {
    if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
    const id = Number(req.params.id)
    if (!Number.isSafeInteger(id) || id < 1) return res.status(404).json({ message: "Orden no disponible" })
    try {
      const [order] = await db.select({ id: tokenOrders.id, bookId: tokenOrders.bookId, status: tokenOrders.status, tokenId: tokenOrders.tokenId })
        .from(tokenOrders).where(and(eq(tokenOrders.id, id), eq(tokenOrders.userId, (req.user as any).id)))
      res.setHeader("Cache-Control", "private, no-store")
      if (!order) return res.status(404).json({ message: "Orden no disponible" })
      res.json(order)
    } catch (error) { next(error) }
  })

  app.get("/api/tokens/receipts", async (req, res) => {
    if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
    try {
      const before = Number(req.query.before)
      const rows = await db.select({ id: tokenOrders.id, bookId: tokenOrders.bookId, kind: tokenOrders.kind,
        status: tokenOrders.status, amountCents: tokenOrders.amountCents, currency: tokenOrders.currency,
        editionId: tokenOrders.editionId, purchaseTerms: tokenOrders.purchaseTerms, createdAt: tokenOrders.createdAt, paidAt: tokenOrders.paidAt,
      }).from(tokenOrders).where(and(eq(tokenOrders.userId, (req.user as any).id),
        Number.isSafeInteger(before) && before > 0 ? sql`${tokenOrders.id} < ${before}` : undefined,
      )).orderBy(desc(tokenOrders.id)).limit(100)
      res.setHeader("Cache-Control", "private, no-store"); res.json(rows)
    } catch { res.status(500).json({ message: "No se pudieron cargar tus comprobantes de compra" }) }
  })
  app.get("/api/tokens/unlocked", async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const rows = await db.select().from(unlockedBooks).where(eq(unlockedBooks.userId, userId))
      res.json({ bookIds: rows.map(r => r.bookId) })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // ════════════════════════════════════════════════════════
  // TARJETAS COLECCIONABLES — sin azar (ley de diseño)
  // ════════════════════════════════════════════════════════

  async function canUseCardFrame(userId: number, frameId: number | null, admin: boolean, currentFrameId?: number | null) {
    if (!frameId) return true
    const [frame] = await db.select().from(frames).where(eq(frames.id, frameId))
    if (!frame || (frame.target !== "card" && frame.target !== "both")) return false
    if (admin || frame.priceTinta <= 0 && frame.visible || currentFrameId === frameId) return true
    const [owned] = await db.select().from(userFrames).where(and(
      eq(userFrames.userId, userId), eq(userFrames.frameId, frameId),
    ))
    return !!owned
  }

  // Tarjetas de una obra + cuáles posee el usuario. Si ya apoyó la
  // obra, las "support" pendientes se le otorgan aquí mismo (perezoso
  // e idempotente: cubre también tarjetas creadas DESPUÉS de su apoyo).
  app.get("/api/books/:id/cards", async (req, res) => {
    try {
      const bookId = Number(req.params.id)
      if (isNaN(bookId)) return res.status(400).json({ message: "ID inválido" })
      const book = await storage.getBook(bookId)
      if (!book || !canViewBook(req, book)) return res.status(404).json({ message: "Libro no encontrado" })
      const cards = await db.select().from(bookCards)
        .where(and(eq(bookCards.bookId, bookId), eq(bookCards.archived, false)))
        .orderBy(bookCards.position, bookCards.id)

      let ownedIds = new Set<number>()
      const editions = new Map<number, Record<string, unknown>>()
      if (req.isAuthenticated() && cards.length > 0) {
        const userId = (req.user as any).id
        const [unlocked] = await db.select().from(unlockedBooks)
          .where(and(
            eq(unlockedBooks.userId, userId),
            eq(unlockedBooks.bookId, bookId),
            eq(unlockedBooks.source, "support"),
          ))
        if (unlocked) await grantAuthorizedSupportCards(userId, [bookId])
        const mine = await db.select().from(userCards)
          .where(and(eq(userCards.userId, userId), inArray(userCards.cardId, cards.map(c => c.id))))
        ownedIds = new Set(mine.map(m => m.cardId))
        for (const m of mine) if (m.snapshot) editions.set(m.cardId, m.snapshot)
      }
      const allowed = await hasBookRight(book.id, book.revision, "collectibles")
      const editor = req.isAuthenticated() && (book.authorId === (req.user as any).id || hasCapability(req.user, "manageCatalog"))
      res.json({ cards: cards.filter(c => allowed || editor || ownedIds.has(c.id)).map(c => ({ ...(editions.get(c.id) || c), owned: ownedIds.has(c.id) })) })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // MI COLECCIÓN: todas las tarjetas que el usuario posee, agrupadas por obra.
  // Antes, otorga perezosamente las "support" de obras que ya apoyó (cubre
  // tarjetas creadas después del apoyo, en cualquier obra de su biblioteca).
  app.get("/api/cards/collection", async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id

      // Otorgar pendientes: por cada obra desbloqueada, sus tarjetas "support"
      const unlocked = await db.select().from(unlockedBooks).where(and(
        eq(unlockedBooks.userId, userId),
        eq(unlockedBooks.source, "support"),
      ))
      const unlockedBookIds = unlocked.map(u => u.bookId)
      await grantAuthorizedSupportCards(userId, unlockedBookIds)

      // Traer las tarjetas que posee, con datos de la tarjeta
      const owned = await db.select().from(userCards).where(eq(userCards.userId, userId))
      if (owned.length === 0) return res.json({ groups: [], total: 0 })
      const ownedCardIds = owned.map(o => o.cardId)
      const editions = new Map(owned.filter(o => o.snapshot).map(o => [o.cardId, o.snapshot!]))
      const cards = (await db.select().from(bookCards)
        .where(inArray(bookCards.id, ownedCardIds))
        .orderBy(bookCards.bookId, bookCards.position, bookCards.id))
        .map(card => (editions.get(card.id) || card) as typeof card)
        .filter(card => card.bookId != null)

      // Agrupar por obra (con título)
      const byBook = new Map<number, any[]>()
      for (const c of cards) {
        if (c.bookId == null) continue
        if (!byBook.has(c.bookId)) byBook.set(c.bookId, [])
        byBook.get(c.bookId)!.push({ ...c, owned: true })
      }
      const bookIds = [...byBook.keys()]
      const groupBooks = bookIds.length
        ? await db.select({ id: books.id, title: books.title, author: books.author })
          .from(books).where(inArray(books.id, bookIds))
        : []
      const booksById = new Map(groupBooks.map(book => [book.id, book]))
      const groups = []
      for (const [bookId, groupCards] of byBook) {
        const book = booksById.get(bookId)
        groups.push({
          bookId,
          bookTitle: book?.title || "Obra",
          author:    book?.author || "",
          cards:     groupCards,
        })
      }
      res.json({ groups, total: cards.length })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  app.get("/api/cards/:id/quote", rateLimit(60_000, 60), async (req, res, next) => {
    if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
    const cardId = Number(req.params.id), userId = (req.user as any).id
    if (!Number.isSafeInteger(cardId) || cardId < 1) return res.status(400).json({ message: "Tarjeta inválida" })
    try {
      const quoted = await db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(${userId})`)
        const [card] = await tx.select().from(bookCards).where(eq(bookCards.id, cardId)).for("share")
        if (!card || card.archived || !card.bookId || card.unlock !== "tinta" || card.priceTinta < CARD_PRICE_MIN || card.priceTinta > CARD_PRICE_MAX) {
          throw new LegalRequirementError("Tarjeta no disponible", "CARD_UNAVAILABLE", 404)
        }
        const [book] = await tx.select().from(books).where(eq(books.id, card.bookId)).for("share")
        const { permission: _privateReceipt, ...quote } = await quoteCard(tx, userId, book, card)
        return { ...quote, bookTitle: book.title, cardName: card.name }
      })
      const bundle = publicLegalBundle()
      res.setHeader("Cache-Control", "private, no-store")
      res.json({ ...quoted, documentHash: bundle.hash, documents: bundle.documents })
    } catch (error) {
      if (error instanceof LegalRequirementError) { res.locals.publicErrorMessage = true; return res.status(error.status).json({ code: error.code, message: error.message }) }
      next(error)
    }
  })

  // One acquisition per card/account. A lost reply can be retried without a second debit.
  app.post("/api/cards/:id/buy", rateLimit(60_000, 10), async (req, res) => {
    if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
    const userId = (req.user as any).id, cardId = Number(req.params.id)
    if (!Number.isSafeInteger(cardId) || cardId < 1) return res.status(400).json({ message: "Tarjeta inválida" })
    try {
      const purchase = await db.transaction(async tx => {
        await tx.execute(sql`select pg_advisory_xact_lock(${userId})`)
        const [owned] = await tx.select({ id: userCards.id }).from(userCards)
          .where(and(eq(userCards.userId, userId), eq(userCards.cardId, cardId)))
        if (owned) return { ok: true, cardId, alreadyOwned: true }
        const [card] = await tx.select().from(bookCards).where(eq(bookCards.id, cardId)).for("share")
        if (!card || card.archived || !card.bookId || card.unlock !== "tinta" || card.priceTinta < CARD_PRICE_MIN || card.priceTinta > CARD_PRICE_MAX) {
          throw new LegalRequirementError("La tarjeta cambió o fue retirada. Actualiza el catálogo.", "CARD_UNAVAILABLE", 409)
        }
        const [book] = await tx.select().from(books).where(eq(books.id, card.bookId)).for("update")
        const quote = await quoteCard(tx, userId, book, card)
        const bundle = publicLegalBundle(), accepted = tokenAcceptanceSchema.safeParse(req.body?.acceptance)
        if (!accepted.success) throw new LegalRequirementError("Lee y acepta el desglose de la compra.", "TOKEN_ACCEPTANCE_REQUIRED")
        if (accepted.data.documentHash !== bundle.hash || accepted.data.quoteHash !== quote.hash) {
          throw new LegalRequirementError("El precio, saldo o condiciones cambiaron. Revisa el nuevo desglose.", "ECONOMIC_QUOTE_CHANGED", 409)
        }
        if (!quote.canPay) throw new LegalRequirementError("tinta_insuficiente", "INSUFFICIENT_TINTA", 402)
        const edition = await freezeLicensedEdition(tx, book, quote.permission.receipt.id, quote.permission.choices)
        const [order] = await tx.insert(tokenOrders).values({
          userId, bookId: book.id, kind: "card", amountCents: tintaOrderCents(card.priceTinta * TINTA_CENTS, quote.economics),
          currency: "mxn", status: "pending", provider: "tinta", editionId: edition.id,
          ...economySnapshotForBook(book, quote.economics.authorShareBps / 10_000),
          purchaseTerms: { accepted: true, documentHash: bundle.hash, documents: bundle.documents,
            version: bundle.version, acceptedAt: new Date().toISOString(), cardId, cardFingerprint: cardFingerprint(card),
            editionId: edition.id, workHash: edition.workHash, economics: quote.economics,
            quoteHash: quote.hash, commercialAgreement: quote.agreement },
        }).returning()
        const debit = await debitTinta(tx, { userId, amount: card.priceTinta, reason: "spend_card", refType: "token_order", refId: order.id })
        if (!debit || debit.cashBackingCents !== quote.economics.cashBasisCents
          || JSON.stringify(debit.funding) !== JSON.stringify(quote.economics.tintaFunding)) throw new Error("Card funding changed during purchase")
        await tx.insert(userCards).values({ userId, cardId, source: "tinta", editionId: edition.id })
        await ensureUnlock(userId, book.id, "card", tx)
        await tx.update(tokenOrders).set({ status: "paid", paidAt: new Date(), cashBackingCents: debit.cashBackingCents }).where(eq(tokenOrders.id, order.id))
        await settleEarnings(order, { grossCents: debit.cashBackingCents, payoutEligible: debit.cashBackingCents > 0 }, tx)
        return { ok: true, cardId, orderId: order.id, editionId: edition.id }
      })
      res.status(201).json(purchase)
    } catch (error) {
      if (error instanceof LegalRequirementError) { res.locals.publicErrorMessage = true; return res.status(error.status).json({ code: error.code, message: error.message }) }
      res.status(500).json({ message: "No se pudo confirmar la tarjeta. Reintenta la misma compra." })
    }
  })

  // Crear tarjeta (solo el autor; máximo 6 por obra)
  app.post("/api/books/:id/cards", rateLimit(60_000, 12), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const bookId = Number(req.params.id)
      if (isNaN(bookId)) return res.status(400).json({ message: "ID inválido" })
      const book = await storage.getBook(bookId)
      if (!book) return res.status(404).json({ message: "Libro no encontrado" })
      if (book.status === "deleted") return res.status(404).json({ message: "Libro no encontrado" })
      if (book.authorId !== userId && !hasCapability(req.user, "manageCatalog")) {
        return res.status(403).json({ message: "Solo el autor puede crear tarjetas" })
      }
      const v = validateCard(req.body)
      if (!v.ok) return res.status(400).json({ message: v.message })
      if (!(await canUseCardFrame(userId, v.card.fx.frameId, hasCapability(req.user, "manageFrames")))) {
        return res.status(403).json({ message: "No tienes acceso a ese marco" })
      }
      const card = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(72001, ${bookId})`)
        const existing = await tx.select().from(bookCards).where(and(eq(bookCards.bookId, bookId), eq(bookCards.archived, false)))
        if (existing.length >= MAX_CARDS_PER_BOOK) return null
        const [created] = await tx.insert(bookCards)
          .values({ bookId, authorId: book.authorId, ...v.card, position: existing.length }).returning()
        return created
      })
      if (!card) return res.status(400).json({ message: `Máximo ${MAX_CARDS_PER_BOOK} tarjetas por obra` })
      res.status(201).json(card)
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // Editar tarjeta (solo el autor)
  app.put("/api/cards/:id", rateLimit(60_000, 30), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const cardId = Number(req.params.id)
      if (!Number.isInteger(cardId) || cardId <= 0) return res.status(400).json({ message: "ID inválido" })
      const [card] = await db.select().from(bookCards).where(eq(bookCards.id, cardId))
      if (!card) return res.status(404).json({ message: "Tarjeta no encontrada" })
      // Suelta: el dueño es authorId. Con libro: el dueño es el autor del libro.
      if (card.bookId == null) {
        if (card.authorId !== userId && !hasCapability(req.user, "manageCatalog")) {
          return res.status(403).json({ message: "Solo el autor puede editar tarjetas" })
        }
      } else {
        const book = await storage.getBook(card.bookId)
        if (!book || (book.authorId !== userId && !hasCapability(req.user, "manageCatalog"))) {
          return res.status(403).json({ message: "Solo el autor puede editar tarjetas" })
        }
      }
      const v = validateCard(req.body)
      if (!v.ok) return res.status(400).json({ message: v.message })
      if (!(await canUseCardFrame(userId, v.card.fx.frameId, hasCapability(req.user, "manageFrames"), (card.fx as any)?.frameId))) {
        return res.status(403).json({ message: "No tienes acceso a ese marco" })
      }
      const [updated] = await db.update(bookCards).set(v.card)
        .where(eq(bookCards.id, cardId)).returning()
      res.json(updated)
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // Retirar del catálogo conserva las ediciones adquiridas y su trazabilidad.
  app.delete("/api/cards/:id", rateLimit(60_000, 12), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const cardId = Number(req.params.id)
      if (!Number.isInteger(cardId) || cardId <= 0) return res.status(400).json({ message: "ID inválido" })
      const [card] = await db.select().from(bookCards).where(eq(bookCards.id, cardId))
      if (!card) return res.status(404).json({ message: "Tarjeta no encontrada" })
      if (card.bookId == null) {
        if (card.authorId !== userId && !hasCapability(req.user, "manageCatalog")) {
          return res.status(403).json({ message: "Solo el autor puede borrar tarjetas" })
        }
      } else {
        const book = await storage.getBook(card.bookId)
        if (!book || (book.authorId !== userId && !hasCapability(req.user, "manageCatalog"))) {
          return res.status(403).json({ message: "Solo el autor puede borrar tarjetas" })
        }
      }
      await db.transaction(async (tx) => {
        await tx.update(bookCards).set({ archived: true, inGachaPool: false }).where(eq(bookCards.id, cardId))
      })
      res.json({ ok: true })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // ── TARJETAS SUELTAS (creadas antes de tener libro) ────

  // Mis tarjetas sueltas
  app.get("/api/cards/loose", async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const loose = await db.select().from(bookCards)
        .where(and(sql`${bookCards.bookId} IS NULL`, eq(bookCards.authorId, userId), eq(bookCards.archived, false)))
        .orderBy(desc(bookCards.createdAt))
      res.json({ cards: loose })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // Crear tarjeta suelta (sin libro todavía)
  app.post("/api/cards", rateLimit(60_000, 12), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const v = validateCard(req.body)
      if (!v.ok) return res.status(400).json({ message: v.message })
      if (!(await canUseCardFrame(userId, v.card.fx.frameId, hasCapability(req.user, "manageFrames")))) {
        return res.status(403).json({ message: "No tienes acceso a ese marco" })
      }
      const card = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(72002, ${userId})`)
        const existing = await tx.select().from(bookCards)
          .where(and(sql`${bookCards.bookId} IS NULL`, eq(bookCards.authorId, userId), eq(bookCards.archived, false)))
        if (existing.length >= MAX_LOOSE_CARDS) return null
        const [created] = await tx.insert(bookCards)
          .values({ bookId: null, authorId: userId, ...v.card, position: existing.length }).returning()
        return created
      })
      if (!card) return res.status(400).json({ message: `Máximo ${MAX_LOOSE_CARDS} tarjetas sueltas` })
      res.status(201).json(card)
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // Asignar una tarjeta suelta a una obra propia
  app.post("/api/cards/:id/assign", rateLimit(60_000, 12), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const cardId = Number(req.params.id)
      const bookId = Number(req.body?.bookId)
      if (isNaN(cardId) || isNaN(bookId)) return res.status(400).json({ message: "ID inválido" })
      const [card] = await db.select().from(bookCards).where(eq(bookCards.id, cardId))
      if (!card) return res.status(404).json({ message: "Tarjeta no encontrada" })
      if (card.bookId != null) return res.status(400).json({ message: "La tarjeta ya pertenece a una obra" })
      if (card.authorId !== userId && !hasCapability(req.user, "manageCatalog")) {
        return res.status(403).json({ message: "Solo el autor puede asignar sus tarjetas" })
      }
      const book = await storage.getBook(bookId)
      if (!book) return res.status(404).json({ message: "Libro no encontrado" })
      if (book.status === "deleted") return res.status(404).json({ message: "Libro no encontrado" })
      if (book.authorId !== userId && !hasCapability(req.user, "manageCatalog")) {
        return res.status(403).json({ message: "Solo puedes asignar a tus propias obras" })
      }
      const updated = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(72001, ${bookId})`)
        const [fresh] = await tx.select().from(bookCards).where(eq(bookCards.id, cardId))
        if (!fresh || fresh.archived || fresh.bookId != null) return { state: "assigned" as const, card: null }
        const inBook = await tx.select().from(bookCards).where(and(eq(bookCards.bookId, bookId), eq(bookCards.archived, false)))
        if (inBook.length >= MAX_CARDS_PER_BOOK) return { state: "limit" as const, card: null }
        const [assigned] = await tx.update(bookCards)
          .set({ bookId, position: inBook.length })
          .where(and(eq(bookCards.id, cardId), sql`${bookCards.bookId} IS NULL`)).returning()
        return { state: "ok" as const, card: assigned }
      })
      if (updated.state === "assigned") return res.status(409).json({ message: "La tarjeta ya pertenece a una obra" })
      if (updated.state === "limit") return res.status(400).json({ message: `Máximo ${MAX_CARDS_PER_BOOK} tarjetas por obra` })
      res.json(updated.card)
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // ── GALERÍA DE MARCOS (Taller) ─────────────────────────
  // El admin crea marcos en el taller; los autores los ven y desbloquean con Tinta.

  // Guardar un marco (solo admin). Llega del taller vía postMessage → FrameWorkshop.
  app.post("/api/admin/frames", requireAdmin, rateLimit(60_000, 20), async (req, res) => {
    try {
      const check = validateFrame(req.body)
      if (!check.ok) return res.status(400).json({ message: check.error })
      const userId = (req.user as any)?.id ?? null
      const [saved] = await db.insert(frames).values({
        name:          check.frame.name,
        priceTinta:    check.frame.priceTinta,
        target:        check.frame.target,
        schemaVersion: check.frame.schemaVersion,
        fingerprint:   check.frame.fingerprint,
        pkg:           check.frame.pkg,
        createdBy:     userId,
      }).returning()
      res.status(201).json({ frame: saved })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error al guardar el marco" })
    }
  })

  // Listar la galería. Marca cuáles tiene desbloqueados el usuario.
  // Los gratuitos (precio 0) están disponibles para todos.
  app.get("/api/frames", async (req, res) => {
    try {
      const list = await db.select().from(frames)
        .orderBy(desc(frames.createdAt))
      let ownedIds = new Set<number>()
      if (req.isAuthenticated()) {
        const userId = (req.user as any).id
        const mine = await db.select().from(userFrames).where(eq(userFrames.userId, userId))
        ownedIds = new Set(mine.map(m => m.frameId))
      }
      const visibleToUser = list.filter(frame =>
        frame.visible || ownedIds.has(frame.id) || (req.isAuthenticated() && hasCapability(req.user, "manageFrames")))
      res.json({
        frames: visibleToUser.map(f => {
          const { createdBy: _createdBy, ...publicFrame } = f
          return {
            ...publicFrame,
            available: f.visible,
            owned: ownedIds.has(f.id) || (f.visible && f.priceTinta <= 0),
          }
        }),
      })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // Desbloquear un marco con Tinta. Débito atómico contra el libro mayor
  // del monedero: si no alcanza, no se descuenta nada y se avisa cuánto falta.
  app.post("/api/frames/:id/buy", rateLimit(60_000, 10), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const frameId = Number(req.params.id)
      if (isNaN(frameId)) return res.status(400).json({ message: "ID inválido" })

      const [frame] = await db.select().from(frames)
        .where(and(eq(frames.id, frameId), eq(frames.visible, true)))
      if (!frame) return res.status(404).json({ message: "Marco no encontrado" })
      if (!Number.isInteger(frame.priceTinta) || frame.priceTinta < 0 || frame.priceTinta > 1_000) {
        return res.status(409).json({ message: "El marco tiene un precio inválido y no puede comprarse" })
      }

      const [already] = await db.select().from(userFrames)
        .where(and(eq(userFrames.userId, userId), eq(userFrames.frameId, frameId)))
      if (already) return res.status(409).json({ message: "Ya tienes este marco" })

      const cost = frame.priceTinta
      if (cost <= 0) {
        await db.insert(userFrames).values({ userId, frameId, source: "gift" })
          .onConflictDoNothing()
        return res.status(200).json({ ok: true, frameId, spent: 0 })
      }

      const purchase = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(${userId})`)
        const [owned] = await tx.select().from(userFrames)
          .where(and(eq(userFrames.userId, userId), eq(userFrames.frameId, frameId)))
        if (owned) return { state: "owned" as const }
        const debit = await debitTinta(tx, {
          userId, amount: cost, reason: "spend_frame", refType: "frame", refId: frameId,
        })
        if (!debit) return { state: "funds" as const }
        await tx.insert(userFrames).values({ userId, frameId, source: "tinta" })
        return { state: "paid" as const }
      })

      if (purchase.state === "owned") return res.status(409).json({ message: "Ya tienes este marco" })
      if (purchase.state === "funds") {
        const balance = await walletBalance(userId, "tinta")
        return res.status(402).json({
          message: "tinta_insuficiente",
          needed: cost, balance, missing: Math.max(0, cost - balance),
        })
      }
      return res.status(201).json({ ok: true, frameId, spent: cost })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // Retirar un marco de la galería (solo admin). No borra: lo oculta,
  // para no romper los desbloqueos ya comprados.
  app.delete("/api/admin/frames/:id", requireAdmin, rateLimit(60_000, 20), async (req, res) => {
    try {
      const frameId = Number(req.params.id)
      if (isNaN(frameId)) return res.status(400).json({ message: "ID inválido" })
      await db.update(frames).set({ visible: false }).where(eq(frames.id, frameId))
      res.json({ ok: true })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // ── EL SORTEO ──────────────────────────────────────────
  // Nace dormido. El admin lo enciende el día del lanzamiento.

  // Estado público: probabilidades a la vista, el pozo, y la piedad del lector.
  // Las probabilidades SIEMPRE son públicas: es lo que separa una casa seria
  // de una trampa.
  app.get("/api/gacha/status", async (req, res) => {
    try {
      const [cfg] = await db.select().from(gachaConfig).where(eq(gachaConfig.id, 1))
      const enabled = !!cfg?.enabled && gachaLegalReady()
      const pool = cfg?.poolBalance ?? 0
      const editions = await db.select().from(books).where(eq(books.status, "published"))
      const rights = await rightsForBooks(editions)
      const eligible = editions.filter(book => rights.get(book.id)?.collectibles).map(book => book.id)
      const eligibleList = sql.join((eligible.length ? eligible : [0]).map(id => sql`${id}`), sql`, `)

      // Cuántas obras hay por rareza (stock real, sin mentir)
      const stock: any = await db.execute(sql`
        select c.rarity, count(distinct c.book_id) as obras, count(*) as cartas
        from book_cards c join books b on b.id = c.book_id
        where c.in_gacha_pool = true and c.archived = false and b.status = 'published' and c.book_id in (${eligibleList})
        group by c.rarity
      `)
      const byRarity: Record<string, { obras: number; cartas: number }> = {}
      for (const r of (stock?.rows ?? [])) {
        byRarity[r.rarity] = { obras: Number(r.obras), cartas: Number(r.cartas) }
      }

      const tiers = RARITIES.map(r => ({
        key: r.key, name: r.name,
        probability: r.prob,
        bonusToAuthor: r.bonus,
        obras: byRarity[r.key]?.obras ?? 0,
        cartas: byRarity[r.key]?.cartas ?? 0,
        // El jackpot progresivo: ¿el pozo ya puede honrar esta rareza?
        poolUnlocked: pool >= r.bonus,
        poolProgress: Math.min(1, pool / r.bonus),
      }))

      let pity = null
      if (req.isAuthenticated()) {
        const userId = (req.user as any).id
        const [p] = await db.select().from(gachaPity).where(eq(gachaPity.userId, userId))
        const sg = p?.sinceGolden ?? 0, sl = p?.sinceLegendary ?? 0
        pity = { ...pityCountdown(sg, sl), sinceGolden: sg, sinceLegendary: sl,
                 totalDraws: p?.totalDraws ?? 0,
                 everyGolden: PITY.golden.every, everyLegendary: PITY.legendary.every }
      }

      res.json({
        enabled, pool, ticket: TICKET, tiers, pity,
        poolStatus: poolStatus(pool),
      })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // UNA TIRADA.
  app.post("/api/gacha/draw", rateLimit(60_000, 40), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const out = await drawTicket(userId)
      if (!out.ok) {
        return res.status(out.code).json({ message: out.message, ...(out.extra || {}) })
      }
      res.status(201).json(out.result)
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error en el sorteo" })
    }
  })

  // Historial de tiradas del lector (transparencia total).
  app.get("/api/gacha/history", async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const rows = await db.select().from(gachaDraws)
        .where(eq(gachaDraws.userId, userId))
        .orderBy(desc(gachaDraws.createdAt)).limit(50)
      res.json({ draws: rows })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // Los géneros que el lector NO quiere que le toquen (máximo 3).
  app.post("/api/gacha/exclusions", rateLimit(60_000, 20), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const raw = Array.isArray(req.body?.genres) ? req.body.genres : []
      const genres = [...new Set(raw
        .filter((g: any) => typeof g === "string")
        .map((g: string) => g.trim().slice(0, 60))
        .filter(Boolean))].slice(0, 3)
      await db.execute(sql`
        insert into gacha_exclusions (user_id, genres, updated_at)
        values (${userId}, ${JSON.stringify(genres)}::jsonb, now())
        on conflict (user_id) do update set genres = ${JSON.stringify(genres)}::jsonb, updated_at = now()
      `)
      res.json({ genres })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // ── EL INTERRUPTOR (solo admin) ──
  app.post("/api/admin/gacha/toggle", requireAdmin, rateLimit(60_000, 20), async (req, res) => {
    try {
      const enabled = req.body?.enabled === true
      if (enabled && !gachaLegalReady()) return res.status(503).json({ message: "El sorteo requiere completar su habilitación jurídica y la aceptación del procesador de pagos." })
      await db.insert(gachaConfig).values({ id: 1, enabled })
        .onConflictDoUpdate({
          target: gachaConfig.id,
          set: { enabled, updatedAt: new Date() },
        })
      res.json({ enabled })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // Auditoría del sorteo (solo admin): ¿el dinero cierra?
  app.get("/api/admin/gacha/audit", requireAdmin, async (_req, res) => {
    try {
      const a: any = await db.execute(sql`
        select
          count(*)                        as tiradas,
          coalesce(sum(ticket_price), 0)  as recaudado,
          coalesce(sum(paid_direct), 0)   as directo_autores,
          coalesce(sum(bonus_from_pool),0)as bonos_autores,
          coalesce(sum(paid_house), 0)    as tloque,
          coalesce(sum(paid_pool), 0)     as entro_al_pozo
        from gacha_draws
      `)
      const r = a?.rows?.[0] ?? {}
      const [cfg] = await db.select().from(gachaConfig).where(eq(gachaConfig.id, 1))
      const recaudado = Number(r.recaudado || 0)
      const aAutores = Number(r.directo_autores || 0) + Number(r.bonos_autores || 0)
      const aTloque = Number(r.tloque || 0)
      const pozo = cfg?.poolBalance ?? 0
      const fuga = recaudado - (aAutores + aTloque + pozo)
      res.json({
        tiradas: Number(r.tiradas || 0),
        recaudado, aAutores, aTloque, pozo,
        fuga,                                   // DEBE ser 0
        cierraContabilidad: fuga === 0,
        porcentajeAutores: recaudado ? (aAutores + pozo) / recaudado : 0,
        porcentajeTloque: recaudado ? aTloque / recaudado : 0,
      })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // ── LA RAREZA SE GANA ──────────────────────────────────

  // Recalcular el score de todas las obras (admin, o un cron).
  app.post("/api/admin/gacha/recompute-scores", requireAdmin, rateLimit(60_000, 4), async (_req, res) => {
    try {
      const scores = await computeAllScores()
      res.json({ obras: scores.length, scores: scores.slice(0, 100) })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // La escalera de esta obra: en qué escalón está, qué desbloqueó, qué le falta.
  app.get("/api/books/:id/rarity-info", async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const bookId = Number(req.params.id)
      if (isNaN(bookId)) return res.status(400).json({ message: "ID inválido" })

      const [book] = await db.select().from(books).where(eq(books.id, bookId))
      if (!book) return res.status(404).json({ message: "Libro no encontrado" })
      if (book.authorId !== userId && !hasCapability(req.user, "manageCatalog")) {
        return res.status(403).json({ message: "Solo el autor" })
      }

      // El percentil vive en el score; el tamaño, en el tipo de obra.
      const score = Number((book as any).gachaScore ?? 0)
      const bookType = book.type || "book"
      const quotas = quotasFor(score, bookType)
      const rung = rungFor(score)

      const usadas: any = await db.execute(sql`
        select rarity, count(*) as n from book_cards
        where book_id = ${bookId} and in_gacha_pool = true group by rarity
      `)
      const enUso: Record<string, number> = {}
      for (const r of (usadas?.rows ?? [])) enUso[r.rarity] = Number(r.n)

      const rarities = RARITIES.map(r => {
        const quota = quotas[r.key] ?? 0
        const used = enUso[r.key] ?? 0
        return {
          key: r.key, name: r.name,
          quota, used,
          allowed: quota > 0 && used < quota,
          locked: quota === 0,
          bonusToAuthor: r.bonus,
          probability: r.prob,
        }
      })

      // El siguiente escalón: qué desbloquea, y cuánto falta
      const idx = LADDER.findIndex(l => l.name === rung.name)
      const next = idx >= 0 && idx < LADDER.length - 1 ? LADDER[idx + 1] : null

      res.json({
        bookId, title: book.title, type: bookType,
        typeScale: TYPE_SCALE[bookType] ?? 1,
        score, rung: rung.name,
        nextRung: next ? { name: next.name, minPct: next.minPct, needs: next.minPct - score } : null,
        ladder: LADDER.map(l => ({ name: l.name, minPct: l.minPct, quotas: l.quotas })),
        rarities,
      })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // Poner (o quitar) una carta del sorteo, con su rareza.
  // La rareza se VALIDA contra lo que la obra se ganó: no se puede inventar.
  app.put("/api/cards/:id/gacha", rateLimit(60_000, 30), async (req, res) => {
    try {
      if (!req.isAuthenticated()) return res.status(401).json({ message: "Inicia sesión" })
      const userId = (req.user as any).id
      const cardId = Number(req.params.id)
      if (isNaN(cardId)) return res.status(400).json({ message: "ID inválido" })

      const [card] = await db.select().from(bookCards).where(eq(bookCards.id, cardId))
      if (!card) return res.status(404).json({ message: "Tarjeta no encontrada" })
      if (card.bookId == null) {
        return res.status(400).json({ message: "Una tarjeta suelta no puede entrar al sorteo: asígnala a una obra primero" })
      }
      const [book] = await db.select().from(books).where(eq(books.id, card.bookId))
      if (!book || (book.authorId !== userId && !hasCapability(req.user, "manageCatalog"))) {
        return res.status(403).json({ message: "Solo el autor" })
      }
      if (book.status !== "published") {
        return res.status(400).json({ message: "La obra debe estar publicada" })
      }

      const inPool = req.body?.inPool === true
      if (!inPool) {
        await db.update(bookCards).set({ inGachaPool: false }).where(eq(bookCards.id, cardId))
        return res.json({ inGachaPool: false })
      }
      if (!await hasBookRight(book.id, book.revision, "collectibles")) return res.status(428).json({ code: "COLLECTIBLE_RIGHTS_REQUIRED", message: "Autoriza los coleccionables de esta versión antes de ofrecerlos en el sorteo." })

      const rarity = String(req.body?.rarity || "common") as any
      if (!RARITIES.some(r => r.key === rarity)) {
        return res.status(400).json({ message: "Rareza inválida" })
      }

      const update = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(73001, ${card.bookId!})`)
        // Cuántas de esa rareza ya tiene la obra (sin contar esta misma).
        // El candado impide que dos cambios simultáneos excedan el cupo.
        const usadas: any = await tx.execute(sql`
          select count(*) as n from book_cards
          where book_id = ${card.bookId!} and in_gacha_pool = true
            and rarity = ${rarity} and id <> ${cardId}
        `)
        const yaHay = Number(usadas?.rows?.[0]?.n ?? 0)
        const chk = canUseRarity(
          rarity,
          Number((book as any).gachaScore ?? 0),
          book.type || "book",
          yaHay,
        )
        if (!chk.ok) return chk
        await tx.update(bookCards)
          .set({ inGachaPool: true, rarity })
          .where(eq(bookCards.id, cardId))
        return { ok: true as const }
      })
      if (!update.ok) return res.status(403).json({ message: update.why })
      res.json({ inGachaPool: true, rarity })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  // ── BETA DE ADMIN: probar el sorteo entero sin usuarios reales ──
  // Enciende el sistema, siembra un catálogo de prueba y regala Tinta.
  // Todo lo sembrado queda marcado para poder borrarlo de un tirón.
  app.post("/api/admin/gacha/beta", requireAdmin, rateLimit(60_000, 4), async (req, res) => {
    try {
      if (process.env.NODE_ENV === "production" && process.env.ALLOW_GACHA_BETA_ADMIN !== "true") {
        return res.status(403).json({ message: "La beta administrativa está desactivada en producción" })
      }
      const userId = (req.user as any).id
      const action = String(req.body?.action || "setup")

      if (action === "setup") {
        if (!gachaLegalReady()) return res.status(503).json({ message: "Completa primero la habilitación jurídica y del procesador; la beta no la sustituye." })
        // 1–2. Encender el sorteo y sembrar el pozo, aunque la fila inicial
        // todavía no exista en una instalación recién migrada.
        const seedPool = Math.max(0, Math.min(100_000, Math.round(Number(req.body?.pool) || 20_000)))
        await db.insert(gachaConfig).values({ id: 1, enabled: true, poolBalance: seedPool })
          .onConflictDoUpdate({
            target: gachaConfig.id,
            set: { enabled: true, poolBalance: seedPool, updatedAt: new Date() },
          })

        // 3. Regalar Tinta al admin para poder tirar
        const tinta = Math.max(0, Math.min(20_000, Math.round(Number(req.body?.tinta) || 4_000)))
        const [priorGrant] = await db.select().from(walletLedger).where(and(
          eq(walletLedger.userId, userId),
          eq(walletLedger.reason, "grant"),
          eq(walletLedger.refType, "admin_beta"),
        ))
        if (!priorGrant && tinta > 0) {
          await db.insert(walletLedger).values({
            userId, currency: "tinta", delta: tinta,
            reason: "grant", refType: "admin_beta", refId: 0,
          })
        }

        // 4. Poner cartas autorizadas en el sorteo, repartidas por rareza
        //    (solo en beta: en producción la rareza se gana)
        const editions = await db.select().from(books).where(eq(books.status, "published"))
        const rights = await rightsForBooks(editions)
        const eligible = editions.filter(book => rights.get(book.id)?.collectibles).map(book => book.id)
        const cartas = eligible.length ? await db.select().from(bookCards)
          .where(and(inArray(bookCards.bookId, eligible), eq(bookCards.archived, false))) : []
        const keys = RARITIES.map(r => r.key)
        let i = 0
        for (const c of cartas) {
          const rar = keys[i % keys.length]   // reparte en abanico para ver todas
          await db.update(bookCards)
            .set({ inGachaPool: true, rarity: rar })
            .where(eq(bookCards.id, c.id))
          i++
        }

        const [cfg] = await db.select().from(gachaConfig).where(eq(gachaConfig.id, 1))
        return res.json({
          ok: true, mode: "beta",
          enabled: cfg?.enabled, pool: cfg?.poolBalance,
          tintaGranted: tinta, cardsInPool: cartas.length,
          message: `Beta lista: ${cartas.length} cartas en el sorteo, pozo de ${seedPool} Tinta, ${tinta} Tinta para ti.`,
        })
      }

      if (action === "teardown") {
        if (req.body?.confirm !== "RESET_GACHA_BETA") {
          return res.status(400).json({ message: "Falta confirmación para apagar la beta" })
        }
        await db.update(gachaConfig)
          .set({ enabled: false, poolBalance: 0, updatedAt: new Date() })
          .where(eq(gachaConfig.id, 1))
        await db.update(bookCards).set({ inGachaPool: false })
        // Los historiales económicos y de piedad son auditables: nunca se borran.
        return res.json({ ok: true, mode: "off", message: "Beta apagada; el historial se conservó." })
      }

      return res.status(400).json({ message: "action debe ser setup o teardown" })
    } catch (err: any) {
      res.status(500).json({ message: err.message || "Error" })
    }
  })

  return httpServer;
}
