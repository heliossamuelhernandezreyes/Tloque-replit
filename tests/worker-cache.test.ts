import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { runInNewContext } from "node:vm"

function harness(caches: object, fetch: () => Promise<Response>) {
  const listeners: Record<string, (event: object) => void> = {}
  const origin = "https://fixture.invalid"
  runInNewContext(readFileSync("client/public/sw.js", "utf8"), {
    self: { location: { origin }, addEventListener: (name: string, cb: (e: object) => void) => { listeners[name] = cb } },
    caches, fetch, URL, Response,
  })
  return (pathname: string, mode = "navigate", method = "GET") => {
    const writes: Promise<void>[] = []
    let response: Promise<Response> | undefined
    listeners.fetch({
      request: { method, url: new URL(pathname, origin).href, mode, destination: "script" },
      waitUntil: (work: Promise<void>) => writes.push(work),
      respondWith: (work: Promise<Response>) => { response = work },
    })
    return { response, writes }
  }
}

test("la cuota agotada y la caché bloqueada conservan la respuesta de red", async () => {
  const fail = async () => { throw new Error("storage unavailable") }
  for (const open of [fail, async () => ({ put: fail, match: fail })]) {
    const send = harness({ open, match: fail }, async () => new Response("fresh"))
    for (const path of ["/read/1/1", "/assets/reader.js", "/assets/print.worker-v1.js"]) {
      const event = send(path, path.startsWith("/assets") ? "cors" : "navigate")
      assert.equal(await (await event.response)?.text(), "fresh")
      assert.equal(event.writes.length, 1)
      await Promise.all(event.writes)
    }
  }
})

test("una escritura lenta no bloquea el lector y una caída de red recupera el inicio", async () => {
  let finish!: () => void
  const pending = new Promise<void>(resolve => { finish = resolve })
  const open = async () => ({ put: () => pending, match: async () => new Response("offline") })
  const send = harness({ open }, async () => new Response("online"))
  const event = send("/read/1/1")
  assert.equal(await (await event.response)?.text(), "online")
  finish()
  await Promise.all(event.writes)
  const fail = harness({ open }, async () => { throw new Error("offline") })
  assert.equal(await (await fail("/").response)?.text(), "offline")
})

test("la API, los POST, otros orígenes y respuestas parciales quedan fuera de la caché", async () => {
  const send = harness({}, async () => new Response("data", { status: 206 }))
  for (const path of ["/api", "/api/books/1", "/API/books/1", "https://outside.invalid/a.js"]) {
    assert.equal(send(path).response, undefined)
  }
  assert.equal(send("/", "navigate", "POST").response, undefined)
  const event = send("/assets/a.js", "cors")
  assert.equal((await event.response)?.status, 206)
  assert.equal(event.writes.length, 0)
})
