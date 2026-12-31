import test from "node:test"
import assert from "node:assert/strict"
import {
  bootDelays,
  FIRST_BOOT_MIN_MS,
  RETURNING_BOOT_MIN_MS,
  minimumBootDuration,
  normalizeAppPath,
  usesExperienceShell,
} from "../shared/experience-shell"

test("el shell persistente cubre solo la experiencia general", () => {
  for (const route of [
    "/",
    "/library",
    "/profile",
    "/inbox",
    "/editions",
    "/admin",
    "/book/42",
    "/author/ursula",
    "/claim/TLQ-100",
  ]) {
    assert.equal(usesExperienceShell(route), true, `${route} debe usar el shell`)
  }

  for (const route of [
    "/editor",
    "/read/42/7",
    "/sorteo",
    "/tarjetas",
    "/marcos",
    "/admin/diag",
    "/admin/marcos",
    "/admin/fonoteca",
    "/desconocida",
  ]) {
    assert.equal(usesExperienceShell(route), false, `${route} conserva su superficie propia`)
  }
})

test("query, hash y barra final no alteran la selección del shell", () => {
  assert.equal(normalizeAppPath("/library/?genre=fantasia#catalog"), "/library")
  assert.equal(usesExperienceShell("/library/?genre=fantasia#catalog"), true)
  assert.equal(usesExperienceShell("/editor/?chapter=1"), false)
})

test("la carga inicial es deliberada y las siguientes son breves", () => {
  assert.equal(minimumBootDuration(false), FIRST_BOOT_MIN_MS)
  assert.equal(minimumBootDuration(true), RETURNING_BOOT_MIN_MS)
  assert.ok(FIRST_BOOT_MIN_MS > RETURNING_BOOT_MIN_MS)
  assert.ok(RETURNING_BOOT_MIN_MS >= 0)
})

test("el lector, el movimiento reducido y las sesiones ya iniciadas no esperan la portada", () => {
  const immediate = { wait: 0, exit: 0 }
  assert.deepEqual(bootDelays(0, false, false, "/read/42/1"), immediate)
  assert.deepEqual(bootDelays(100, false, true, "/"), immediate)
  assert.deepEqual(bootDelays(0, true, false, "/"), immediate)
  assert.deepEqual(bootDelays(5000, false, false, "/"), immediate)
  const first = bootDelays(0, false, false, "/")
  assert.ok(first.wait + first.exit <= 500)
})
