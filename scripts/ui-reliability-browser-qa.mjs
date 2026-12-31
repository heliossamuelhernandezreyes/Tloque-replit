import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir } from "node:fs/promises"
import { resolve } from "node:path"
import { createServer } from "vite"
import { DEFAULT_PRICES } from "../shared/pricing.ts"
import { legalDocuments } from "../shared/legal.ts"

if (process.env.CI !== "true") throw new Error("Use isolated CI fixtures")
const { chromium } = createRequire(import.meta.url)("playwright")
const output = resolve(".tloque_cache/ui-reliability")
await mkdir(output, { recursive: true })
const vite = await createServer({ server: { host: "127.0.0.1", port: 4188, strictPort: true }, logLevel: "error" })
await vite.listen()
const browser = await chromium.launch({ headless: true })
const origin = "http://127.0.0.1:4188"
const user = { id: 599, email: "ui@fixture.test", name: "Titular de prueba", avatar: "", banner: "", bio: "", socialLinks: {}, frame: "", roles: { reader: true, author: true, admin: false }, capabilities: { createBooks: true, manageOwnBooks: true }, persona: "author", isAdmin: false, subscription: { plan: "reader", status: "active", expiresAt: null } }
const chapter = "Un párrafo para verificar la lectura y conservar lo escrito. ".repeat(35)
const work = { id: 123, title: "Obra de prueba", author: user.name, authorId: user.id, status: "published", revision: 1, genre: "fantasia", type: "book", coverUrl: "", synopsis: "Una obra para probar navegación y escritura.", chapterCount: 2, chapters: [{ title: "Uno", content: chapter }, { title: "Dos", content: chapter }], updatedAt: "2026-11-01T12:00:00Z" }
const publicAuthor = { name: "Autora 50% / Firma", authorId: 600, avatar: null, bio: "Un perfil con obras de varios géneros." }
const firstWork = { ...work, id: 601, title: "La obra más reciente", author: publicAuthor.name, authorId: 600, genre: "Ciencia ficción" }
const olderWork = { ...firstWork, id: 602, title: "Una obra anterior" }
const errors = []
async function setup() {
  const state = { newDrafts: 0, published: [], catalogRequests: 0, readWork: work, signedIn: true, failDelete: false, failInbox: false, catalogError: 0, bookDelay: 0, order: "pending", searches: [], cloud: [], claims: [], oauth: [], showCards: false, cardBuys: [], walletStatus: "pending", walletBuys: [], profilePages: [], privateProfileRequests: [] }
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "es-MX", isMobile: true, hasTouch: true })
  context.setDefaultTimeout(20_000)
  await context.addInitScript(() => {
    localStorage.setItem("novareads_onboarding_done", "1")
    sessionStorage.setItem("tloque_boot_seen_v1", "1")
    localStorage.setItem("tloque_settings_v2", JSON.stringify({ visualQuality: "essential", reduceMotion: true, orbSounds: false, musicEnabled: false, language: "es" }))
  })
  await context.route("**/*", async route => {
    const url = new URL(route.request().url()), method = route.request().method()
    if (url.origin !== origin) return route.abort()
    if (!url.pathname.startsWith("/api/")) return route.continue()
    let data = {}
    if (url.pathname === "/api/auth/me") data = state.signedIn ? user : null
    else if (url.pathname === "/api/auth/google") {
      state.oauth.push(url.searchParams.get("returnTo")); state.signedIn = true
      assert.ok(!url.href.includes("ABCD-EFGH"), "claim key must never reach OAuth URL")
      return route.fulfill({ status: 302, headers: { location: url.searchParams.get("returnTo") || "/" } })
    } else if (url.pathname === "/api/books") {
      state.catalogRequests++
      const query = url.searchParams.get("search"); if (query) state.searches.push(query)
      if (state.catalogError) return route.fulfill({ status: state.catalogError, json: { message: "Catálogo de prueba no disponible" } })
      data = query ? [{ ...work, id: query === "alpha" ? 456 : 789, authorId: 600, title: query === "alpha" ? "Alpha" : "Beta" }] : [work]
    } else if (url.pathname === "/api/authors/id/600") data = { ...publicAuthor, books: [firstWork], nextCursor: firstWork.id }
    else if (url.pathname === "/api/authors/id/600/books") {
      state.profilePages.push(Object.fromEntries(url.searchParams))
      const match = url.searchParams.get("q")
      data = { books: !match || match === "obra anterior" ? [olderWork] : [], nextCursor: null }
    } else if (url.pathname === "/api/authors/id/599") data = { ...user, authorId: user.id, books: [work], nextCursor: null }
    else if (url.pathname === "/api/authors/classic/" + encodeURIComponent(publicAuthor.name)) data = {
      name: publicAuthor.name, classicName: publicAuthor.name, isClassicProfile: true, authorId: null,
      avatar: null, books: [], nextCursor: null,
    }
    else if (url.pathname === "/api/author/stats") {
      state.privateProfileRequests.push(url.pathname)
      data = { totalHearts: 7, totalSupports: 1, totalReaders: 4, perBook: [{ id: work.id }] }
    } else if (url.pathname === "/api/payouts/mine") {
      state.privateProfileRequests.push(url.pathname)
      data = { enabled: false, availableCents: 0, heldCents: 0, payouts: [] }
    }
    else if (url.pathname === "/api/books/mine") data = state.ownWorks ?? [work]
    else if (url.pathname === "/api/books/drafts" && method === "POST") {
      state.newDrafts++
      data = { ...work, ...route.request().postDataJSON().data, id:123, status:"draft", revision:1 }
    } else if (url.pathname === "/api/books/123" && method === "PUT") {
      const payload = route.request().postDataJSON()
      state.published.push(payload)
      data = state.readWork = { ...work, ...payload, id:123, revision:2, status:"published" }
    } else if (url.pathname === "/api/books/123/draft") {
      if (method === "PUT") { const payload = route.request().postDataJSON(); state.cloud.push(payload.data); data = { draft: { draftRevision: state.cloud.length } } }
      else data = { draft: null }
    } else if (url.pathname === "/api/books/456") {
      data = { ...work, id: 456, title: "Otro libro", chapters: [{ title: "Primero", content: chapter }, { title: "Segundo", content: "OTRA LECTURA. " + chapter }] }
    } else if (url.pathname === "/api/books/123") {
      if (method === "DELETE") return route.fulfill({ status: state.failDelete ? 500 : 204, ...(state.failDelete ? { json: { message: "Fallo de prueba" } } : {}) })
      if (state.bookDelay) await new Promise(r => setTimeout(r, state.bookDelay))
      data = state.readWork
    } else if (url.pathname.endsWith("/comments")) data = { commentsEnabled: true, canModerate: false, comments: [] }
    else if (url.pathname === "/api/books/123/audio") data = { assignments: [] }
    else if (url.pathname.includes("/experience/")) data = { profile: null, musicBrain: null, audioLayers: [] }
    else if (url.pathname.includes("/audiobook/")) data = { status: "unavailable" }
    else if (url.pathname === "/api/notifications") {
      if (state.failInbox) return route.fulfill({ status: 503, json: { message: "Prueba sin conexión" } })
      data = { notifications: [], unread: 0 }
    } else if (url.pathname === "/api/author/editions") data = { editions: [], summary: { total: 0, available: 0, sold: 0, returned: 0, digitalClaimed: 0 } }
    else if (url.pathname === "/api/frames") data = { frames: [] }
    else if (url.pathname === "/api/cards/owned") data = { cards: [] }
    else if (url.pathname === "/api/tokens/mine") data = { tokens: [] }
    else if (url.pathname === "/api/tokens/unlocked") data = { bookIds: [] }
    else if (url.pathname === "/api/payments/config") data = { enabled: false, beta: false, prices: DEFAULT_PRICES, offers: { support: null, sale: null } }
    else if (url.pathname === "/api/legal/documents") data = { hash: "a".repeat(64), publicationReady: true, documents: legalDocuments({ name: "Operador simulado", address: "Domicilio simulado", privacyEmail: "qa@fixture.test", phone: "8180000000" }) }
    else if (url.pathname === "/api/wallet") data = { tinta: state.cardBuys.length ? 15 : 20, papel: 0 }
    else if (url.pathname === "/api/wallet/packs") data = { enabled: true, beta: false, commerceVersion: "fixture-commerce", packs: [{ id: "gota", tinta: 10, cents: 3000, label: "Gota", recommended: true }] }
    else if (url.pathname === "/api/wallet/orders/17") data = { id: 17, status: state.walletStatus, units: 10, packId: "gota", commerceVersion: "fixture-commerce", purchaseKey: "previous-fixture-key" }
    else if (url.pathname === "/api/wallet/orders/lookup") {
      if (route.request().headers()["idempotency-key"] !== "previous-fixture-key") return route.fulfill({ status: 404, json: { message: "No pending fixture order" } })
      data = { id: 17, status: state.walletStatus, units: 10, packId: "gota", commerceVersion: "fixture-commerce", purchaseKey: "previous-fixture-key" }
    }
    else if (url.pathname === "/api/wallet/buy") {
      state.walletBuys.push({ key: route.request().headers()["idempotency-key"], body: route.request().postDataJSON() })
      data = { mode: "free_beta", credited: 10, orderId: 100 + state.walletBuys.length }
    }
    else if (url.pathname === "/api/books/123/cards") data = { cards: state.showCards ? [{ id: 55, bookId: 123, name: "Carta auditada", rarity: "common", unlock: "tinta", priceTinta: 5, owned: !!state.cardBuys.length, isSaga: false, position: 0, fx: { layers: { back: "", mid: "", front: "" } } }] : [] }
    else if (url.pathname === "/api/cards/55/quote") data = { hash: "b".repeat(64), documentHash: "a".repeat(64), canPay: true, bookTitle: work.title, economics: { units: 5, authorCents: 500, platformCents: 500 }, documents: [] }
    else if (url.pathname === "/api/cards/55/buy") {
      state.cardBuys.push(route.request().postDataJSON()); data = { ok: true, cardId: 55, editionId: 1 }
    }
    else if (url.pathname === "/api/tokens/orders/7") data = { id: 7, bookId: 123, status: state.order, tokenId: state.order === "paid" ? 77 : null }
    else if (url.pathname === "/api/tokens/orders/999") return route.fulfill({ status: 404, json: { message: "Orden no disponible" } })
    else if (url.pathname === "/api/claim/TLQ-FIXTURE") {
      if (method === "POST") { state.claims.push(route.request().postDataJSON()); data = { ok: true } }
      else data = { folio: "TLQ-FIXTURE", status: "free", kind: "sale", bookId: 123, title: work.title, author: user.name, coverUrl: "" }
    } else if (url.pathname === "/api/sync/state") data = { library: [], progress: [], streak: null }
    else if (url.pathname.includes("/cards")) data = { cards: [] }
    else return route.fulfill({ status: 404, json: { message: "Endpoint no incluido en esta prueba" } })
    return route.fulfill({ json: data })
  })
  const page = await context.newPage()
  page.on("pageerror", error => { errors.push(error.message); console.error("App runtime:", error.stack || error.message) })
  page.on("console", message => {
    if (message.type() === "error" && message.text().includes("Tloque no pudo renderizar")) {
      errors.push(message.text()); console.error("App boundary:", message.text())
    }
  })
  return { page, context, state }
}
const navigate = (page, path) => page.evaluate(path => { history.pushState(null, "", path); dispatchEvent(new PopStateEvent("popstate")) }, path)
const draft = page => page.evaluate(async () => (await import("/src/lib/editor-drafts.ts")).loadDurableEditorDraft(123))
const failures = []
async function scenario(name, run) {
  console.log("UI reliability:", name)
  try { await run() } catch (error) {
    failures.push(error)
    for (const [index, page] of browser.contexts().flatMap(context => context.pages()).entries()) {
      await page.screenshot({ path: resolve(output, `failure-${failures.length}-${index}.png`) }).catch(() => {})
      console.error("Failure screen:", (await page.locator("body").innerText().catch(() => "")).slice(0, 2000))
    }
    console.error(error)
  } finally { for (const context of browser.contexts()) await context.close() }
}
try {
  await scenario("OAuth destination and claim secret", async () => {
  const login = await setup(); login.state.signedIn = false
  await login.page.goto(origin + "/claim/TLQ-FIXTURE#key=ABCD-EFGH")
  await login.page.getByRole("button", { name: "Continuar con Google", exact: true }).click()
  await login.page.waitForURL("**/claim/TLQ-FIXTURE")
  await login.page.locator("input").waitFor()
  assert.equal(await login.page.locator("input").inputValue(), "ABCD-EFGH")
  assert.deepEqual(login.state.oauth, ["/claim/TLQ-FIXTURE"])
  assert.equal(await login.page.evaluate(() => sessionStorage.getItem("tloque_login_return_v1")), null)
  await login.context.close()
  })

  await scenario("immediate editor exit and SPA Back retain the manuscript", async () => {
  const editor = await setup()
  await editor.page.goto(origin + "/library")
  await editor.page.getByRole("heading", { name: user.name, exact: true }).waitFor()
  await navigate(editor.page, "/editor?id=123&source=server&status=published")
  const manuscript = editor.page.getByRole("textbox", { name: /Escribe aquí tu historia/ })
  await manuscript.waitFor(); await editor.page.waitForFunction(text => document.querySelector('textarea[aria-label]')?.value === text, chapter)
  const first = chapter + " ÚLTIMA FRASE ANTES DE VOLVER"
  await manuscript.fill(first)
  await editor.page.getByRole("button", { name: "Volver a la biblioteca", exact: true }).click()
  await editor.page.waitForURL("**/library")
  assert.equal((await draft(editor.page)).value.chapters[0].content, first)
  editor.page.once("dialog", dialog => dialog.accept())
  await navigate(editor.page, "/editor?id=123&source=server&status=published")
  await manuscript.waitFor()
  const second = first + " CAMBIO ANTES DE ATRÁS"
  await manuscript.fill(second)
  await editor.page.goBack()
  await editor.page.waitForURL("**/library")
  await assert.doesNotReject(async () => {
    await editor.page.waitForFunction(async text => (await (await import("/src/lib/editor-drafts.ts")).loadDurableEditorDraft(123))?.value.chapters[0].content === text, second)
  })
  await editor.context.close()
  })

  await scenario("consecutive searches, failed Inbox and visible navigation", async () => {
  const search = await setup()
  await search.page.goto(origin + "/library?search=alpha")
  await search.page.getByRole("heading", { name: '"alpha"', exact: true }).waitFor()
  await navigate(search.page, "/library?search=beta")
  await search.page.getByRole("heading", { name: '"beta"', exact: true }).waitFor()
  await search.page.getByRole("heading", { name: "Beta", exact: true }).waitFor()
  assert.ok(search.state.searches.includes("beta"))
  await search.page.getByRole("button", { name: "Buscar", exact: true }).click()
  await search.page.locator('input[placeholder]').waitFor()
  await search.page.keyboard.press("Escape")
  search.state.failInbox = true
  // Reload to exercise a failed request instead of the header's fresh notification cache.
  await search.page.goto(origin + "/inbox")
  await search.page.getByRole("alert").waitFor()
  await search.page.getByRole("button", { name: "Reintentar", exact: true }).waitFor()
  await search.context.close()
  })

  await scenario("cold reader scrolling and reading settings", async () => {
  const reader = await setup(); reader.state.bookDelay = 600
  await reader.page.goto(origin + "/read/123/1")
  const scroll = reader.page.getByTestId("reader-scroll")
  await scroll.waitFor()
  await scroll.evaluate(el => { el.scrollTop = el.scrollHeight * .35; el.dispatchEvent(new Event("scroll", { bubbles: true })) })
  await reader.page.waitForFunction(() => parseFloat(document.querySelector('[data-testid="reader-progress"]')?.style.width || "0") > 10)
  await scroll.evaluate(el => { el.scrollTop = 0; el.dispatchEvent(new Event("scroll", { bubbles: true })) })
  await reader.page.getByRole("button", { name: "Lectura", exact: true }).click()
  await reader.page.getByRole("dialog").getByRole("button", { name: "Grande", exact: true }).click()
  await reader.page.keyboard.press("Escape")
  // Radix restores focus in its unmount cleanup, after Escape has been handled.
  await reader.page.waitForFunction(() => document.activeElement?.getAttribute("aria-label") === "Lectura")
  await reader.page.screenshot({ path: resolve(output, "reader-mobile.png") })
  await reader.context.close()
  })

  await scenario("local music on an undirected book, pause, palette, chapter and stop", async () => {
    const { page } = await setup()
    await page.setViewportSize({ width: 320, height: 640 })
    // Observe the real destination without replacing any source or clock.
    await page.addInitScript(() => {
      const connect = AudioNode.prototype.connect
      window.readerOutputs = []
      AudioNode.prototype.connect = function (destination, ...args) {
        const result = connect.call(this, destination, ...args)
        if (destination === this.context.destination && this.context instanceof AudioContext) {
          const analyser = this.context.createAnalyser()
          connect.call(this, analyser)
          window.readerOutputs.push(analyser)
        }
        return result
      }
    })
    const resources = []
    page.on("request", r => resources.push(new URL(r.url()).pathname))
    await page.goto(origin + "/read/123/1")
    const audio = page.getByTestId("reader-audio")
    const panel = page.getByTestId("live-reader")
    const playing = chapter => page.locator(`[data-testid="live-reader"][data-state="playing"][data-engine="synth"][data-chapter="${chapter}"]`).waitFor()
    await audio.click()
    await panel.waitFor()
    assert.equal(await panel.getAttribute("data-state"), "idle")
    assert.ok(await panel.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await page.getByTestId("live-piano").click()
    await playing(0)
    await page.waitForFunction(() => window.readerOutputs.some(analyser => {
      const samples = new Float32Array(analyser.fftSize)
      analyser.getFloatTimeDomainData(samples)
      return samples.some(value => Math.abs(value) > 0.0001)
    }))
    const volume = page.getByRole("slider", { name: "Volumen" })
    const volumeBox = await volume.boundingBox()
    assert.ok(volumeBox && volumeBox.height >= 44)
    const y = volumeBox.y + volumeBox.height * 0.5
    await page.mouse.move(volumeBox.x + volumeBox.width * 0.35, y)
    await page.mouse.down()
    await page.mouse.move(volumeBox.x + volumeBox.width * 0.65, y, { steps: 5 })
    await page.mouse.up()
    assert.ok(Number(await volume.inputValue()) >= 0.55)
    assert.ok(await panel.isVisible())
    assert.ok(await page.getByRole("dialog").evaluate(el =>
      Number(getComputedStyle(el).zIndex) > Number(getComputedStyle(document.querySelector(".tq-read-foot")).zIndex)
    ))
    await page.getByTestId("live-play").click()
    await page.locator('[data-testid="live-reader"][data-state="paused"]').waitFor()
    await page.getByTestId("live-play").click()
    await playing(0)
    await page.getByTestId("live-strings").click()
    await page.waitForFunction(() => window.readerOutputs.length >= 2)
    await playing(0)
    await page.keyboard.press("Escape")
    await panel.waitFor({ state: "hidden" })
    await page.getByTestId("reader-chapter").selectOption("1")
    await page.waitForURL("**/read/123/2")
    await audio.focus()
    await audio.click()
    await playing(1)
    await page.getByTestId("music-off").click()
    await page.locator('[data-testid="reader-audio"][data-state="idle"]').waitFor()
    await page.waitForFunction(() => window.readerOutputs.every(a => a.context.state === "closed"))
    assert.deepEqual(resources.filter(p => /sample-packs|soundfonts|\\.(mp3|wav|ogg|flac|m4a)$/i.test(p)), [])
    await page.reload()
    await audio.click()
    assert.equal(await panel.getAttribute("data-state"), "idle")
  })

  await scenario("narrow reader, 160 chapters, delayed recommendations", async () => {
    const { page, context, state } = await setup()
    await page.setViewportSize({ width: 320, height: 640 })
    const chapters = Array.from({ length: 160 }, (_, i) => ({
      title: i === 0 ? "Título".repeat(16) : `Parte ${i + 1}`,
      content: i === 0 ? "Párrafo de prueba.\n\n".repeat(2000) : `Sección ${i + 1}. ${chapter.repeat(2)}`,
    }))
    state.readWork = { ...work, chapters, chapterCount: chapters.length }
    const loaded = []
    page.on("request", request => loaded.push(new URL(request.url()).pathname))
    await page.goto(origin + "/read/123/1")
    const scroll = page.getByTestId("reader-scroll")
    const chooser = page.getByTestId("reader-chapter")
    await chooser.waitFor()
    assert.equal(await chooser.locator("option").count(), 160)
    assert.equal(await page.locator("[data-tloque-paragraph]").count(), 2000)
    assert.equal(await scroll.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
    assert.ok((await chooser.boundingBox()).height >= 44)
    assert.equal(state.catalogRequests, 0)
    assert.ok(!loaded.some(p => p.includes("/api/audio/ui-manifest") || p.includes("/HybridMusicEngine") || p.endsWith("/comments")))
    await chooser.scrollIntoViewIfNeeded()
    // A fresh jump must reset progress even if the previous article is still leaving.
    await chooser.selectOption("159")
    await page.getByText(/^Sección 160\./).first().waitFor()
    await page.waitForFunction(() => location.pathname === "/read/123/160" &&
      document.querySelector('[data-testid="reader-scroll"]').scrollTop === 0 &&
      document.querySelector('[data-testid="reader-progress"]').style.width === "0%")
    assert.equal(state.catalogRequests, 0)
    const comments = page.waitForRequest(req => new URL(req.url()).pathname.endsWith("/comments") && new URL(req.url()).searchParams.get("chapter") === "159")
    const catalog = page.waitForRequest(req => new URL(req.url()).pathname === "/api/books")
    await chooser.scrollIntoViewIfNeeded()
    await Promise.all([catalog, comments])
    assert.equal(await scroll.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
    await page.screenshot({ path: resolve(output, "reader-narrow.png") })
    await chooser.selectOption("0")
    await page.locator('[data-chapter-key="123:0"] [data-tloque-paragraph]').first().waitFor()
    await page.waitForFunction(() => location.pathname === "/read/123/1")
    await context.close()
  })

  await scenario("V19 bookmark, reflow, reload and independent right orb / title resume", async () => {
    const { page, context, state } = await setup()
    state.readWork = { ...work, chapters: [
      { title: "La noche", content: Array.from({ length: 140 }, (_, i) => `Pasaje ${i}. ${chapter.slice(0, 145)}`).join("\n\n") },
      { title: "El último jardín", content: chapter.repeat(2) },
    ] }
    const scroll = page.getByTestId("reader-scroll")
    const index = page.getByTestId("reader-index")
    const mark = page.getByTestId("reader-mark")
    const prism = page.getByTestId("orb-right")
    const atPassage = () => page.waitForFunction(() => {
      const root = document.querySelector('[data-testid="reader-scroll"]')
      const p = root?.querySelector('[data-tloque-paragraph="79"]')
      if (!p || !root) return false
      const y = root.getBoundingClientRect().top + 108
      return p.getBoundingClientRect().top <= y + 1 && p.getBoundingClientRect().bottom > y
    })
    await page.goto(origin + "/read/456/2")
    await page.getByText(/^OTRA LECTURA/).first().waitFor()
    await navigate(page, "/read/123/1")
    await page.locator('[data-tloque-paragraph="79"]').waitFor()
    await scroll.evaluate(root => {
      const p = root.querySelector('[data-tloque-paragraph="79"]')
      root.scrollTop += p.getBoundingClientRect().top - root.getBoundingClientRect().top - 95
    })
    await atPassage()
    await mark.click()
    assert.equal(await mark.getAttribute("aria-pressed"), "true")
    const progressAtMark = await page.getByTestId("reader-percent").innerText()
    await index.click()
    const dialog = page.getByRole("dialog")
    await dialog.getByRole("searchbox").fill("ultimo jardin")
    await dialog.getByRole("button", { name: /último jardín/i }).click()
    await page.waitForURL("**/read/123/2")
    await index.click()
    await page.getByTestId("reader-marks").click()
    const savedMark = page.getByTestId("reader-jump-mark")
    assert.equal((await savedMark.innerText()).match(/\d+%/)?.[0], progressAtMark)
    await savedMark.click()
    await atPassage()
    await page.reload()
    await atPassage()
    await page.getByRole("button", { name: "Lectura", exact: true }).click()
    await dialog.getByRole("button", { name: "Inter", exact: true }).click()
    await dialog.getByRole("button", { name: "Grande", exact: true }).click()
    await page.keyboard.press("Escape")
    await atPassage()
    await page.screenshot({ path: resolve(output, "reader-bookmark.png") })
    // A synopsis never becomes the last reading until the reader opens it.
    await navigate(page, "/book/456")
    await page.getByTestId("book-resume").waitFor()
    await prism.waitFor()
    const visited = []
    page.on("framenavigated", frame => { if (frame === page.mainFrame()) visited.push(new URL(frame.url()).pathname) })
    await prism.dblclick({ delay: 35 })
    await atPassage()
    assert.equal(visited.includes("/"), false, "double click must not trigger the single-tap route")
    await navigate(page, "/book/456")
    assert.match(await page.getByTestId("book-resume").innerText(), /retomar/i)
    assert.equal(await prism.getAttribute("aria-pressed"), "false")
    await page.getByTestId("book-resume").click()
    await page.getByText(/^OTRA LECTURA/).first().waitFor()
    assert.equal(new URL(page.url()).pathname, "/read/456/2")
    await navigate(page, "/book/123")
    assert.match(await page.getByTestId("book-resume").innerText(), /retomar/i)
    await prism.waitFor()
    const rect = await prism.boundingBox()
    for (let i = 0; i < 2; i++) await page.touchscreen.tap(rect.x + rect.width / 2, rect.y + rect.height / 2)
    await page.getByText(/^OTRA LECTURA/).first().waitFor()
    assert.equal(new URL(page.url()).pathname, "/read/456/2")
    await navigate(page, "/book/123")
    await page.getByTestId("book-resume").click()
    await atPassage()
    await mark.click()
    assert.equal(await mark.getAttribute("aria-pressed"), "false")
    await context.close()
  })

  await scenario("right orb single tap, hold and no previous reading", async () => {
    const { page, context } = await setup()
    await page.goto(origin + "/book/123")
    const orb = page.getByTestId("orb-right")
    await orb.dblclick()
    await page.getByText(/Todavía no has empezado una lectura/).first().waitFor()
    assert.equal(new URL(page.url()).pathname, "/book/123")
    assert.equal(await orb.getAttribute("aria-pressed"), "false")
    await orb.tap()
    await page.waitForURL(origin + "/")
    await page.waitForFunction(() => document.querySelector('[data-testid="orb-right"]')?.getAttribute("aria-pressed") === "true")
    const box = await orb.boundingBox()
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    try { await page.getByRole("dialog", { name: /Tu Pulso/i }).waitFor() }
    finally { await page.mouse.up() }
    await page.keyboard.press("Escape")
    assert.equal(await orb.getAttribute("aria-pressed"), "true")
    await context.close()
  })

  await scenario("V20 Pulse is read only, opens existing marks and starts a new story", async () => {
    const {page, context} = await setup()
    async function pulse() {
      const orb = page.getByTestId("orb-right")
      await orb.waitFor()
      const rect = await orb.boundingBox()
      await page.mouse.move(rect.x+rect.width/2, rect.y+rect.height/2)
      await page.mouse.down()
      try {await page.getByTestId("pulse-days").waitFor()} finally {await page.mouse.up()}
    }
    await page.goto(origin + "/book/123")
    await pulse()
    assert.match(await page.getByTestId("pulse-days").innerText(), /^0 /)
    await page.keyboard.press("Escape")
    await navigate(page,"/read/123/1")
    await page.getByTestId("reader-mark").click()
    await page.getByRole("button",{name:"Volver a la sinopsis"}).click()
    await pulse()
    assert.match(await page.getByTestId("pulse-days").innerText(), /^1 /)
    await page.screenshot({path:resolve(output,"pulse-activity.png")})
    await page.getByTestId("pulse-marks-123").click()
    await page.getByTestId("reader-jump-mark").waitFor()
    await page.keyboard.press("Escape")
    await page.getByRole("button",{name:"Volver a la sinopsis"}).click()
    await pulse()
    await page.getByTestId("pulse-write").click()
    assert.equal(await page.getByTestId("gb-drafts").count(),0, "no admin Gutenberg controls on an author account")
    await page.getByRole("button",{name:"Nuevo cuento",exact:true}).click()
    await page.waitForURL("**/editor?type=story")
    await page.getByTestId("editor-preview").waitFor()
    assert.equal(await page.getByTestId("editor-split").count(),0)
    await context.close()
  })

  await scenario("V20 private library draft opens the editor and preserves the last read", async () => {
    const { page, context, state } = await setup()
    state.readWork = { ...work, title: "Mi borrador privado", status: "draft" }
    state.ownWorks = [state.readWork]
    await page.goto(origin + "/library?tab=drafts")
    const cover = page.locator('a[aria-label="Mi borrador privado"]')
    await cover.waitFor()
    assert.equal(await cover.getAttribute("href"), "/editor?id=123&status=draft")
    await cover.tap()
    await page.waitForURL("**/editor?id=123&status=draft")
    await page.getByTestId("editor-preview").click()
    await page.getByTestId("ms-proof").waitFor()
    assert.equal(await page.evaluate(async()=> (await import("/src/lib/account-context.ts")).accountStorage.getItem("lastReading")), null)
    await context.close()
  })

  await scenario("V20 create, import TXT, edit, preview privately, publish with consent and read", async () => {
    const {page, context, state} = await setup()
    await page.goto(origin+"/editor")
    await page.getByPlaceholder("El nombre de tu historia",{exact:true}).fill("El faro de prueba")
    await page.getByPlaceholder(/De qué trata tu historia/).fill("Un faro junto al mar.")
    await page.getByTestId("editor-import").click()
    await page.getByLabel("Elegir archivo TXT").setInputFiles({name:"Faro.txt",mimeType:"text/plain",
      buffer:Buffer.from("Capítulo I\nSobre el acantilado.\n\nCapítulo II\nLa lámpara se encendió.")})
    await page.getByTestId("ms-apply").click()
    const input = page.getByRole("textbox",{name:/Escribe aquí tu historia/})
    await page.waitForFunction(()=> document.querySelector("textarea[aria-label]")?.value === "Sobre el acantilado.")
    await input.fill("Una luz en el acantilado.")
    await page.getByTestId("editor-organize").click()
    await page.getByRole("spinbutton").fill("2")
    await page.getByTestId("ms-move").click()
    await page.getByTestId("editor-preview").click()
    await page.getByTestId("ms-proof").getByText("Una luz en el acantilado.").waitFor()
    assert.equal(await page.evaluate(async()=> (await import("/src/lib/account-context.ts")).accountStorage.getItem("lastReading")), null)
    await page.screenshot({path:resolve(output,"manuscript-proof.png")})
    await page.keyboard.press("Escape")
    await page.getByRole("button",{name:"Guardar borrador",exact:true}).click()
    await page.waitForFunction(()=>document.querySelector('[data-testid="editor-save-state"]')?.textContent.includes("Sincronizado"))
    await page.getByRole("button",{name:"Publicar obra",exact:true}).click()
    await page.getByTestId("ms-permissions").click()
    const confirm = page.getByRole("button",{name:"Confirmar y publicar esta versión"})
    assert.equal(await confirm.isDisabled(), true)
    assert.equal(state.published.length,0)
    const checks = page.getByRole("dialog").getByRole("checkbox")
    for(let i=9;i<12;i++) await checks.nth(i).check()
    await confirm.click()
    await page.waitForURL("**/book/123")
    assert.equal(state.newDrafts,1)
    assert.equal(state.published.length,1)
    assert.equal(state.published[0].expectedRevision,1)
    assert.ok(state.published[0].legalAcceptance)
    assert.deepEqual(state.published[0].chapters.map(ch=>ch.content), ["La lámpara se encendió.","Una luz en el acantilado."])
    await page.getByTestId("book-resume").click()
    await page.getByText("La lámpara se encendió.",{exact:true}).first().waitFor()
    assert.equal(new URL(page.url()).pathname,"/read/123/1")
    await context.close()
  })

  await scenario("order confirmation follows server state", async () => {
  const checkout = await setup()
  await checkout.page.goto(origin + "/book/123?paid=7")
  await checkout.page.getByRole("status").filter({ hasText: /verificando el pago/ }).waitFor()
  assert.equal(await checkout.page.getByText("Pago confirmado. Tu edición está disponible.", { exact: true }).count(), 0)
  checkout.state.order = "paid"
  await checkout.page.getByText("Pago confirmado. Tu edición está disponible.", { exact: true }).waitFor()
  await checkout.page.goto(origin + "/book/123?paid=999")
  await checkout.page.getByRole("alert").waitFor()
  assert.equal(await checkout.page.getByText("Pago confirmado. Tu edición está disponible.", { exact: true }).count(), 0)
  await checkout.context.close()
  })

  await scenario("card purchase requires a visible quote and explicit acceptance", async () => {
    const card = await setup(); card.state.showCards = true
    await card.page.goto(origin + "/book/123")
    await card.page.getByRole("button", { name: "Obtener · 100 💧", exact: true }).click()
    const dialog = card.page.getByRole("dialog", { name: "Confirmar compra de tarjeta" })
    await dialog.getByText(/edición digital permanente/).waitFor()
    const confirm = dialog.getByRole("button", { name: "Confirmar compra", exact: true })
    assert.equal(await confirm.isDisabled(), true)
    assert.deepEqual(card.state.cardBuys, [])
    await dialog.getByRole("checkbox").check()
    await card.page.screenshot({ path: resolve(output, "card-purchase-mobile.png") })
    await Promise.all([card.page.waitForResponse(response => response.url().endsWith("/api/cards/55/buy")), confirm.click()])
    await dialog.waitFor({ state: "hidden" })
    assert.deepEqual(card.state.cardBuys, [{ acceptance: { accepted: true, documentHash: "a".repeat(64), quoteHash: "b".repeat(64) } }])
  })

  await scenario("wallet return verifies payment and two new recharges use distinct intentions", async () => {
    const wallet = await setup()
    await wallet.context.addInitScript(() => {
      if (sessionStorage.getItem("audit-wallet-seeded")) return
      sessionStorage.setItem("audit-wallet-seeded", "1")
      localStorage.setItem("tloque.account.v1:599:local:wallet-purchase:fixture-commerce:gota", "previous-fixture-key")
    })
    await wallet.page.goto(origin + "/?tinta=17")
    await wallet.page.getByText(/Tu pago sigue pendiente de confirmación/).waitFor()
    assert.equal(await wallet.page.getByText(/Recarga confirmada:/).count(), 0)
    wallet.state.walletStatus = "paid"
    await wallet.page.getByText(/Recarga confirmada: 200 Tintas/).waitFor()
    await wallet.page.waitForFunction(() => localStorage.getItem("tloque.account.v1:599:local:wallet-purchase:fixture-commerce:gota") === null)
    await wallet.page.goto(origin + "/book/123")
    await wallet.page.getByRole("button", { name: /Conseguir Tinta/ }).click()
    const dialog = wallet.page.getByRole("dialog", { name: "Monedero" })
    await dialog.getByRole("checkbox").check()
    const pack = dialog.getByRole("button").filter({ hasText: /200/ }).last()
    for (let index = 0; index < 2; index++) {
      await Promise.all([wallet.page.waitForResponse(response => response.url().endsWith("/api/wallet/buy")), pack.click()])
      await dialog.getByText(/Tinta acreditada/).waitFor()
    }
    assert.equal(wallet.state.walletBuys.length, 2)
    assert.notEqual(wallet.state.walletBuys[0].key, wallet.state.walletBuys[1].key)
    for (const purchase of wallet.state.walletBuys) {
      assert.notEqual(purchase.key, "previous-fixture-key")
      assert.equal(purchase.body.acceptance.accepted, true)
    }
    await wallet.page.screenshot({ path: resolve(output, "wallet-recharge-mobile.png") })
  })
  await scenario("catalogue errors and cached search results stay distinguishable", async () => {
    const catalogue = await setup()
    catalogue.state.catalogError = 503
    await catalogue.page.goto(origin + "/")
    await catalogue.page.getByText(/No se pudo cargar la información/).waitFor()
    catalogue.state.catalogError = 0
    await catalogue.page.getByRole("button", { name: "Reintentar", exact: true }).click()
    await catalogue.page.getByText(work.title, { exact: true }).first().waitFor()

    catalogue.state.catalogError = 503
    await catalogue.page.goto(origin + "/library?search=ausente")
    const cached = catalogue.page.getByText(/Mostramos el catálogo guardado/)
    await cached.waitFor()
    assert.equal(await catalogue.page.getByText(/Sin resultados/).count(), 0)
    catalogue.state.catalogError = 0
    await catalogue.page.getByRole("button", { name: "Reintentar", exact: true }).click()
    await cached.waitFor({ state: "hidden" })
    await catalogue.page.getByText(/Sin resultados/).waitFor()
    assert.ok(catalogue.state.searches.includes("ausente"))
    await catalogue.context.close()
  })
  await scenario("author profiles paginate works and keep owner controls private", async () => {
    const { page, context, state } = await setup()
    await page.goto(origin + "/author/id/600")
    await page.getByRole("heading", { name: publicAuthor.name }).waitFor()
    await page.getByText("Ciencia ficción", { exact: true }).first().waitFor()
    await page.getByRole("link", { name: firstWork.title, exact: true }).first().waitFor()
    await page.getByRole("button", { name: "Cargar más obras" }).click()
    await page.getByRole("link", { name: olderWork.title, exact: true }).first().waitFor()
    assert.deepEqual(state.profilePages[0], { before: String(firstWork.id) })
    const search = page.getByRole("searchbox", { name: "Buscar una obra por título" })
    await search.fill("obra anterior")
    await search.press("Enter")
    await page.getByRole("link", { name: firstWork.title, exact: true }).first().waitFor({ state: "hidden" })
    await page.getByRole("link", { name: olderWork.title, exact: true }).first().waitFor()
    assert.deepEqual(state.profilePages.at(-1), { q: "obra anterior" })
    assert.deepEqual(state.privateProfileRequests, [])
    await page.screenshot({ path: resolve(output, "author-profile-mobile.png") })

    await navigate(page, "/author/classic/" + encodeURIComponent(publicAuthor.name))
    await page.getByText("Autor clásico", { exact: true }).waitFor()
    await page.getByRole("heading", { name: publicAuthor.name }).waitFor()
    await navigate(page, "/author/id/599")
    await page.getByText("Solo para ti", { exact: true }).waitFor()
    assert.ok(state.privateProfileRequests.includes("/api/payouts/mine"))
    await page.getByRole("button", { name: "Cómo me ven" }).click()
    assert.equal(await page.getByText("Solo para ti", { exact: true }).count(), 0)
    assert.equal(await page.getByRole("button", { name: "Editar perfil" }).count(), 0)
    await page.getByRole("button", { name: "Volver a mi vista" }).click()
    await page.getByRole("button", { name: "Editar perfil" }).waitFor()
    await context.close()
  })
  if (failures.length) throw new AggregateError(failures, "UI reliability scenarios failed")
  assert.deepEqual(errors, [])
  console.log("UI reliability gate passed: OAuth/QR, drafts, searches, errors, reader, author profiles, card consent and wallet payment states; no live services.")
} finally { await browser.close(); await vite.close() }
