import assert from "node:assert/strict"
import { createRequire } from "node:module"
import { mkdir } from "node:fs/promises"
import { resolve } from "node:path"
import { createServer } from "vite"
import { legalDocuments } from "../shared/legal.ts"
import { DEFAULT_PRICES, TINTA_PACKS } from "../shared/pricing.ts"
import { TINTA_CURRENCY } from "../shared/tinta.ts"
import { COMMERCE_VERSION } from "../shared/commerce.ts"
import { economicQuote, commercialText } from "../shared/commerce.ts"

if (process.env.CI !== "true") throw new Error("Run this isolated browser fixture in CI")
const { chromium } = createRequire(import.meta.url)("playwright")
const output = resolve(".tloque_cache/gutenberg-qa")
await mkdir(output, { recursive: true })
const vite = await createServer({ server: { host: "127.0.0.1", port: 4187, strictPort: true }, logLevel: "error" })
await vite.listen()
const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({ locale: "es-MX", viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 1 })
await context.addCookies([{ name: "fixture-session", value: "synthetic", url: "http://127.0.0.1:4187" }])
const page = await context.newPage()
page.setDefaultTimeout(20_000)
const errors = [], submissions = []
let publicationReady = true
let commercialAccepted = false
let walletUnits = 5
const commercialDocument = { text: commercialText({ operator: { name: "Operador simulado", address: "Domicilio simulado", privacyEmail: "contacto@fixture.mx", phone: "8180000000" }, bookId: 123, title: "Obra simulada", author: "Titular simulado", workHash: "c".repeat(64), authorShareBps: 9000, directAuthorShareBps: 5000, supportUnits: 10, holdDays: 30, minimumCents: 10000 }) }
page.on("pageerror", error => errors.push(error.message))
const fixtureHtml = await vite.transformIndexHtml("/legal-fixture", '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div>')
await context.route("**/*", route => {
  const url = new URL(route.request().url())
  if (url.hostname !== "127.0.0.1") return route.abort()
  if (url.pathname === "/legal-fixture") return route.fulfill({ contentType: "text/html", body: fixtureHtml })
  if (url.pathname === "/api/legal/documents") return route.fulfill({ json: { hash: "a".repeat(64), publicationReady,
    documents: legalDocuments({ name: "Operador simulado", address: "Domicilio simulado para QA", privacyEmail: "contacto@fixture.mx", phone: "8180000000" }) } })
  if (url.pathname === "/api/auth/me") return route.fulfill({ json: { id: 599, email: "reader@fixture.mx", name: "Usuario simulado", capabilities: {}, isAdmin: false } })
  if (url.pathname === "/api/rights/cases/mine") return route.fulfill({ json: [] })
  if (url.pathname === "/api/rights/notices") {
    submissions.push({ rights: route.request().postDataJSON(), cookie: route.request().headers().cookie })
    return route.fulfill({ status: 201, json: { folio: "rights-fixture-folio", message: "Aviso recibido para revisión." } })
  }
  if (url.pathname === "/api/tokens/mine") return route.fulfill({ json: { tokens: [] } })
  if (url.pathname === "/api/payments/config") return route.fulfill({ json: { enabled: true, offers: { support: null, sale: null }, prices: DEFAULT_PRICES } })
  if (url.pathname === "/api/wallet") return route.fulfill({ json: { tinta: walletUnits, papel: 0 } })
  if (url.pathname === "/api/wallet/buy") {
    const body = route.request().postDataJSON()
    assert.equal(body.packId, "entrada")
    assert.equal(body.acceptance.accepted, true)
    walletUnits += TINTA_PACKS[0].tinta
    return route.fulfill({ status: 201, json: { mode: "free_beta", credited: TINTA_PACKS[0].tinta } })
  }
  if (url.pathname === "/api/wallet/packs") return route.fulfill({ json: { enabled: true, beta: false, commerceVersion: COMMERCE_VERSION, tintaDisplayScale: 20, currencyDefinition: TINTA_CURRENCY, packs: TINTA_PACKS } })
  if (url.pathname === "/api/paper/catalog") return route.fulfill({ json: { beta: false, plans: [], rates: {} } })
  if (url.pathname === "/api/tokens/quote") {
    const provider = url.searchParams.get("payWith") === "tinta" ? "tinta" : "stripe"
    const kind = url.searchParams.get("kind") === "sale" ? "sale" : "support"
    const price = DEFAULT_PRICES[kind]
    return route.fulfill({ json: { hash: (provider === "tinta" ? "d" : "e").repeat(64), canPay: provider === "stripe" || walletUnits >= price.tinta, economics: economicQuote({ bookId: 123, workHash: "c".repeat(64), agreementId: 1, agreementHash: "f".repeat(64), kind, provider, currency: "mxn", units: price.tinta, nominalCents: provider === "tinta" ? price.tinta * 200 : price.cents,
      availableBackingCents: 4000, walletFunding: { legacyUnits: 0, legacyCents: 0, paidUnits: 20, paidCents: 4000 }, authorShareBps: kind === "sale" ? 7500 : provider === "tinta" ? 9000 : 5000, ...(kind === "sale" ? { fixedAuthorCents: 1800 } : {}), holdDays: 30, minimumCents: 10000 }) } })
  }
  if (url.pathname === "/api/commercial/agreements/123") return route.fulfill({ json: { hash: "f".repeat(64), document: commercialDocument, receipt: commercialAccepted ? { accepted_at: "2026-11-01T12:00:00Z" } : null } })
  if (url.pathname === "/api/commercial/agreements/123/accept") {
    const body = route.request().postDataJSON(); assert.equal(body.accepted, true); assert.equal(body.termsHash, "f".repeat(64)); commercialAccepted = true
    return route.fulfill({ status: 201, json: { id: 1 } })
  }
  if (url.pathname === "/api/privacy/requests") {
    submissions.push({ body: route.request().postDataJSON(), cookie: route.request().headers().cookie })
    return route.fulfill({ status: 201, json: { folio: "fixture-folio", receivedAt: "2026-10-30T10:00:00Z", status: "received", message: "No se ha ejecutado ninguna eliminación ni entrega de datos." } })
  }
  if (url.pathname === "/api/admin/privacy/requests") return route.fulfill({ json: [{ id: 1, publicId: "folio-qa", type: "cancellation", status: "verification", email: "reader@fixture.mx", description: "Revisar conservación de mis borradores", createdAt: "2026-10-30T10:00:00Z" }] })
  if (url.pathname === "/api/admin/privacy/requests/1/events") return route.fulfill({ json: [{ id: 1, status: "received", note: "Identidad y alcance pendientes de verificar", createdAt: "2026-10-30T10:00:00Z" }] })
  if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 404, json: {} })
  return route.continue()
})
const fixture = "/@fs/" + resolve("scripts/fixtures/legal-ui.tsx")
async function show(view) {
  await page.evaluate(async ({ fixture, view }) => { (await import(fixture)).renderLegalFixture(view) }, { fixture, view })
}
async function screenshot(name) {
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "mobile width")
  await page.screenshot({ path: resolve(output, "legal-" + name + ".png"), fullPage: true })
}
try {
  await page.goto("http://127.0.0.1:4187/legal-fixture")
  await show("publication")
  await page.getByRole("checkbox").nth(11).waitFor()
  const checks = page.getByRole("checkbox")
  assert.equal(await checks.count(), 12)
  for (let index = 0; index < 12; index++) assert.equal(await checks.nth(index).isChecked(), false)
  const confirm = page.getByRole("button", { name: "Confirmar y publicar esta versión", exact: true })
  assert.equal(await confirm.isDisabled(), true)
  await page.getByRole("dialog").focus()
  await page.keyboard.press("Shift+Tab")
  assert.equal(await page.getByRole("button", { name: "Volver al borrador", exact: true }).evaluate(element => element === document.activeElement), true)
  await page.keyboard.press("Tab")
  assert.equal(await page.locator("summary").first().evaluate(element => element === document.activeElement), true)
  await page.getByText(/Licencia de publicación y permisos opcionales ·/).click()
  await screenshot("publication-mobile")
  for (let index = 9; index < 12; index++) await checks.nth(index).check()
  await checks.nth(1).check()
  await confirm.click()
  const accepted = await page.evaluate(() => window.confirmed)
  assert.equal(accepted.choices.personalPrint, true)
  for (const name of ["offline", "commercialPrint", "audio", "translation", "collectibles"]) assert.equal(accepted.choices[name], false)
  await page.keyboard.press("Escape")
  assert.equal(await page.evaluate(() => window.cancelled), true)
  publicationReady = false
  await show("publication")
  await page.getByText(/Faltan datos del responsable/).waitFor()
  assert.equal(await confirm.isDisabled(), true)
  await show("request")
  await page.getByLabel("Correo para seguimiento").fill("reader@fixture.mx")
  await page.getByLabel("Derecho o solicitud").selectOption("cancellation")
  await page.getByLabel("Qué necesitas revisar").fill("Revisar conservación de mis borradores privados")
  await screenshot("privacy-form-mobile")
  await page.getByRole("button", { name: "Presentar solicitud", exact: true }).click()
  await page.getByText("fixture-folio", { exact: true }).waitFor()
  assert.equal(submissions.length, 1)
  assert.equal(submissions[0].body.type, "cancellation")
  assert.equal(submissions[0].cookie, undefined)
  await screenshot("privacy-receipt-mobile")
  await show("admin")
  await page.getByRole("button", { name: "Ver actuaciones", exact: true }).click()
  await page.getByText("Identidad y alcance pendientes de verificar", { exact: false }).waitFor()
  await screenshot("privacy-actions-mobile")
  await show("rights")
  await page.getByLabel("Número de la obra en Tloque").fill("123")
  await page.getByLabel("Titular o representante").fill("Titular simulado")
  await page.getByLabel("Correo para notificaciones").fill("claimant@fixture.mx")
  await page.getByLabel("Obra y contenido reclamados").fill("La edición de una obra simulada")
  await page.getByLabel("Ubicación electrónica y fragmento o capítulo").fill("/book/123 capítulo uno")
  await page.getByLabel("Derecho o representación que invocas y evidencia disponible").fill("Soy titular de derechos según el expediente simulado")
  await page.getByRole("checkbox").check()
  const longField = page.getByLabel("Obra y contenido reclamados")
  assert.equal(await longField.evaluate(element => getComputedStyle(element).backgroundColor), "rgb(9, 9, 11)")
  assert.equal(await longField.inputValue(), "La edición de una obra simulada")
  await screenshot("rights-form-mobile")
  await page.getByRole("button", { name: "Enviar aviso", exact: true }).scrollIntoViewIfNeeded()
  await page.screenshot({ path: resolve(output, "legal-rights-submit-mobile.png") })
  await page.getByRole("button", { name: "Enviar aviso", exact: true }).click()
  await page.getByText("rights-fixture-folio", { exact: true }).waitFor()
  assert.equal(submissions.at(-1).cookie, undefined)
  assert.equal(submissions.at(-1).rights.goodFaith, true)
  await screenshot("rights-receipt-mobile")
  await show("tokens")
  await page.getByRole("button", { name: /Ser mecenas/ }).click()
  const pay = page.getByRole("button", { name: /Con tarjeta/ })
  assert.equal(await pay.isDisabled(), true)
  await page.getByTestId("money-breakdown").waitFor()
  assert.match(await page.getByTestId("money-breakdown").innerText(), /titular \$10\.00 MXN/)
  await page.getByTestId("tinta-breakdown").waitFor()
  assert.match(await page.getByTestId("tinta-breakdown").innerText(), /titular \$18\.00 MXN/)
  await page.getByRole("checkbox", { name: /Leí y acepto/ }).check()
  assert.equal(await pay.isDisabled(), false)
  await screenshot("token-conditions-mobile")
  await page.getByRole("button", { name: /Licencia comercial ·/ }).click()
  await page.getByTestId("money-breakdown").waitFor()
  assert.match(await page.getByTestId("money-breakdown").innerText(), /\$20\.00 MXN/)
  assert.match(await page.getByTestId("money-breakdown").innerText(), /titular \$18\.00 MXN/)
  const missing = page.getByRole("button", { name: /Te faltan 100/ })
  await missing.click()
  const walletDialog = page.getByRole("dialog", { name: "Monedero", exact: true })
  await walletDialog.waitFor()
  const consent = walletDialog.getByRole("checkbox", { name: /Acepto las condiciones/ })
  await consent.check()
  await walletDialog.getByRole("button").filter({ hasText: "Entrada" }).waitFor()
  assert.equal(await walletDialog.getByText("Mejor valor", { exact: true }).count(), 0, "equal per-unit rates must not suggest a discount")
  await Promise.all([
    page.waitForResponse(response => response.url().includes("/api/tokens/quote") && response.url().includes("payWith=tinta") && walletUnits === 15),
    walletDialog.getByRole("button").filter({ hasText: "Entrada" }).click(),
  ])
  await walletDialog.getByRole("button", { name: "Cerrar", exact: true }).click()
  const spend = page.getByRole("button", { name: /Con Tinta · 200/ })
  await spend.waitFor()
  assert.equal(await spend.isDisabled(), true, "a recharge does not accept a licence")
  await page.getByRole("checkbox", { name: /Leí y acepto/ }).check()
  await page.locator("button:enabled").filter({ hasText: /Con Tinta · 200/ }).waitFor()
  assert.equal(walletUnits, 15)
  await page.getByRole("button", { name: /Conseguir Tinta/ }).click()
  for (const size of [{ width: 360, height: 640 }, { width: 568, height: 320 }]) {
    await page.setViewportSize(size)
    await consent.check()
    await walletDialog.getByTestId("wallet-scroll").evaluate(element => { element.scrollTop = 0 })
    await page.screenshot({ path: resolve(output, `legal-wallet-${size.width}x${size.height}.png`) })
    for (const pack of TINTA_PACKS) {
      const button = walletDialog.getByRole("button").filter({ hasText: pack.id === "entrada" ? "Entrada" : pack.id === "biblioteca" ? "Biblioteca" : pack.label })
      await button.scrollIntoViewIfNeeded()
      const rect = await button.boundingBox()
      assert.ok(rect.y >= 0 && rect.y + rect.height <= size.height, "package remains reachable")
      assert.equal(await button.isEnabled(), true)
    }
    await walletDialog.getByRole("button", { name: "Cerrar", exact: true }).click()
    await page.getByRole("button", { name: /Conseguir Tinta/ }).click()
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.evaluate(() => { document.documentElement.style.fontSize = "200%" })
  await walletDialog.getByRole("checkbox", { name: /Acepto las condiciones/ }).scrollIntoViewIfNeeded()
  await page.keyboard.press("Escape")
  assert.equal(await walletDialog.count(), 0)
  await page.evaluate(() => { document.documentElement.style.fontSize = "" })

  await show("commercial")
  await page.getByRole("button", { name: "Revisar acuerdo comercial de esta obra", exact: true }).click()
  const acceptCommercial = page.getByRole("button", { name: "Aceptar acuerdo comercial", exact: true })
  await acceptCommercial.waitFor(); assert.equal(await acceptCommercial.isDisabled(), true)
  assert.equal(await page.getByTestId("commercial-document").evaluate(element => element.scrollWidth <= element.clientWidth), true, "the full agreement, including its edition hash, wraps on mobile")
  await page.evaluate(() => { document.documentElement.scrollTop = 0; document.body.scrollTop = 0; window.scrollTo(0, 0) })
  await page.screenshot({ path: resolve(output, "legal-commercial-agreement-start-mobile.png") })
  await screenshot("commercial-agreement-mobile")
  await page.getByRole("checkbox", { name: /Leí y acepto este acuerdo comercial/ }).check()
  await acceptCommercial.scrollIntoViewIfNeeded()
  await page.screenshot({ path: resolve(output, "legal-commercial-agreement-submit-mobile.png") })
  await acceptCommercial.click()
  await page.getByRole("status").filter({ hasText: "Aceptado por tu cuenta" }).waitFor()
  assert.deepEqual(errors, [])
  console.log("Legal browser QA passed: explicit choices, pending setup, public receipt and restricted-action interface")
} finally { await context.close(); await browser.close(); await vite.close() }
