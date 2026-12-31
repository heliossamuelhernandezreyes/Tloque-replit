import test from "node:test"
import assert from "node:assert/strict"
import { pulseSnapshot, registerReading } from "../shared/pulse"
import { editionKey, saveMarks, savePlace } from "../shared/reading-place"
import { pinEdition, editionShelf } from "../shared/edition-shelf"
import { moveSection, splitSection, joinSections, reviewManuscript } from "../shared/manuscript-tools"
import { detectChapters, fitGutenbergChapters } from "../shared/chapter-ingest"

const area = () => {
  const data = new Map<string, string>()
  return { data, getItem: (k:string) => data.get(k) ?? null, setItem:(k:string,v:string)=>{data.set(k,v)}, keys:()=>[...data.keys()] }
}
const first = { id:32, title:"La luz", genre:"fantasia", revision:3, isClassic:true, chapters:[{content:"PRIVADO"}] }
const catalog = [first, { id:34, title:"La noche", genre:"terror" }, { id:35, title:"El alba", genre:"terror" }]
const now = new Date(2026,11,31,12)
test("abrir Tu Pulso no crea racha ni atribuye al lector el catálogo",()=>{
  const db = area()
  for(let i=0;i<3;i++) {
    const result = pulseSnapshot(db,catalog,[],now)
    assert.equal(result.favorite, undefined)
    assert.equal(result.days,0)
    assert.equal(result.readings.length,0)
    assert.equal(db.data.size,0)
  }
})

test("racha por día local, sin doble conteo ni datos privados en actividad",()=>{
  const db=area()
  registerReading(db,first,3,now)
  registerReading(db,first,3,now)
  const next = new Date(2027,0,1,21)
  registerReading(db,first,3,next)
  const snapshot = pulseSnapshot(db,catalog,[],next)
  assert.equal(snapshot.favorite,first.genre)
  assert.equal(snapshot.days,2)
  assert.equal(snapshot.week.filter(d=>d.active).length,2)
  assert.equal(snapshot.readings.length,1)
  assert.equal(snapshot.suggestions.length,2)
  assert.equal(pulseSnapshot(db,[],[],new Date(2027,0,3)).days,0)
  assert.ok(!JSON.stringify([...db.data]).includes("PRIVADO"))
})

test("el acceso global, el progreso del primer capítulo y los marcadores son independientes por cuenta",()=>{
  const db=area(), other=area()
  registerReading(db,first,3,now)
  const point={chapter:0, paragraph:21, fraction:.2, progress:.54}
  saveMarks(db,editionKey(first),[point]);savePlace(db,editionKey(first),point)
  db.setItem("reading_chapter_32","0")
  db.setItem("reading_completed_34","true")
  db.setItem("lastReading","/read/34/2")
  const result=pulseSnapshot(db,catalog,[],now)
  assert.equal(result.readings[0].path,"/read/34/2")
  assert.equal(result.readings[1].path,"/read/32/1")
  assert.equal(result.readings[1].percent,18)
  assert.equal(result.readings[1].markCount,1)
  assert.equal(result.finished,1)
  assert.equal(pulseSnapshot(other, catalog).readings.length,0)
})

test("borradores sin duplicados y ediciones públicas ajenas fuera de la autoría",()=>{
  const db=area()
  db.setItem("novareads_drafts",JSON.stringify([{id:1,status:"draft"},{id:2,status:"draft"}]))
  db.setItem("novareads_saved","corrupt")
  db.setItem("novareads_streak","[]")
  db.setItem("lastReading","https://example.invalid/")
  const result=pulseSnapshot(db,[],[{id:1,status:"published"}, {id:40,status:"draft",isClassic:true}])
  assert.equal(result.published,1);assert.equal(result.drafts.length,1);assert.equal(result.drafts[0].id,"2")
  assert.equal(result.last,null)
})
test("la lista de Gutenberg guarda referencias y vuelve a validar la edición al abrirla",()=>{
  const db=area()
  const ref={gutenbergId:32, title:"Prueba", author:"Inventado", previewText:"texto privado",existingStatus:"draft"}
  assert.equal(pinEdition(db,ref,true),"ok")
  assert.equal(pinEdition(db,ref,true),"ok")
  assert.deepEqual(editionShelf(db),[{gutenbergId:32, title:"Prueba",author:"Inventado"}])
  assert.deepEqual(editionShelf(area()),[])
  assert.equal(pinEdition(db,ref,false),"ok")
  assert.deepEqual(editionShelf(db),[])
})

const sections = [{ title:"Uno", content:"Ella 🌔 volvió" }, { title:"Dos", content:"Él siguió" }]
test("editar estructura conserva el texto y los títulos sin mutar el original",()=>{
  const moved=moveSection(sections,0,1)
  assert.equal(moved[1].title,"Uno")
  assert.equal(moveSection(sections,1,2),sections)
  const split=splitSection(sections,0,8)
  assert.equal(split[0].content+split[1].content,sections[0].content)
  assert.equal(splitSection(sections,0,6),sections)
  assert.equal(splitSection(sections,1,0),sections)
  assert.equal(splitSection(Array(500).fill(sections[0]),0,2).length,500)
  assert.equal(joinSections(sections,0)[0].content,"Ella 🌔 volvió\n\nDos\n\nÉl siguió")
  assert.equal(sections.length,2)
})
test("un cuento breve sin portada puede avanzar. Se distinguen avisos y tamaños inválidos",()=>{
  const book={title:"Un cuento",synopsis:"Una idea.",chapters:[{title:"",content:"Fin."}]}
  const valid=reviewManuscript(book)
  assert.equal(valid.errors.length,0)
  assert.equal(valid.words,1)
  assert.equal(valid.warnings.length,0)
  const report=reviewManuscript({...book,title:"",chapters:[...sections,{title:"Dos",content:""},{title:"Tres",content:"�"}]})
  assert.equal(report.errors.length,1)
  assert.equal(report.warnings.length,3)
  assert.equal(report.warnings[0].section,2)
  assert.ok(reviewManuscript({...book,chapters:[{title:"x".repeat(201),content:"texto"}]}).errors.length)
})
test("el índice impreso permanece en las páginas iniciales, sin capítulos fantasma",()=>{
  const text="Prólogo\n\nÍNDICE\nCAPÍTULO I .... 1\nCAPÍTULO II .... 3\n\nCAPÍTULO I\nComienzo\nParte de la casa seguía en pie.\nCAPÍTULO II\nFin."
  const sections=fitGutenbergChapters(detectChapters(text))
  assert.deepEqual(sections.map(c=>c.title),["Páginas iniciales","CAPÍTULO I","CAPÍTULO II"])
  assert.match(sections[0].content,/CAPÍTULO II .... 3/)
  assert.match(sections[1].content,/Parte de la casa/)
  assert.equal(sections[2].content,"Fin.")
})

test("los capítulos largos con número corto y los cortes de imprenta conservan todo el texto",()=>{
  const heading="Capítulo IV. Donde la viajera encuentra de nuevo al guardián de la entrada"
  const second="Capítulo VII. " + "Una historia sobre un pueblo distante y sus tradiciones ".repeat(2).trim()
  const original = ["Una nota antes de que el","libro esté listo.", "", heading,"del valle", "", "La tarde caía.", "parte del río seguía helada.", "", second,"Fin."].join("\n")
  const parts=detectChapters(original,"es",true)
  assert.deepEqual(parts.map(s=>s.title),["Páginas iniciales",heading+" del valle",second])
  assert.equal(parts[1].content,"La tarde caía.\nparte del río seguía helada.")
  assert.equal(parts[2].content,"Fin.")
  assert.ok(detectChapters(original,"es")[1].content.startsWith("del valle"))
  const onlyParagraph = heading + "\nun párrafo breve\n\nCapítulo V\nFinal"
  assert.equal(detectChapters(onlyParagraph,"es",true)[0].content,"un párrafo breve")
  const first = "Capítulo primero. " + "En la vieja ciudad ".repeat(3).trim()
  assert.equal(detectChapters(first+"\nInicio\nCapítulo II\nFin.","es",true).length,2)
})
