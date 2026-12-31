import { createHash } from "node:crypto"
import { modelFixture } from "../tests/fixtures/animated-model.ts"
import { inspectGlb } from "../shared/validate-glb.ts"
import { createRequire } from "node:module"
import { mkdir, readFile } from "node:fs/promises"
import assert from "node:assert/strict"
import { resolve } from "node:path"
import { createServer } from "vite"
import { createFrameScene, packageFrameScene } from "../shared/frame-scene.ts"
import { validateFrame } from "../server/frames.ts"
import { validateCard } from "../server/cards.ts"

// Real application + local fixture API. Never connects to a deployed app or database.
// Install Playwright separately for QA; it is not shipped in the reading app.
const { chromium } = createRequire(import.meta.url)("playwright")
const output = resolve(".tloque_cache/visual-qa")
await mkdir(output, { recursive: true })
const server = await createServer({ server: { host: "127.0.0.1", port: 4182, strictPort: true }, logLevel: "error" })
await server.listen()
const args = ["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
const browser = await chromium.launch({ headless: true, args, ...(process.env.TLOQUE_QA_CHROME ? { executablePath: process.env.TLOQUE_QA_CHROME } : {}) })
const errors = []
const frames = [{ id: 1, name: "Atlas astral", target: "both", priceTinta: 0, pkg: packageFrameScene(createFrameScene(), "Atlas astral", "both"), owned: true, available: true, visible: true, createdAt: "2026-09-12T00:00:00Z" }]
let saved = null
const cards = []
let savedCard = null
const modelBytes = modelFixture(undefined, true), modelHash = createHash("sha256").update(modelBytes).digest("hex")
const modelSource = `/api/visual/models/${modelHash}.glb`
let modelFetches = 0
const user = { id: 9001, email: "fixture@example.test", name: "Visual QA", avatar: "", isAdmin: true, capabilities: { manageCatalog: true, manageFrames: true, manageAudioCatalog: true, manageFinance: true, manageAdmins: true, runDiagnostics: true }, persona: "admin", subscription: { plan: "aesthetic", status: "active", expiresAt: null }, visualEntitlements: { themes: ["singularity", "fluorescent-rose"], expiresAt: null } }

async function setup({ mobile = false, essential = false, admin = true, strictAssets = false, batchedIntersections = false } = {}) {
  const context = await browser.newContext({ viewport: mobile ? { width: 390, height: 844 } : { width: 1440, height: 1000 }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 })
  context.setDefaultTimeout(30000)
  await context.addInitScript(({ essential, batchedIntersections }) => {
    localStorage.setItem("novareads_onboarding_done", "1")
    sessionStorage.setItem("tloque_boot_seen_v1", "1")
    localStorage.setItem("tloque_settings_v2", JSON.stringify({ visualQuality: essential ? "essential" : "premium", reduceMotion: false, orbSounds: false, musicEnabled: false, language: "es" }))
    if (batchedIntersections) {
      // Reproduce a queued exit followed by re-entry in the same delivery.
      // Real layout and the final visibility sample still come from Chromium.
      const NativeObserver = window.IntersectionObserver
      window.__tloqueBatchedIntersections = 0
      window.IntersectionObserver = class extends NativeObserver {
        constructor(callback, options) {
          super((entries, observer) => {
            const batch = entries.flatMap(entry => {
              if (!entry.isIntersecting) return [entry]
              window.__tloqueBatchedIntersections++
              return [{
                target: entry.target, time: entry.time - 1, isIntersecting: false,
                boundingClientRect: entry.boundingClientRect, rootBounds: entry.rootBounds,
                intersectionRect: new DOMRectReadOnly(), intersectionRatio: 0,
              }, entry]
            })
            callback(batch, observer)
          }, options)
        }
      }
    }
  }, { essential, batchedIntersections })
  await context.route("**/*", async route => {
    const url = new URL(route.request().url())
    if (url.hostname !== "127.0.0.1") return route.abort()
    if (!url.pathname.startsWith("/api/")) {
      if (strictAssets && route.request().resourceType() === "document") {
        const response = await route.fetch()
        return route.fulfill({ response, headers: { ...response.headers(), "Content-Security-Policy": "connect-src 'self' blob:; img-src 'self' data: blob:" } })
      }
      return route.continue()
    }
    let data = {}
    if (url.pathname === "/api/visual/models" && route.request().method() === "POST") {
      try { const metadata = inspectGlb(route.request().postDataBuffer()); return route.fulfill({ status: 201, json: { source: modelSource, ...metadata } }) }
      catch (error) { return route.fulfill({ status: 400, json: { message: error.message } }) }
    }
    if (url.pathname === modelSource) { modelFetches++; return route.fulfill({ contentType: "model/gltf-binary", body: modelBytes }) }

    if (url.pathname === "/api/auth/me") data = { ...user, isAdmin: admin, capabilities: admin ? user.capabilities : {} }
    else if (url.pathname === "/api/frames") data = { frames }
    else if (url.pathname === "/api/admin/frames" && route.request().method() === "POST") {
      if (!admin) return route.fulfill({ status: 403, json: { message: "Forbidden" } })
      const input = route.request().postDataJSON(), checked = validateFrame(input)
      if (!checked.ok) return route.fulfill({ status: 400, json: { message: checked.error } })
      saved = checked.frame
      data = { ...saved, id: frames.length + 1, owned: true, available: true, visible: true, createdAt: "2026-09-12T00:00:00Z" }
      frames.push(data)
    } else if (url.pathname === "/api/cards/loose") data = { cards }
    else if (url.pathname === "/api/cards" && route.request().method() === "POST" || /^\/api\/cards\/\d+$/.test(url.pathname) && route.request().method() === "PUT") {
      const checked = validateCard(route.request().postDataJSON())
      if (!checked.ok) return route.fulfill({ status: 400, json: { message: checked.message } })
      savedCard = { ...checked.card, id: 301, owned: true }
      cards.splice(0, cards.length, savedCard); data = savedCard
    } else if (url.pathname === "/api/books" || url.pathname === "/api/books/mine") data = []
    else if (url.pathname === "/api/wallet") data = { tinta: 300, papel: 0 }
    else if (url.pathname === "/api/sync/state") data = { library: [], progress: [], streak: null }
    else if (url.pathname.includes("notifications")) data = { notifications: [], unread: 0 }
    return route.fulfill({ json: data })
  })
  const page = await context.newPage()
  page.on("pageerror", error => {errors.push(error.message);console.error("Browser error:",error.message)})
  page.on("console", message => { if (/THREE.WebGLProgram|Error creating WebGL|INVALID_OPERATION|INVALID_ENUM|Tloque visual:/.test(message.text())) {errors.push(message.text());console.error("Browser graphics:",message.text())} })
  return { context, page }
}
const openStudio = async page => {
  await page.goto("http://127.0.0.1:4182/admin/marcos")
  await page.getByRole("heading", { name: "Estudio de marcos 3D" }).waitFor({ timeout: 30000 })
}
const rendered = async page => {
  await page.locator(".tq-cinematic-slot").scrollIntoViewIfNeeded()
  await page.waitForTimeout(180)
  await page.locator('.tq-cinematic-slot[data-visual-ready="true"]').waitFor({ timeout: 30000 })
}
const slider = async (page, label, value) => {
  await page.getByRole("slider", { name: label, exact: true }).evaluate((element, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(element, String(value))
    element.dispatchEvent(new Event("input", { bubbles: true }))
    element.dispatchEvent(new Event("change", { bubbles: true }))
  }, value)
}
// Small synthetic render proofs can be inspected through the authenticated job
// log API as well as the ZIP artifact; no deployed user data enters these images.
const proof = async (page, name) => {
  await rendered(page)
  const bytes = await page.locator(".tq-cinematic-slot").screenshot({ type: "jpeg", quality: 65, path: `${output}/${name}.jpg` })
  console.log(`TLOQUE_VISUAL_PROOF ${name} ${bytes.toString("base64")}`)
}
async function cardEditor(page, create = true) {
  await page.goto("http://127.0.0.1:4182/tarjetas")
  if (create) {
    await page.getByRole("button", { name: "Nueva tarjeta", exact: true }).click()
    await page.getByPlaceholder("Nombre (ej. Hall)").fill("Portal de prueba")
    // Synthetic local artwork for QA, not a bundled or licensed art asset.
    const assets = await page.evaluate(() => {
      const canvas = document.createElement("canvas"); canvas.width = 700; canvas.height = 980
      const ctx = canvas.getContext("2d")
      const gradient = ctx.createLinearGradient(0, 0, 700, 980); gradient.addColorStop(0, "#06112f"); gradient.addColorStop(1, "#381049")
      ctx.fillStyle = gradient; ctx.fillRect(0, 0, 700, 980)
      ctx.fillStyle = "#d4c5a0"
      for (let i = 0; i < 100; i++) ctx.fillRect((i * 113) % 700, (i * 173) % 980, 2, 2)
      const back = canvas.toDataURL("image/png")
      ctx.clearRect(0, 0, 700, 980)
      const glow = ctx.createRadialGradient(350, 450, 50, 350, 450, 270); glow.addColorStop(0, "#d9bfea"); glow.addColorStop(.62, "#765abb"); glow.addColorStop(1, "#765abb00")
      ctx.fillStyle = glow; ctx.fillRect(0, 0, 700, 980)
      ctx.fillStyle = "#10142e"; ctx.beginPath(); ctx.arc(350, 430, 115, 0, Math.PI * 2); ctx.fill()
      return { back, front: canvas.toDataURL("image/webp", .9) }
    })
    await page.getByLabel("Fondo de la tarjeta", { exact: true }).setInputFiles({ name: "back.png", mimeType: "image/png", buffer: Buffer.from(assets.back.split(",")[1], "base64") })
    await page.getByText(/Imagen opaca · recorta/).waitFor()
    await page.getByLabel("Capa frontal (opcional)", { exact: true }).setInputFiles({ name: "front.webp", mimeType: "image/webp", buffer: Buffer.from(assets.front.split(",")[1], "base64") })
    await page.getByText(/Transparencia conservada/).waitFor()
  } else await page.getByRole("button", { name: "Editar Portal de prueba", exact: true }).click()
  await page.getByRole("button", { name: "Diseñar tarjeta, marco y efectos", exact: true }).click()
  await page.getByRole("dialog", { name: "Dirección de tarjeta", exact: true }).waitFor()
}

try {
  console.log("QA: frames desktop")
  const { context, page } = await setup()
  await openStudio(page); await rendered(page)
  assert.equal(await page.locator("canvas").count(), 1, "one shared WebGL surface")
  await slider(page,"Ancho del marco",.14)
  await page.getByRole("button",{name:"Mica",exact:true}).click()
  await page.getByLabel("Acabado de mica",{exact:true}).selectOption("holographic")
  await page.getByRole("button",{name:"Guardar versión",exact:true}).click()
  await page.getByRole("status").filter({hasText:"Versión guardada"}).waitFor()
  assert.equal(saved.pkg.scene.portalCard.frame.width,.14)
  assert.equal(saved.pkg.scene.portalCard.mica.finish,"holographic")
  await proof(page,"portal-frame-front")
  await page.locator(".tq-turn-controls").getByRole("button",{name:"Reverso",exact:true}).click()
  await proof(page,"portal-frame-back")
  await page.getByText("Plantillas anteriores · ornamentos 3D",{exact:true}).click()
  await page.getByRole("button",{name:"Atlas astral",exact:false}).first().click()
  await page.screenshot({ path: `${output}/studio-desktop.png` })
  await page.getByRole("button", { name: "Reproducir inspección", exact: true }).click()
  await page.waitForFunction(() => Number(document.querySelector('[aria-label="Tiempo de inspección"]').value) > .3)
  await page.getByRole("button", { name: "Pausar inspección", exact: true }).click()
  const paused = await page.getByRole("slider", { name: "Tiempo de inspección" }).inputValue()
  await page.waitForTimeout(200)
  assert.equal(await page.getByRole("slider", { name: "Tiempo de inspección" }).inputValue(), paused)
  await page.getByRole("button", { name: "Órbita de cámara, 2.6 segundos", exact: true }).click()
  await rendered(page)
  await page.screenshot({ path: `${output}/inspection-deployed.png` })
  await page.getByRole("button", { name: "Flor nocturna", exact: false }).first().click()
  await rendered(page)
  await page.getByRole("button", { name: "Perfil", exact: true }).click()
  await rendered(page)
  await page.screenshot({ path: `${output}/bloom-profile.png` })
  await page.getByRole("button", { name: "Guardar versión", exact: true }).click()
  await page.getByRole("status").filter({ hasText: "Versión guardada" }).waitFor()
  assert.equal(saved.pkg.scene.style, "bloom")
  const downloadPromise = page.waitForEvent("download")
  await page.getByRole("button", { name: "Exportar escena", exact: true }).click()
  const download = await downloadPromise, filePath = await download.path()
  const exported = JSON.parse(await readFile(filePath, "utf8"))
  assert.deepEqual(exported.pkg.scene, saved.pkg.scene)
  await page.getByRole("button", { name: "Atlas astral", exact: false }).first().click()
  await page.locator('.tq-studio-header input[type="file"]').setInputFiles(filePath)
  await page.getByRole("status").filter({ hasText: "Escena importada" }).waitFor()
  await page.reload(); await rendered(page)
  assert.ok(await page.getByRole("heading", { name: "Flor nocturna", exact: true }).count())
  await page.goto("http://127.0.0.1:4182/marcos")
  await page.getByRole("button", { name: /Explorar|Inspeccionar|Vista previa|Ver en 3D/i }).first().click()
  await rendered(page)
  await page.getByRole("button", { name: "Reproducir inspección", exact: true }).click()
  await page.keyboard.press("Escape")
  await page.locator('[role="dialog"]').waitFor({ state: "hidden" })
  await page.goto("http://127.0.0.1:4182/")
  await page.locator('.tq-orb-visual[data-visual-ready="true"]').waitFor({ timeout: 30000 })
  const settingsOrb = page.getByRole("button", { name: "Tu género", exact: true })
  const appearance = page.getByRole("button", { name: "Apariencia", exact: true })
  // Wait for the real hold gesture on a software-rendered GPU. A fixed mouse
  // delay can elapse before the main thread processes the first pointer event.
  await settingsOrb.hover()
  await page.mouse.down()
  try { await appearance.waitFor() }
  finally { await page.mouse.up() }
  await appearance.click()
  await page.getByRole("button", { name: "Explorar el orbe", exact: true }).click()
  await page.locator('[role="dialog"] .tq-visual-slot[data-visual-ready="true"]').waitFor({ timeout: 30000 })
  assert.equal(await page.evaluate(() => Number(getComputedStyle(document.querySelector(".tq-visual-surface")).zIndex) > Number(getComputedStyle(document.querySelector(".tq-viewer-backdrop")).zIndex)), true, "the orb is painted above its inspection backdrop")
  await page.screenshot({ path: `${output}/singularity-orb.png` })
  await page.getByRole("button", { name: "Activar el orbe", exact: true }).click()
  await page.waitForTimeout(250)
  await page.keyboard.press("Escape")
  await context.close()

  console.log("QA: frames mobile")
  const mobile = await setup({ mobile: true })
  await openStudio(mobile.page); await rendered(mobile.page)
  assert.equal(await mobile.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await mobile.page.screenshot({ path: `${output}/studio-mobile.png` })
  await mobile.page.getByRole("button", { name: "Animación", exact: true }).click()
  await mobile.page.getByLabel("Pista", { exact: true }).selectOption("orbit")
  await mobile.page.screenshot({ path: `${output}/studio-mobile-controls.png` })
  await mobile.context.close()

  console.log("QA: card direction, import and save")
  const director = await setup({ batchedIntersections: true })
  await cardEditor(director.page); await rendered(director.page)
  assert.ok(await director.page.evaluate(() => window.__tloqueBatchedIntersections > 0), "queued intersection regression exercised")
  await director.page.getByText("Compatibilidad con escenas anteriores",{exact:true}).click()
  await director.page.getByRole("button",{name:"Abrir modo anterior",exact:true}).click()
  await director.page.getByRole("button",{name:"Composición",exact:true}).first().click()
  assert.equal(await director.page.locator("canvas").count(), 1)
  await director.page.getByLabel("Capa activa", { exact: true }).selectOption("front")
  await slider(director.page, "Posición X de capa", .12)
  await director.page.getByRole("button", { name: "Revelación", exact: false }).click()
  await director.page.getByLabel("Acabado de tarjeta", { exact: true }).selectOption("prismatic")
  await rendered(director.page)
  await director.page.getByRole("button", { name: "Reproducir inspección", exact: true }).click()
  await director.page.waitForFunction(() => Number(document.querySelector('[aria-label="Tiempo de inspección"]').value) > .3)
  await director.page.getByRole("button", { name: "Pausar inspección", exact: true }).click()
  const cardPause = await director.page.getByLabel("Tiempo de inspección", { exact: true }).inputValue()
  await director.page.waitForTimeout(200)
  assert.equal(await director.page.getByLabel("Tiempo de inspección", { exact: true }).inputValue(), cardPause)
  await director.page.getByRole("button", { name: "Primer plano, 3.84 segundos", exact: true }).click()
  await director.page.getByLabel("Curva de la clave", { exact: true }).selectOption("ease-out")
  await rendered(director.page)
  await director.page.screenshot({ path: `${output}/card-director-desktop.png` })
  const cardDownloadPromise = director.page.waitForEvent("download")
  await director.page.getByRole("button", { name: "Exportar dirección", exact: true }).click()
  const cardDownload = await cardDownloadPromise, cardRecipePath = await cardDownload.path()
  const cardRecipe = JSON.parse(await readFile(cardRecipePath, "utf8"))
  assert.equal(cardRecipe.scene.layers.front.transform.x, .12)
  assert.equal(cardRecipe.scene.finish.type, "prismatic")
  assert.equal(cardRecipe.version, 2)
  assert.equal(cardRecipe.images.length, 3)
  assert.equal(cardRecipe.images[1], "")
  assert.ok(cardRecipe.images[0].startsWith("data:image/"))
  assert.ok(cardRecipe.images[2].startsWith("data:image/"))
  await director.page.getByRole("button", { name: "Viaje astral", exact: false }).click()
  await director.page.locator('.tq-card-director .tq-studio-header input[type="file"]').setInputFiles(cardRecipePath)
  await director.page.getByRole("status").filter({ hasText: "Tarjeta importada con sus imágenes" }).waitFor()
  await director.page.getByRole("button", { name: "Usar esta dirección", exact: true }).click()
  await director.page.getByRole("button", { name: "Crear tarjeta", exact: true }).click()
  await director.page.getByRole("button", { name: "Editar Portal de prueba", exact: true }).waitFor()
  assert.deepEqual(savedCard.fx.scene, cardRecipe.scene)
  assert.deepEqual([savedCard.fx.layers.back, savedCard.fx.layers.mid, savedCard.fx.layers.front], cardRecipe.images)
  assert.equal(savedCard.fx.layers.mid, "", "front identity survives a missing middle layer")
  assert.ok(savedCard.fx.layers.front.startsWith("data:image/webp;base64,"))
  const alpha = await director.page.evaluate(async source => {
    const img = new Image(); img.src = source; await img.decode()
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height
    const ctx = c.getContext("2d"); ctx.drawImage(img, 0, 0)
    return ctx.getImageData(0, 0, 1, 1).data[3]
  }, savedCard.fx.layers.front)
  assert.equal(alpha, 0, "WebP transparency survives import and save")
  console.log("QA: saved card in reader inspector")
  await director.page.getByRole("button", { name: "Editar Portal de prueba", exact: true }).click()
  await director.page.getByRole("button", { name: "Portal de prueba", exact: true }).click()
  await rendered(director.page)
  await director.page.getByRole("button", { name: "Reproducir inspección", exact: true }).click()
  await director.page.waitForFunction(() => Number(document.querySelector('[aria-label="Tiempo de inspección"]').value) > .3)
  await director.page.getByRole("button", { name: "Pausar inspección", exact: true }).click()
  await slider(director.page, "Tiempo de inspección", 3.84)
  await director.page.screenshot({ path: `${output}/card-reader-inspection.png` })
  await director.page.keyboard.press("Escape")
  await director.page.locator('[role="dialog"]').waitFor({ state: "hidden" })
  await director.context.close()

  console.log("QA: card mobile and essential")
  const mobileCard = await setup({ mobile: true })
  await cardEditor(mobileCard.page, false); await rendered(mobileCard.page)
  assert.equal(await mobileCard.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await mobileCard.page.screenshot({ path: `${output}/card-director-mobile.png` })
  await mobileCard.page.getByLabel("Capa activa", { exact: true }).selectOption("front")
  await slider(mobileCard.page, "Posición X de capa", -.15)
  await mobileCard.page.getByRole("button", { name: "Deshacer dirección", exact: true }).click()
  assert.equal(Number(await mobileCard.page.getByLabel("Posición X de capa", { exact: true }).inputValue()), .12)
  await mobileCard.context.close()

  const essentialCard = await setup({ essential: true })
  await cardEditor(essentialCard.page, false)
  assert.equal(await essentialCard.page.locator("canvas").count(), 0)
  assert.equal(await essentialCard.page.getByRole("button", { name: "Reproducir inspección", exact: true }).isDisabled(), true)
  assert.equal(await essentialCard.page.getByRole("dialog").getByTestId("card-scene-poster").locator("img").count(), 2)
  await essentialCard.context.close()

  const fallback = await setup({ essential: true })
  await openStudio(fallback.page)
  assert.equal(await fallback.page.locator("canvas").count(), 0)
  assert.equal(await fallback.page.getByRole("button", { name: "Reproducir inspección", exact: true }).isDisabled(), true)
  await fallback.page.screenshot({ path: `${output}/studio-essential.png` })
  await fallback.context.close()

  console.log("QA: portal 360, mica, three weather zones, back, import and persistence")
  const portal=await setup({strictAssets:true})
  await cardEditor(portal.page);await rendered(portal.page)
  const cutout=await portal.page.evaluate(()=>{
    const c=document.createElement("canvas");c.width=700;c.height=980;const g=c.getContext("2d")
    g.fillStyle="#759a9f";g.beginPath();g.moveTo(0,680);g.lineTo(180,380);g.lineTo(370,690);g.lineTo(560,270);g.lineTo(700,570);g.lineTo(700,980);g.lineTo(0,980);g.fill();return c.toDataURL("image/png")
  })
  await portal.page.getByLabel("Importar capa media",{exact:true}).setInputFiles({name:"mountains.png",mimeType:"image/png",buffer:Buffer.from(cutout.split(",")[1],"base64")})
  await portal.page.getByRole("dialog").getByText(/Transparencia conservada/).waitFor()
  await portal.page.getByRole("button",{name:"Quitar capa media",exact:true}).click()
  assert.match(await portal.page.locator(".tq-card-layer-count").innerText(), /2\s*\/\s*3/)
  await portal.page.getByRole("button",{name:"Deshacer dirección",exact:true}).click()
  assert.match(await portal.page.locator(".tq-card-layer-count").innerText(), /3\s*\/\s*3/)
  await portal.page.getByRole("button",{name:"Marco",exact:true}).click()
  await portal.page.getByRole("button",{name:"Oro",exact:true}).click()
  await slider(portal.page,"Ancho del marco",.12)
  await slider(portal.page,"Grosor de la tarjeta",.22)
  await slider(portal.page,"Iluminación del borde",.35)
  await portal.page.getByRole("button",{name:"Mica",exact:true}).click()
  await portal.page.getByLabel("Acabado de mica",{exact:true}).selectOption("holographic")
  await portal.page.getByLabel("Superficie de mica",{exact:true}).selectOption("drops")
  await portal.page.getByRole("button",{name:"Clima",exact:true}).click()
  await portal.page.getByLabel("Clima en las tres zonas",{exact:true}).selectOption("rain")
  await portal.page.getByRole("button",{name:"Entre la capa media y el primer plano",exact:true}).click()
  await portal.page.getByLabel("Efecto de la zona",{exact:true}).selectOption("snow")
  await slider(portal.page,"Tamaño de partículas",1.65)
  await portal.page.getByRole("button",{name:"Delante del primer plano",exact:true}).click()
  await portal.page.getByLabel("Efecto de la zona",{exact:true}).selectOption("magic")
  await portal.page.locator(".tq-portal-tabs").getByRole("button",{name:"Reverso",exact:true}).click()
  await portal.page.getByLabel("Título del reverso",{exact:true}).fill("LA PUERTA DE NIEVE")
  await portal.page.getByLabel("Inscripción del reverso",{exact:true}).fill("Una historia al otro lado · 雪 ❄")
  await slider(portal.page,"Tiempo de inspección",2.7)
  await proof(portal.page,"portal-layered-front")
  const turntable=portal.page.getByRole("group",{name:/Girar tarjeta 360/})
  await turntable.focus();await portal.page.keyboard.press("Shift+ArrowRight")
  await proof(portal.page,"portal-parallax-45")
  await portal.page.keyboard.press("Shift+ArrowRight")
  await proof(portal.page,"portal-edge-90")
  await portal.page.keyboard.press("Shift+ArrowRight")
  await portal.page.keyboard.press("Shift+ArrowRight")
  assert.equal(await turntable.getAttribute("data-card-face"),"back")
  await proof(portal.page,"portal-engraved-back")
  for(let i=0;i<4;i++)await portal.page.keyboard.press("Shift+ArrowRight")
  assert.equal(await turntable.getAttribute("data-card-face"),"front")
  await portal.page.locator(".tq-turn-controls").getByRole("button",{name:"Frente",exact:true}).click()
  await portal.page.getByRole("button",{name:"Imágenes",exact:true}).click()
  await portal.page.getByLabel("Capa activa",{exact:true}).selectOption("back")
  for(const [name,value] of [["Posición X de capa",.6],["Posición Y de capa",.6],["Rotación de capa",45],["Escala de capa",.5]])await slider(portal.page,name,value)
  assert.equal(await portal.page.getByLabel("Opacidad de capa",{exact:true}).isDisabled(),true)
  await proof(portal.page,"portal-background-extreme")
  await portal.page.getByRole("button",{name:"Restablecer encuadre",exact:true}).click()
  const portalDownload=portal.page.waitForEvent("download")
  await portal.page.getByRole("button",{name:"Exportar dirección",exact:true}).click()
  const portalRecipePath=await(await portalDownload).path(),portalRecipe=JSON.parse(await readFile(portalRecipePath,"utf8"))
  assert.equal(portalRecipe.scene.portalCard.frame.thickness,.22)
  assert.equal(portalRecipe.images.filter(Boolean).length,3)
  assert.deepEqual(portalRecipe.scene.portalCard.weather.map(z=>z.type),["rain","snow","magic"])
  assert.equal(portalRecipe.scene.portalCard.back.title,"LA PUERTA DE NIEVE")
  await portal.page.getByRole("button",{name:"Marco",exact:true}).click()
  await slider(portal.page,"Grosor de la tarjeta",.09)
  await portal.page.locator('.tq-studio-header input[type="file"]').setInputFiles(portalRecipePath)
  await portal.page.getByRole("status").filter({hasText:"Tarjeta importada con sus imágenes"}).waitFor()
  await portal.page.getByRole("button",{name:"Usar esta dirección",exact:true}).click()
  await portal.page.getByRole("button",{name:"Crear tarjeta",exact:true}).click()
  await portal.page.getByRole("button",{name:"Editar Portal de prueba",exact:true}).waitFor()
  assert.deepEqual(savedCard.fx.scene,portalRecipe.scene)
  assert.deepEqual([savedCard.fx.layers.back,savedCard.fx.layers.mid,savedCard.fx.layers.front],portalRecipe.images)
  assert.ok(savedCard.fx.layers.mid.startsWith("data:image/"))
  await portal.page.reload()
  await cardEditor(portal.page,false);await rendered(portal.page)
  await portal.page.locator(".tq-turn-controls").getByRole("button",{name:"Reverso",exact:true}).click()
  await proof(portal.page,"portal-reloaded-back")
  await portal.context.close()
  const portalMobile=await setup({mobile:true})
  await cardEditor(portalMobile.page,false);await rendered(portalMobile.page)
  console.log(`TLOQUE_VISUAL_PROOF portal-mobile-layout ${(await portalMobile.page.screenshot({type:"jpeg",quality:55})).toString("base64")}`)
  const mobileTurn=portalMobile.page.getByRole("group",{name:/Girar tarjeta 360/})
  const bounds=await mobileTurn.boundingBox(),touch=await portalMobile.context.newCDPSession(portalMobile.page)
  const start={x:bounds.x+45,y:bounds.y+bounds.height/2,id:1}
  await touch.send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[start]})
  for(let i=1;i<=8;i++)await touch.send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{...start,x:start.x+i*30}]})
  await touch.send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]})
  assert.equal(await mobileTurn.getAttribute("data-card-face"),"back")
  await proof(portalMobile.page,"portal-mobile-back")
  assert.equal(await portalMobile.page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await portalMobile.page.getByRole("button",{name:"Clima",exact:true}).click()
  await portalMobile.page.screenshot({path:`${output}/portal-mobile-controls.png`})
  console.log(`TLOQUE_VISUAL_PROOF portal-mobile-controls ${(await portalMobile.page.screenshot({type:"jpeg",quality:55})).toString("base64")}`)
  await portalMobile.context.close()
  const portalEssential=await setup({essential:true})
  await cardEditor(portalEssential.page,false)
  await portalEssential.page.locator(".tq-turn-controls").getByRole("button",{name:"Reverso",exact:true}).click()
  await portalEssential.page.locator(".tq-portal-back-poster").getByText("LA PUERTA DE NIEVE",{exact:true}).waitFor()
  assert.equal(await portalEssential.page.locator("canvas").count(),0)
  await portalEssential.context.close()
  const reader = await setup({ admin: false })
  await reader.page.goto("http://127.0.0.1:4182/admin/marcos")
  await reader.page.waitForTimeout(1500)
  assert.equal(await reader.page.locator(".tq-studio").count(), 0)
  await reader.context.close()
  console.log("QA: 3D objects, complete GLB clips, glass, weather and model-only cards")
  const models = await setup({ strictAssets: true })
  await models.page.goto("http://127.0.0.1:4182/tarjetas")
  await models.page.getByRole("button", { name: "Nueva tarjeta", exact: true }).click()
  await models.page.getByPlaceholder("Nombre (ej. Hall)").fill("Escena GLB")
  await models.page.getByRole("button", { name: "Diseñar tarjeta, marco y efectos", exact: true }).click()
  await rendered(models.page)
  await models.page.getByText("Compatibilidad con escenas anteriores",{exact:true}).click()
  await models.page.getByRole("button",{name:"Abrir modo anterior",exact:true}).click()
  await models.page.getByRole("button", { name: "Objetos y efectos", exact: true }).click()
  await models.page.getByRole("button", { name: "Cristal flotante", exact: true }).click()
  await models.page.getByLabel("Poner vidrio", { exact: true }).check()
  await models.page.getByLabel("Efecto 3D", { exact: true }).selectOption("fire")
  await rendered(models.page)
  assert.equal(await models.page.locator("canvas").count(), 1)
  await models.page.screenshot({ path: `${output}/card-3d-builder-fire.png` })
  await proof(models.page, "fire-and-glass")
  await models.page.getByLabel("Importar archivo 3D", { exact: true }).setInputFiles({ name: "complete.glb", mimeType: "model/gltf-binary", buffer: modelBytes })
  await models.page.getByRole("status").filter({ hasText: "Modelo importado · 2 animaciones" }).waitFor()
  await rendered(models.page)
  await models.page.getByRole("status").filter({ hasText: "Cargando modelo 3D" }).waitFor({ state: "hidden" })
  assert.equal(await models.page.getByRole("status").filter({ hasText: "No se pudo cargar" }).count(), 0)
  assert.ok(modelFetches > 0)
  assert.equal(await models.page.getByLabel("Animación importada", { exact: true }).locator("option").count(), 4)
  await models.page.getByLabel("Repetir animación", { exact: true }).uncheck()
  await slider(models.page, "Tiempo de inspección", 17)
  const downloadsBefore = modelFetches
  await slider(models.page, "Posición horizontal", .25)
  await models.page.getByLabel("Efecto 3D", { exact: true }).selectOption("rain")
  await models.page.waitForTimeout(200)
  assert.equal(modelFetches, downloadsBefore, "editing position/weather does not reload GLB or reset GPU")
  await rendered(models.page)
  await models.page.screenshot({ path: `${output}/card-animated-glb-rain.png` })
  await proof(models.page, "animated-model-rain")
  const objectDownload = models.page.waitForEvent("download")
  await models.page.getByRole("button", { name: "Exportar objetos", exact: true }).click()
  const objectPath = await (await objectDownload).path()
  const recipe = JSON.parse(await readFile(objectPath, "utf8"))
  assert.equal(recipe.content.objects.length, 3)
  assert.equal(recipe.content.glass.enabled, true)
  await models.page.getByRole("button", { name: "Usar esta dirección", exact: true }).click()
  await models.page.getByRole("button", { name: "Crear tarjeta", exact: true }).click()
  await models.page.getByRole("button", { name: "Editar Escena GLB", exact: true }).waitFor()
  assert.equal(savedCard.fx.layers.back, "")
  assert.equal(savedCard.fx.scene.duration, 18)
  assert.equal(savedCard.fx.scene.content.objects[2].clips[0].duration, 18)
  await models.page.reload()
  await models.page.getByRole("button", { name: "Editar Escena GLB", exact: true }).click()
  await models.page.getByRole("button", { name: "Escena GLB", exact: true }).click()
  await rendered(models.page)
  await slider(models.page, "Tiempo de inspección", 17)
  assert.equal(await models.page.getByLabel("Tiempo de inspección", { exact: true }).inputValue(), "17")
  await models.page.keyboard.press("Escape")
  await openStudio(models.page)
  await models.page.getByText("Plantillas anteriores · ornamentos 3D",{exact:true}).click()
  await models.page.getByRole("button",{name:"Atlas astral",exact:false}).first().click()
  await models.page.getByRole("button", { name: "Objetos y efectos", exact: true }).click()
  await models.page.getByLabel("Importar archivo 3D", { exact: true }).setInputFiles({ name: "tloque-objetos-3d.json", mimeType: "application/json", buffer: await readFile(objectPath) })
  await models.page.getByRole("status").filter({ hasText: "Objetos y efectos importados" }).waitFor()
  await models.page.getByLabel("Pieza activa", { exact: true }).selectOption({ index: 2 })
  await models.page.getByLabel("Colocación 3D", { exact: true }).selectOption("frame")
  await models.page.getByRole("button", { name: "Guardar versión", exact: true }).click()
  await models.page.getByRole("status").filter({ hasText: "Versión guardada" }).waitFor()
  assert.equal(saved.pkg.scene.content.objects[2].placement, "frame")
  assert.equal(saved.pkg.scene.content.objects[2].source, modelSource)
  assert.equal(await models.page.getByRole("button", { name: "Abrir taller clásico" }).count(), 0)
  assert.equal(await models.page.locator("iframe").count(), 0)
  await models.context.close()
  const modelMobile = await setup({ mobile: true })
  await modelMobile.page.goto("http://127.0.0.1:4182/tarjetas")
  await modelMobile.page.getByRole("button", { name: "Editar Escena GLB", exact: true }).click()
  await modelMobile.page.getByRole("button", { name: "Diseñar tarjeta, marco y efectos", exact: true }).click()
  await modelMobile.page.getByRole("button", { name: "Objetos y efectos", exact: true }).click()
  await rendered(modelMobile.page)
  assert.equal(await modelMobile.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  await modelMobile.page.screenshot({ path: `${output}/card-model-mobile.png` })
  await proof(modelMobile.page, "model-mobile")
  await modelMobile.context.close()
  assert.deepEqual(errors, [])
  console.log("Visual browser QA passed: WebGL, frame/card inspectors, pause/seek, save/export/import, alpha-preserving image preparation, mobile, essential and admin gate.")
  console.log(`Screenshots: ${output}`)
} catch (error) {
  console.error("Collected browser errors:",errors)
  for (const context of browser.contexts()) for (const [i, page] of context.pages().entries()) {
    console.error("Visual state:", await page.evaluate(() => ({ visibility: document.visibilityState,
      slots: Array.from(document.querySelectorAll('.tq-cinematic-slot')).map(element => ({ ready: element.getAttribute('data-visual-ready'), stage: element.getAttribute('data-visual-stage'), rect: element.getBoundingClientRect().toJSON(), clip: element.closest('[data-visual-clip]')?.getBoundingClientRect().toJSON() })),
      canvases: Array.from(document.querySelectorAll('canvas')).map(element => ({ width: element.width, height: element.height, rect: element.getBoundingClientRect().toJSON() })) })).catch(() => null))
    await page.screenshot({ path: `${output}/failure-${i}.png` }).catch(() => {})
    const bytes=await page.screenshot({type:"jpeg",quality:45}).catch(()=>null)
    if(bytes)console.log(`TLOQUE_VISUAL_PROOF failure-${i} ${bytes.toString("base64")}`)
    console.error((await page.locator("body").innerText().catch(() => "")).slice(-1800))
  }
  throw error
} finally { await browser.close(); await server.close() }
