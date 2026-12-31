import type { Express, Request, RequestHandler, Response } from "express"
import { z } from "zod"
import type { IStorage } from "./storage"
import { GUTENBERG_SAMPLE_LENGTH, GUTENBERG_TOPICS } from "../shared/gutenberg"
import { browseGutenberg, fetchGutenbergBookById, searchGutenberg } from "./gutenberg-official"
import { normalizeGutenbergLanguage, processGutenbergBook,
  GutenbergSourceError } from "./gutenberg"
import { isEditionRestricted, withoutPremiumArt } from "@shared/edition-access"
import { GutenbergBusyError } from "./gutenberg-cache"

const catalogInput = z.object({
  mode: z.enum(["standard", "flexible"]).optional(),
  q: z.string().trim().max(120).default(""),
  author: z.string().trim().max(300).optional(),
  lang: z.string().max(12).default("es"),
  page: z.coerce.number().int().min(1).max(5000).default(1),
  sort: z.enum(["popular", "descending", "ascending"]).default("popular"),
  topic: z.enum(GUTENBERG_TOPICS).default(""),
  includeUnpublished: z.enum(["true", "false"]).optional(),
})
export const gutenbergImportSchema = z.object({
  gutenbergId: z.coerce.number().int().positive().max(999_999_999),
  genre: z.string().trim().max(60).optional().default(""),
  overrideTitle: z.string().trim().max(200).optional().default(""),
  overrideSynopsis: z.string().trim().max(8_000).optional().default(""),
  lang: z.string().trim().toLowerCase().max(12).optional().default("es"),
  status: z.enum(["draft", "published"]).default("draft"),
}).strict()

type Dependencies = {
  projectPublicBook?: (req: Request, book: any) => Promise<any>
  storage: Pick<IStorage, "getGutenbergReferences" | "findBookByGutenbergId" | "createBook">
  requireAdmin: RequestHandler
  isAdmin: (user: unknown) => boolean
  rateLimit: (window: number, maximum: number) => RequestHandler
}

function sendError(res: Response, error: unknown) {
  // Only fixed, public messages bypass the global internal-error sanitizer.
  res.locals.publicErrorMessage = true
  if (error instanceof GutenbergSourceError || error instanceof GutenbergBusyError) {
    res.setHeader("Retry-After", "10")
    return res.status(503).json({ message: "Gutenberg no está disponible temporalmente. Inténtalo de nuevo.", code: "GUTENBERG_UNAVAILABLE" })
  }
  console.error("Gutenberg:", error instanceof Error ? error.message : "Error")
  return res.status(500).json({ message: "No se pudo procesar el libro. Inténtalo de nuevo.", code: "GUTENBERG_ERROR" })
}

export function registerGutenbergRoutes(app: Express, { storage, requireAdmin, isAdmin, rateLimit, projectPublicBook }: Dependencies) {
  const enrich = async <T extends { id: number }>(results: T[], admin: boolean) => {
    const rows = await storage.getGutenbergReferences(results.map(book => book.id))
    const byId = new Map(rows.map(row => [row.gutenbergId, row]))
    return results.flatMap(book => {
      const reference = byId.get(book.id)
      if (reference && !admin && isEditionRestricted(reference)) return []
      const existing = admin || reference?.status === "published" ? reference : undefined
      return [{ ...book, alreadyImported: !!existing, existingBookId: existing?.id ?? null,
        ...(admin && existing ? { existingStatus: existing.status } : {}) }]
    })
  }

  app.get("/api/gutenberg/catalog", rateLimit(60_000, 30), async (req, res) => {
    const parsed = catalogInput.safeParse(req.query)
    if (!parsed.success) return res.status(400).json({ message: "Filtros de Gutenberg inválidos" })
    try {
      const { q, includeUnpublished, ...options } = parsed.data
      const result = await browseGutenberg({ ...options, query: q })
      res.setHeader("Cache-Control", "private, no-store") // Import status depends on role and database.
      return res.json({ ...result, results: await enrich(result.results, isAdmin(req.user) && includeUnpublished !== "false") })
    } catch (error) { return sendError(res, error) }
  })

  const search: RequestHandler = async (req, res) => {
    const parsed = catalogInput.safeParse(req.query)
    if (!parsed.success || !parsed.data.q) return res.status(400).json({ message: "Falta el parámetro q" })
    try {
      const results = await searchGutenberg(parsed.data.q, parsed.data.lang)
      res.setHeader("Cache-Control", "private, no-store")
      return res.json(await enrich(results, req.path.startsWith("/api/admin/") && isAdmin(req.user) && parsed.data.includeUnpublished !== "false"))
    } catch (error) { return sendError(res, error) }
  }
  app.get("/api/gutenberg/search", rateLimit(60_000, 20), search)
  app.get("/api/admin/gutenberg/search", requireAdmin, rateLimit(60_000, 20), search)

  async function preview(req: Request, res: Response, admin: boolean) {
    const id = Number(req.params.id)
    if (!Number.isSafeInteger(id) || id <= 0 || id > 999_999_999) return res.status(400).json({ message: "ID inválido" })
    res.setHeader("Cache-Control", "private, no-store")
    try {
      if (!admin) {
        const existing = await storage.findBookByGutenbergId(id)
        if (existing && isEditionRestricted(existing)) return res.status(404).json({ message: "Libro no encontrado" })
        if (existing?.status === "published") {
          const presented = projectPublicBook ? await projectPublicBook(req, existing) : withoutPremiumArt(existing, false)
          if (!presented) return res.status(404).json({ message: "Libro no encontrado" })
          return res.json({ ...presented, content: "", chapters: [], existingBookId: existing.id, alreadyImported: true })
        }
      }
      const book = await fetchGutenbergBookById(id)
      if (!book) return res.status(404).json({ message: "Libro no encontrado" })
      if (book.copyright !== false) return res.status(422).json({ message: "Esta edición no está habilitada para importar." })
      const processed = await processGutenbergBook(book, normalizeGutenbergLanguage(String(req.query.lang || "es")))
      const { chapters, ...metadata } = processed
      return res.json({ ...metadata, textBytes: Buffer.byteLength(JSON.stringify(chapters)), chapterCount: chapters.length,
        previewText: (chapters[0]?.content || "").slice(0, 1_600),
        existingBookId: null, alreadyImported: false,
        chapters: chapters.map(chapter => admin
          ? { title: chapter.title, wordCount: chapter.content.split(/\s+/).length }
          : { title: chapter.title, content: chapter.content.slice(0, GUTENBERG_SAMPLE_LENGTH) }),
      })
    } catch (error) { return sendError(res, error) }
  }
  app.get("/api/gutenberg/preview/:id", rateLimit(60_000, 6), (req, res) => preview(req, res, false))
  app.get("/api/admin/gutenberg/preview/:id", requireAdmin, rateLimit(60_000, 6), (req, res) => preview(req, res, true))

  app.post("/api/admin/gutenberg/import", requireAdmin, rateLimit(60_000, 6), async (req, res) => {
    const parsed = gutenbergImportSchema.safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ message: "Datos de importación inválidos" })
    const { gutenbergId, genre, overrideTitle, overrideSynopsis, lang, status } = parsed.data
    if (status === "published") return res.status(428).json({ code: "LEGAL_ACCEPTANCE_REQUIRED", message: "Importa como borrador. Revisa los derechos territoriales de la edición y traducción y confirma los permisos desde el editor antes de publicarla." })
    try {
      const existing = await storage.findBookByGutenbergId(gutenbergId)
      if (existing) return res.status(409).json({ message: "Este libro ya está importado", existingBookId: existing.id, existingStatus: existing.status })
      const source = await fetchGutenbergBookById(gutenbergId)
      if (!source) return res.status(404).json({ message: "Libro no encontrado en Gutenberg" })
      if (source.copyright !== false) return res.status(422).json({ message: "Esta edición no está habilitada para importar." })
      const processed = await processGutenbergBook(source, lang)
      const book = await storage.createBook({
        title: overrideTitle || processed.title.slice(0, 200), author: processed.author.slice(0, 160),
        synopsis: overrideSynopsis || processed.synopsis, coverUrl: processed.coverUrl,
        genre: genre || processed.detectedGenre, type: processed.type, status, isClassic: true,
        publicationYear: processed.publicationYear, originalLanguage: processed.originalLanguage,
        sourceMetadata: { provider: "gutenberg", sourceUrl: processed.sourceUrl, authors: processed.authors,
          translators: processed.translators, languages: processed.languages, importedAt: new Date().toISOString() },
        gutenbergId, chapters: processed.chapters, content: "", isSaved: false, isAuthored: false,
      })
      return res.status(201).json({ book, stats: { chapters: processed.chapters.length, wordCount: processed.wordCount, genre: processed.detectedGenre } })
    } catch (error: any) {
      const databaseError = error?.cause || error
      if (databaseError?.code === "23505" && String(databaseError?.constraint || "").includes("gutenberg")) {
        const existing = await storage.findBookByGutenbergId(gutenbergId).catch(() => undefined)
        return res.status(409).json({ message: "Este libro ya está importado",
          existingBookId: existing?.id, existingStatus: existing?.status })
      }
      return sendError(res, error)
    }
  })
}
