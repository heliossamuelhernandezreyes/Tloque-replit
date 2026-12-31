import { createRequire } from "node:module"
import { mkdir } from "node:fs/promises"
import assert from "node:assert/strict"
import { resolve } from "node:path"
import { createServer } from "vite"

// Run the real app against isolated fixtures; never contacts Replit, Gutenberg or a database.
const { chromium } = createRequire(import.meta.url)("playwright")
const output = resolve(".tloque_cache/gutenberg-qa")
await mkdir(output, { recursive: true })
const vite = await createServer({ server: { host: "127.0.0.1", port: 4183, strictPort: true }, logLevel: "error" })
await vite.listen()
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  ...(process.env.TLOQUE_QA_CHROME ? { executablePath: process.env.TLOQUE_QA_CHROME } : {}) })
const errors = [], requests = [], imports = []
const screenshot = (page, name) => page.screenshot({ path: output + "/" + name + ".png", animations: "disabled", timeout: 45_000 })
let failNext = false, staleNext = false
const titles = { 2000: "Don Quijote de la Mancha", 2001: "Rimas y leyendas", 2002: "La vida es sueño", 2003: "Viaje al centro de la Tierra" }
const classicName = "Miguel de Cervantes Saavedra"
const cervantes = { name: "Cervantes Saavedra, Miguel de", birth_year: 1547, death_year: 1616 }
const authors = id => id === 2000 ? [cervantes] : [{ name: "Autor de prueba" }]
const book = (id, language = "es") => ({ id, title: titles[id], authors: authors(id), languages: [language], formats: {}, subjects: ["Fiction"], download_count: 25000, copyright: false, coverUrl: "", alreadyImported: false, existingBookId: null })
const preview = id => ({ gutenbergId: id, title: titles[id], author: id === 2000 ? classicName : "Autor de prueba", authors: authors(id), synopsis: "Una edición para recorrer sus capítulos, descubrir sus primeras páginas y conservar una copia completa en la biblioteca.", synopsisSource: "gutendex", synopsisLanguage: null,
  coverUrl: "", originalLanguage: "es", languages: ["es"], translators: [], publicationYear: null,
  detectedGenre: "fantasia", wordCount: 380000, readingMinutes: 1653, chapterStrategy: "headings", type: "book", sourceUrl: "https://www.gutenberg.org/ebooks/" + id,
  chapterCount: 3, previewText: "Al lector.", chapters: [{ title: "Páginas iniciales", content: "Al lector. Una dedicatoria que debemos conservar." }, { title: "CAPÍTULO I", content: "En un lugar de la Mancha, de cuyo nombre no quiero acordarme." }, { title: "CAPÍTULO II", content: "Sancho escuchaba mientras se abría el camino ante ellos." }] })
const classicWork = { ...preview(2000), id: 60, isClassic: true, genre: "Literatura del Siglo de Oro", status: "published",
  sourceMetadata: { provider: "gutenberg", authors: [cervantes] } }

async function setup({ mobile = false, admin = true, adminMode = true } = {}) {
  const state = { latePreview: null, duplicateImport: false }
  const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 })
  context.setDefaultTimeout(20_000)
  await context.addInitScript(({ adminMode }) => {
    localStorage.setItem("novareads_onboarding_done", "1")
    sessionStorage.setItem("tloque_boot_seen_v1", "1")
    localStorage.setItem("tloque_settings_v2", JSON.stringify({ visualQuality: "essential", reduceMotion: true, orbSounds: false, musicEnabled: false, language: "es", adminMode }))
  }, { adminMode })
  await context.route("**/*", async route => {
    const url = new URL(route.request().url())
    if (url.hostname !== "127.0.0.1") return route.abort()
    if (!url.pathname.startsWith("/api/")) return route.continue()
    let data = {}
    if (url.pathname === "/api/auth/me") data = { id: 99, email: "fixture@example.test", name: "Gutenberg QA", avatar: "", isAdmin: admin, capabilities: admin ? { manageCatalog: true, manageFrames: true, manageAudioCatalog: true, manageFinance: true, manageAdmins: true, runDiagnostics: true } : {}, persona: admin ? "admin" : "reader" }
    else if (url.pathname === "/api/books" || url.pathname === "/api/books/mine") data = []
    else if (url.pathname === "/api/admin/books/all") {
      data = url.searchParams.get("status") === "gutenberg-drafts" && admin && imports.length
        ? [{id:50, status:"draft", gutenbergId:2000, author:classicName, title:imports[0].overrideTitle}] : []
    }
    else if (url.pathname === "/api/gutenberg/catalog") {
      requests.push(Object.fromEntries(url.searchParams))
      if (failNext) { failNext = false; return route.fulfill({ status: 503, json: { message: "Gutenberg unavailable" } }) }
      const query = url.searchParams.get("q"), author = url.searchParams.get("author")
      const language = url.searchParams.get("lang"), page = Number(url.searchParams.get("page"))
      if (language === "fr") await new Promise(resolve => setTimeout(resolve, 350))
      const directId = Number(query?.match(/\/ebooks\/(\d+)$/)?.[1])
      const results = directId === 2001 ? [book(2001, "en")]
        : author ? [book(2000, "es")]
        : query === "vacío" && language !== "all" ? [] : page === 2 ? [book(2003, language)] : [book(2000, language), book(2001, language), book(2002, language)]
      data = { query, language, page, sort: url.searchParams.get("sort"), topic: url.searchParams.get("topic"), count: results.length ? 35 : 0,
        nextPage: page === 1 && results.length && !author && !directId ? 2 : null, previousPage: page === 2 ? 1 : null, results,
        cacheStatus: staleNext ? "stale" : "fresh", fetchedAt: Date.now() - (staleNext ? 180_000 : 0) }
      staleNext = false
    } else if (url.pathname.startsWith("/api/gutenberg/preview/")) {
      const id = Number(url.pathname.split("/").pop())
      if (state.latePreview?.id === id) {
        const pending = state.latePreview
        state.latePreview = null
        await pending.release
        return route.fulfill({ json: { existingBookId: 50, alreadyImported: true } }).catch(() => {})
      }
      data = preview(id)
    } else if (url.pathname === "/api/admin/gutenberg/import") {
      const input = route.request().postDataJSON(); imports.push(input)
      if (state.duplicateImport) return route.fulfill({ status: 409, json: { message: "Este libro ya está importado", existingBookId: 50, existingStatus: "draft" } })
      data = { book: { ...preview(input.gutenbergId), id: 50, status: input.status, title: input.overrideTitle } }
    } else if (url.pathname === "/api/books/50") data = { ...preview(2000), id: 50, title: imports.at(-1)?.overrideTitle || titles[2000], status: "draft", revision: 1, isClassic: true }
    else if (url.pathname === "/api/books/60") data = classicWork
    else if (url.pathname === "/api/authors/classic/" + encodeURIComponent(classicName)) data = {
      name: classicName, classicName, isClassicProfile: true, authorId: null, avatar: null,
      bio: "Perfil clásico de prueba.", books: [classicWork], nextCursor: null,
    }
    else if (url.pathname.includes("notifications")) data = { notifications: [], unread: 0 }
    else if (url.pathname === "/api/frames") data = { frames: [] }
    else if (url.pathname === "/api/sync/state") data = { library: [], progress: [], streak: null }
    return route.fulfill({ json: data })
  })
  const page = await context.newPage()
  page.on("pageerror", error => errors.push(error.message))
  return { context, page, state }
}
const open = async page => {
  await page.goto("http://127.0.0.1:4183/admin")
  await page.getByRole("button", { name: "Catálogo y Gutenberg" }).click()
  await page.getByRole("dialog", { name: "Explorar los clásicos" }).waitFor()
  await page.getByRole("button", { name: titles[2000], exact: true }).waitFor()
}

try {
  console.log("Gutenberg QA: desktop catalogue, filters and errors")
  const { context, page, state } = await setup()
  await open(page)
  assert.equal(requests[0].includeUnpublished, "true")
  assert.equal(requests[0].q, ""); assert.equal(requests[0].lang, "es")
  await screenshot(page, "catalog-desktop")
  await page.getByRole("button", { name: "Siguiente", exact: true }).click()
  await page.getByRole("button", { name: titles[2003], exact: true }).waitFor()
  assert.equal(requests.at(-1).page, "2")
  await page.getByLabel("Tema", { exact: true }).selectOption("adventure")
  await page.getByRole("button", { name: titles[2000], exact: true }).waitFor()
  assert.equal(requests.at(-1).page, "1"); assert.equal(requests.at(-1).topic, "adventure")
  await page.getByLabel("Idioma de la edición").selectOption("fr")
  await page.getByLabel("Idioma de la edición").selectOption("en")
  await page.getByRole("button", { name: titles[2000], exact: true }).waitFor()
  await page.waitForTimeout(400)
  assert.match(await page.getByRole("button", { name: titles[2000], exact: true }).innerText(), /English/i)
  const search = page.getByPlaceholder("Título, autor, número o enlace de Gutenberg")
  await search.fill("cervant quijtoe")
  await page.getByTestId("gb-flex").click()
  await page.getByRole("button", { name: titles[2000], exact:true }).waitFor()
  assert.equal(requests.at(-1).mode,"flexible")
  assert.equal(requests.at(-1).lang,"en")
  await page.getByTestId("gb-flex").click()
  await page.getByRole("button",{ name: titles[2000], exact:true }).waitFor()
  await search.fill("vacío"); await search.press("Enter")
  await page.getByText("No hay ediciones con estos filtros.", { exact: true }).waitFor()
  await page.getByRole("button", { name: "Buscar en todos los idiomas", exact: true }).click()
  await page.getByRole("button", { name: titles[2000], exact: true }).waitFor()
  assert.equal(requests.at(-1).lang, "all")
  staleNext = true
  await search.fill("guardado"); await search.press("Enter")
  await page.getByTestId("gutenberg-stale").waitFor()
  assert.ok(await page.getByRole("button", { name: titles[2000], exact: true }).isVisible())
  await page.getByRole("button", { name: "Reintentar", exact: true }).click()
  await page.getByTestId("gutenberg-stale").waitFor({ state: "hidden" })
  failNext = true
  await search.fill("fallo"); await search.press("Enter")
  await page.getByRole("alert").getByText(/No pudimos conectar/).waitFor()
  assert.equal(await page.getByText("No hay ediciones con estos filtros.", { exact: true }).count(), 0)
  await page.getByRole("button", { name: "Reintentar", exact: true }).click()
  await page.getByRole("button", { name: titles[2000], exact: true }).click()
  await page.getByTestId("gutenberg-sample").waitFor()
  assert.match(await page.getByTestId("gutenberg-sample").innerText(), /dedicatoria/)
  await page.getByTestId("gb-pin").click()
  assert.equal(await page.getByTestId("gb-pin").getAttribute("aria-pressed"), "true")
  await page.getByTestId("gb-chapter-search").fill("3")
  await page.getByRole("button",{name:/^3\. /}).click()
  assert.match(await page.getByTestId("gutenberg-sample").innerText(), /Sancho/)
  await page.getByLabel("capítulos", { exact: true }).selectOption("2")
  assert.match(await page.getByTestId("gutenberg-sample").innerText(), /Sancho/)
  console.log("Gutenberg QA: chapter preview and editorial import")
  await screenshot(page, "edition-desktop")
  await page.getByText("Edición lista para revisar", { exact: true }).click()
  await page.getByLabel("Título", { exact: true }).fill("Quijote · edición revisada")
  assert.equal(await page.getByLabel("Destino de la importación").count(), 0)
  await page.getByText(/Se importará como borrador/).waitFor()
  await page.getByRole("button", { name: "Guardar borrador", exact: true }).click()
  await page.waitForURL("**/editor?id=50&source=server&status=draft")
  assert.equal(imports[0].status, "draft"); assert.equal(imports[0].overrideTitle, "Quijote · edición revisada")
  await page.waitForFunction(() => document.body.textContent.includes("Quijote · edición revisada"))
  await page.setViewportSize({ width: 600, height: 1000 })
  await page.getByRole("button", { name: /Quijote · edición revisada/ }).click()
  const author = page.getByPlaceholder("Tu nombre", { exact: true })
  await author.waitFor()
  assert.equal(await author.inputValue(), "Miguel de Cervantes Saavedra")
  assert.equal(await author.isEditable(), false, "imported Gutenberg credit must stay read-only in the editor")
  console.log("Gutenberg QA: return to a curated draft from the administrator catalogue")
  await page.goto("http://127.0.0.1:4183/library?tab=catalog")
  await page.getByTestId("gb-edit-50").waitFor()
  await page.getByText("Todavía no hay clásicos publicados.", { exact: true }).waitFor()
  assert.equal(await page.getByText("No hay clásicos importados aún.", { exact: true }).count(), 0)
  assert.match(await page.getByTestId("gb-edit-50").innerText(), /Quijote · edición revisada/)
  assert.match(await page.getByTestId("gb-edit-50").innerText(), /#2000/)
  await page.getByTestId("gb-edit-50").click()
  await page.waitForURL("**/editor?id=50&source=server&status=draft")
  await page.getByTestId("editor-preview").waitFor()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await open(page)
  await page.getByRole("button", { name: titles[2000], exact: true }).click()
  state.duplicateImport = true
  await page.getByRole("button", { name: "Guardar borrador", exact: true }).click()
  await page.getByRole("alert").filter({ hasText: "Este libro ya está importado" }).waitFor()
  await page.getByRole("button", { name: "Ver edición importada", exact: true }).click()
  await page.waitForURL("**/editor?id=50&source=server&status=draft")
  await context.close()

  console.log("Gutenberg QA: reader entry, mobile samples and cancelled navigation")
  const mobile = await setup({ mobile: true, admin: false })
  await mobile.page.goto("http://127.0.0.1:4183/library?search=quijote")
  const explore = mobile.page.getByRole("button", { name: "Explorar los clásicos", exact: true })
  await explore.click()
  await mobile.page.getByRole("dialog", { name: "Explorar los clásicos" }).waitFor()
  await mobile.page.getByRole("button", { name: titles[2000], exact: true }).waitFor()
  assert.equal(requests.at(-1).q, "quijote")
  assert.equal(requests.at(-1).includeUnpublished, "false")
  await screenshot(mobile.page, "catalog-mobile")
  await mobile.page.getByRole("button", { name: titles[2000], exact: true }).click()
  await mobile.page.getByTestId("gutenberg-sample").waitFor()
  assert.equal(await mobile.page.getByPlaceholder("Título, autor, número o enlace de Gutenberg").isVisible(), false)
  assert.ok(await mobile.page.getByRole("button", { name: "Volver a resultados", exact: true }).isVisible())
  assert.equal(await mobile.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await screenshot(mobile.page, "edition-mobile")
  await mobile.page.getByRole("button", { name: "Más obras de " + classicName }).click()
  await mobile.page.getByRole("button", { name: titles[2000], exact: true }).waitFor()
  assert.equal(requests.at(-1).author, classicName)
  assert.equal(requests.at(-1).lang, "all")
  assert.equal(await mobile.page.getByRole("button", { name: titles[2001], exact: true }).count(), 0)
  await mobile.page.getByRole("button", { name: "Quitar filtro de autor" }).click()
  await mobile.page.getByRole("button", { name: titles[2001], exact: true }).waitFor()
  let releasePreview
  const release = new Promise(resolve => { releasePreview = resolve })
  mobile.state.latePreview = { id: 2001, release }
  const isDelayedPreview = request => new URL(request.url()).pathname === "/api/gutenberg/preview/2001"
  try {
    await Promise.all([
      mobile.page.waitForRequest(isDelayedPreview),
      mobile.page.getByRole("button", { name: titles[2001], exact: true }).click(),
    ])
    await Promise.all([
      mobile.page.waitForEvent("requestfailed", { predicate: isDelayedPreview }),
      mobile.page.getByRole("button", { name: "Volver a resultados", exact: true }).click(),
    ])
  } finally { releasePreview() }
  assert.ok(mobile.page.url().includes("/library?search=quijote"), "a late preview cannot navigate after going back")
  assert.ok(await mobile.page.getByRole("dialog", { name: "Explorar los clásicos" }).isVisible())
  await mobile.page.getByRole("button", { name: titles[2001], exact: true }).click()
  await mobile.page.getByTestId("gutenberg-sample").waitFor()
  await mobile.page.getByText(/La edición completa estará disponible en Tloque/).waitFor()
  assert.equal(await mobile.page.getByRole("button", { name: "Guardar en biblioteca", exact: true }).count(), 0)
  assert.equal(await mobile.page.getByRole("button", { name: "Guardar borrador", exact: true }).count(), 0)
  assert.equal(await mobile.page.evaluate(() => localStorage.getItem("tloque.account.v1:99:local:novareads_saved")), null)
  assert.ok(!mobile.page.url().includes("/book/gutenberg-2001"))
  await mobile.page.keyboard.press("Escape")
  await mobile.page.getByRole("dialog", { name: "Explorar los clásicos" }).waitFor({ state: "hidden" })
  await mobile.page.waitForFunction(button => document.activeElement === button, await explore.elementHandle())

  console.log("Gutenberg QA: classic profile and direct edition links")
  await mobile.page.goto("http://127.0.0.1:4183/book/60")
  await mobile.page.getByRole("button", { name: /Miguel de Cervantes Saavedra/ }).click()
  await mobile.page.getByRole("heading", { name: classicName, exact: true }).waitFor()
  await mobile.page.getByText("1547–1616", { exact: true }).waitFor()
  assert.equal(await mobile.page.getByRole("link", { name: "Español · Gutenberg #2000" }).getAttribute("href"), "https://www.gutenberg.org/ebooks/2000")
  await screenshot(mobile.page, "classic-author-mobile")
  await mobile.page.getByRole("button", { name: "Más ediciones en Gutenberg" }).click()
  await mobile.page.getByRole("button", { name: titles[2000], exact: true }).waitFor()
  assert.equal(requests.at(-1).author, classicName)
  assert.equal(requests.at(-1).lang, "all")
  await mobile.page.getByLabel("Idioma de la edición").selectOption("es")
  const directSearch = mobile.page.getByPlaceholder("Título, autor, número o enlace de Gutenberg")
  await directSearch.fill("https://www.gutenberg.org/ebooks/2001")
  await directSearch.press("Enter")
  await mobile.page.getByRole("button", { name: titles[2001], exact: true }).waitFor()
  assert.equal(requests.at(-1).lang, "all")
  assert.equal(requests.at(-1).author, "")
  await mobile.context.close()

  console.log("Gutenberg QA: administrator browsing in reader mode")
  const readerMode = await setup({ adminMode: false })
  await readerMode.page.goto("http://127.0.0.1:4183/library")
  await readerMode.page.getByRole("button", { name: "Explorar los clásicos", exact: true }).click()
  await readerMode.page.getByRole("button", { name: titles[2000], exact: true }).click()
  await readerMode.page.getByTestId("gutenberg-sample").waitFor()
  assert.equal(requests.at(-1).includeUnpublished, "false")
  assert.equal(await readerMode.page.getByRole("button", { name: "Guardar borrador", exact: true }).count(), 0)
  await readerMode.context.close()
  assert.deepEqual(errors, [])
  console.log("Gutenberg browser QA passed")
} finally { await browser.close(); await vite.close() }
