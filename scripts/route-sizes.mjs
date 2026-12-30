import { gzipSync } from "node:zlib"
import { readFile } from "node:fs/promises"
import path from "node:path"

// Inclusive cost for each direct entry. Follow static imports and attached CSS
// once per route, including the persistent navigation outside the reader.
export async function routeSizes(directory) {
  const manifest = JSON.parse(await readFile(path.join(directory, ".vite/manifest.json"), "utf8"))
  const app = Object.keys(manifest).find(key => /^assets\/App-[\w-]+\.js$/.test(manifest[key].file))
  const shell = ["AppHeader", "CosmicBackground", "OrbSystem"].map(name => `src/components/${name}.tsx`)
  const cache = new Map()
  const result = {}
  for (const name of ["home", "book", "reader"]) {
    const files = new Set()
    function collect(key) {
      const chunk = manifest[key]
      if (!chunk) throw new Error(`Entrada ausente del manifiesto: ${key}`)
      if (files.has(chunk.file)) return
      files.add(chunk.file)
      for (const css of chunk.css ?? []) files.add(css)
      for (const dep of chunk.imports ?? []) collect(dep)
    }
    for (const entry of ["index.html", app, `src/pages/${name}.tsx`]) collect(entry)
    if (name !== "reader") shell.forEach(collect)
    let bytes = 0, gzip = 0
    for (const file of files) {
      if (!cache.has(file)) {
        const data = await readFile(path.join(directory, file))
        cache.set(file, { bytes: data.byteLength, gzip: gzipSync(data, { level: 9 }).byteLength })
      }
      bytes += cache.get(file).bytes
      gzip += cache.get(file).gzip
    }
    result[name] = { bytes, gzip, files: files.size }
  }
  return result
}
