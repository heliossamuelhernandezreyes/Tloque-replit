import type { Express } from "express"
import { sql } from "drizzle-orm"
import { z } from "zod"
import { isValidAuthorName } from "@shared/author-path"
import { requireAdmin, hasCapability } from "./auth"
import { rateLimit } from "./rateLimit"
import { db } from "./db"

export const importedClassic = sql`is_classic = true and author_id is null and gutenberg_id > 0
  and source_metadata->>'provider' = 'gutenberg' and rights_hold = false and status in ('draft','published')`

export function registerClassicLinks(app: Express) {
  const path = "/api/admin/authors/:name/works"
  app.get(path, requireAdmin, async (req, res) => {
    if (!hasCapability(req.user, "manageCatalog")) return res.sendStatus(403)
    const name = String(req.params.name)
    const parsed = z.object({ q: z.string().trim().max(120).default(""), before: z.coerce.number().int().positive().optional() }).safeParse(req.query)
    if (!isValidAuthorName(name) || !parsed.success) return res.status(400).json({ message: "Perfil o filtros inválidos" })
    const key = name.trim().normalize("NFC").toLowerCase()
    const pattern = "%" + parsed.data.q.normalize("NFC").toLowerCase().replace(/[áéíóúü]/g, c => c.normalize("NFD")[0]).replace(/[\\%_]/g, c => "\\" + c) + "%"
    const { rows } = await db.execute(sql`select id,title,author,status,
      exists (select 1 from classic_links l where l.profile_key=${key} and l.book_id=books.id) as linked
      from books where ${importedClassic} and id < ${parsed.data.before ?? 2147483648}::bigint
      and (lower(translate(normalize(title, NFC), 'ÁÉÍÓÚÜáéíóúüÑ', 'AEIOUUaeiouuñ')) like ${pattern}
        or lower(translate(normalize(author, NFC), 'ÁÉÍÓÚÜáéíóúüÑ', 'AEIOUUaeiouuñ')) like ${pattern})
      order by id desc limit 13`)
    res.setHeader("Cache-Control", "private, no-store")
    return res.json({ books: rows.slice(0,12).map(row => ({ ...row, credited: String(row.author).trim().normalize("NFC").toLowerCase() === key })), next: rows.length > 12 ? rows[11].id : null })
  })
  app.put(path, requireAdmin, rateLimit(60_000,40), async (req, res) => {
    if (!hasCapability(req.user, "manageCatalog")) return res.sendStatus(403)
    const name = String(req.params.name)
    const parsed = z.object({ bookId: z.number().int().positive(), linked: z.boolean() }).strict().safeParse(req.body)
    if (!isValidAuthorName(name) || !parsed.success) return res.status(400).json({ message: "Vínculo inválido" })
    const key = name.trim().normalize("NFC").toLowerCase()
    const { bookId, linked } = parsed.data
    const result = await db.transaction(async tx => {
      const { rows } = await tx.execute(sql`select author from books where id = ${bookId} and ${importedClassic} for update`)
      if (!rows.length) return 404
      if (linked && String(rows[0].author).trim().normalize("NFC").toLowerCase() === key) return 409
      if (linked) await tx.execute(sql`insert into classic_links(profile_key,book_id,created_by) values (${key},${bookId},${(req.user as any).id}) on conflict do nothing`)
      else await tx.execute(sql`delete from classic_links where profile_key=${key} and book_id=${bookId}`)
      return 200
    })
    if (result !== 200) return res.status(result).json({ message: result === 409 ? "Crédito original ya registrado" : "Edición no disponible para vincular" })
    res.json({ bookId, linked })
  })
}
