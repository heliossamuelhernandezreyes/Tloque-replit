import test from "node:test"
import assert from "node:assert/strict"
import { gzipSync } from "node:zlib"
import { catalogMatcher } from "../server/gutenberg-match"
import { scanOfficialCsv, parseOfficialRdf, browseGutenberg, fetchGutenbergBookById } from "../server/gutenberg-official"

const csv = gzipSync(["Text#,Type,Issued,Title,Language,Authors,Subjects,LoCC,Bookshelves",
 ...Array.from({length:30}, (_,i)=> (901+i)+',Text,1900-01-01,"La Ilíada, ficticia",es,"Author, Example, 1800-1850",Epic poetry,,Poetry'),
 "931,Text,2010,Other,en,Other,Fiction,,Fiction", "932,Sound,2000,Audio,es,Other,Poetry,,Poetry"].join("\r\n"))
const rdf=(id:number)=> `<rdf:RDF><pgterms:ebook rdf:about="ebooks/${id}"><dcterms:title>La Ilíada, ficticia</dcterms:title><dcterms:rights>Public domain in the USA.</dcterms:rights><dcterms:creator><pgterms:agent><pgterms:name>Author, Example</pgterms:name></pgterms:agent></dcterms:creator><dcterms:language><rdf:Description><rdf:value>es</rdf:value></rdf:Description></dcterms:language><dcterms:hasFormat><pgterms:file rdf:about="https://www.gutenberg.org/cache/epub/${id}/pg${id}.txt"><dcterms:format><rdf:Description><rdf:value>text/plain; charset=utf-8</rdf:value></rdf:Description></dcterms:format></pgterms:file></dcterms:hasFormat></pgterms:ebook></rdf:RDF>`

test("combinaciones de autor y título toleran tildes, orden, fragmentos y una errata larga",()=>{
  const match=(q:string)=>catalogMatcher(q,true)("Don Quijote de la Mancha","Cervantes Saavedra, Miguel de")
  assert.ok(match("cervant mancha"));assert.ok(match("el Quijtoe de Cervantes"));assert.ok(match("qijote"))
  assert.ok(match("manchá miguel"));assert.ok(!match("quijtoe cervanets"));assert.ok(!match("cervantes norte"))
  assert.ok(!catalogMatcher("12345",true)("12346",""));assert.ok(!catalogMatcher("quijtoe")("Quijote",""))
})
test("fuente oficial paginada, idioma y tema, sin mezclar tipos de recurso",async()=>{
  const opts = {query:"de la iliads",mode:"flexible" as const,lang:"es",topic:"poetry" as const,author:"Example Author"}
  assert.deepEqual((await scanOfficialCsv(csv,opts)).ids,Array.from({length:12},(_,i)=>901+i))
  assert.deepEqual((await scanOfficialCsv(csv,{...opts,sort:"descending",page:2})).ids,Array.from({length:12},(_,i)=>918-i))
  assert.deepEqual((await scanOfficialCsv(csv,{...opts,sort:"descending",page:3})).ids,[906,905,904,903,902,901])
  assert.equal((await scanOfficialCsv(csv,{...opts,lang:"en"})).count,0)
  assert.equal((await scanOfficialCsv(csv,{...opts,topic:"fiction"})).count,0)
})
test("cada ficha requiere ID correcto, derechos explícitos y archivos de la misma edición",()=>{
  assert.equal(parseOfficialRdf(rdf(901),901)?.id,901)
  assert.equal(parseOfficialRdf(rdf(901).replace("Public domain in the USA.","Unknown"),901),null)
  assert.equal(parseOfficialRdf(rdf(901).replace("epub/901","epub/902"),901),null)
  assert.equal(parseOfficialRdf(rdf(901).replace("www.gutenberg.org","untrusted.invalid"),901),null)
  assert.throws(()=>parseOfficialRdf(rdf(901),902))
  assert.throws(()=>parseOfficialRdf("<!DOCTYPE x>"+rdf(901),901))
})
test("si el proveedor principal no responde, solo muestra los registros comprobados",async t=>{
  const calls:string[]=[]
  t.mock.method(globalThis,"fetch",async (path:string)=>{
    const url=new URL(path);calls.push(path)
    if(url.hostname==="gutendex.com") return new Response("",{status:503})
    if(path.endsWith(".csv.gz")) return new Response(csv)
    const id=Number(url.pathname.match(/pg(\d+)\.rdf/)?.[1])
    if(id===902) return new Response("",{status:503})
    if(id===903) return new Response(rdf(id).replace("Public domain in the USA.","Unknown"))
    return new Response(rdf(id))
  })
  const page=await browseGutenberg({query:"la iliada",lang:"es"})
  assert.equal(page.catalogSource,"official-csv");assert.ok(page.verificationIncomplete)
  assert.equal(page.results.length,10)
  assert.equal((await fetchGutenbergBookById(901))?.id,901)
  assert.equal(calls.filter(p=>p.includes("gutendex")).length,1)
  assert.equal(calls.filter(p=>p.endsWith("901.rdf")).length,1)
})
