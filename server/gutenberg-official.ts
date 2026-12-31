// Backup uses only the documented machine-readable Project Gutenberg feeds.
// Gutendex remains primary. No scraping the Gutenberg web search, no forged metadata,
// no evasion of its upstream 403. Rights and provided formats come from the exact RDF.
import { catalogMatcher, fold } from "./gutenberg-match"
import { XMLParser } from "fast-xml-parser"
import type { GutenbergBook, GutenbergCatalogPage, GutenbergPerson, GutenbergSort, GutenbergTopic } from "../shared/gutenberg"
import { gutenbergAuthorKey,gutenbergIdFromQuery } from "../shared/gutenberg"
import { browseGutenberg as primaryBrowse,fetchGutenbergBookById as primaryBook,GutenbergSourceError,isGutenbergAssetUrl,gutenbergCover,normalizeGutenbergLanguage } from "./gutenberg"
import {GutenbergCache, GutenbergBusyError} from "./gutenberg-cache"
const official="https://www.gutenberg.org"
const csvUrl=official+"/cache/epub/feeds/pg_catalog.csv.gz"
const unavailable=()=>new GutenbergSourceError("El catálogo de Gutenberg no está disponible temporalmente.")
let primaryDownUntil=0
const catalogCache=new GutenbergCache<GutenbergCatalogPage & {catalogSource:"official-csv";verificationIncomplete?:boolean}>({entries:20,bytes:2_000_000,pending:2,ttl:120_000,staleTtl:1_800_000})
const rdfCache=new GutenbergCache<GutenbergBook|null>({entries:100,bytes:3_000_000,pending:20,ttl:900_000})
let cachedFeed:{bytes:Uint8Array;until:number}|undefined,feedPending:Promise<Uint8Array>|undefined
// The feed is fetched as gzip, with a strict wire and decoded size cap.
async function bytes(url:string,cap:number,ms=15000):Promise<Uint8Array|null>{
 const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),ms)
 try{
  const r=await fetch(url,{redirect:"error",signal:abort.signal})
  if(r.status===404){await r.body?.cancel();return null}
  if(!r.ok||Number(r.headers.get("content-length")||0)>cap){await r.body?.cancel();throw unavailable()}
  if(!r.body)throw unavailable()
  const reader=r.body.getReader(),chunks:Uint8Array[]=[];let total=0
  try{for(;;){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>cap){await reader.cancel();throw unavailable()}chunks.push(value)}}finally{reader.releaseLock()}
  const result=new Uint8Array(total);let offset=0;for(const b of chunks){result.set(b,offset);offset+=b.length}
  return result
 }catch{throw unavailable()}finally{clearTimeout(timer)}
}
const array=(v:any):any[]=>v===undefined||v===null?[]:Array.isArray(v)?v:[v]
const value=(v:any):string=>typeof v==="string"?v:typeof v?.["#text"]==="string"?v["#text"]:""
const int=(v:any):number|null=>/^-?\d{1,7}$/.test(value(v))?Number(value(v)):null
function person(v:any):GutenbergPerson|null{
 const agent=v?.["pgterms:agent"],name=value(agent?.["pgterms:name"]);if(!name||name.length>300)return null
 return {name,birth_year:int(agent["pgterms:birthdate"]),death_year:int(agent["pgterms:deathdate"])}
}
export function parseOfficialRdf(raw:string,id:number):GutenbergBook|null{
 if(/<!DOCTYPE|<!ENTITY/i.test(raw)||raw.length>512_000)throw unavailable()
 let e:any
 try{e=new XMLParser({ignoreAttributes:false,parseTagValue:false,parseAttributeValue:false,trimValues:true,processEntities:true}).parse(raw)?.["rdf:RDF"]?.["pgterms:ebook"]}catch{throw unavailable()}
 if(!e||e["@_rdf:about"]!=="ebooks/"+id)throw unavailable()
 // US public-domain declaration must be explicit. Territorial consent is still required.
 if(value(e["dcterms:rights"]).trim()!=="Public domain in the USA.")return null
 const title=value(e["dcterms:title"]);if(!title||title.length>1000)throw unavailable()
 const authors=array(e["dcterms:creator"]).map(person).filter(Boolean) as GutenbergPerson[]
 const translators=array(e["marcrel:trl"]).map(person).filter(Boolean) as GutenbergPerson[]
 const subjects=array(e["dcterms:subject"]).map(x=>value(x?.["rdf:Description"]?.["rdf:value"])).filter(x=>x&&x.length<=1000)
 const languages=array(e["dcterms:language"]).map(x=>value(x?.["rdf:Description"]?.["rdf:value"])).filter(x=>/^[a-z]{2,3}$/.test(x))
 const bookshelves=array(e["pgterms:bookshelf"]).map(x=>value(x?.["rdf:Description"]?.["rdf:value"])).filter(Boolean)
 const formats:Record<string,string>={}
 for(const f of array(e["dcterms:hasFormat"])){
  const file=f?.["pgterms:file"],href=file?.["@_rdf:about"]
  const mime=array(file?.["dcterms:format"]).map(item=>value(item?.["rdf:Description"]?.["rdf:value"])).find(m=>/^(text\/plain|image\/(jpeg|png))(?:\s*;|$)/i.test(m))
  if(typeof href!=="string"||!mime||!isGutenbergAssetUrl(href,id))continue
  if(/^text\/plain(?:\s*;|$)/i.test(mime)&&/\.txt(?:\.utf-8)?$/i.test(new URL(href).pathname)||/^image\/(?:jpeg|png)$/i.test(mime))formats[mime]=href
 }
 if(!Object.keys(formats).some(k=>/^text\/plain(?:\s*;|$)/i.test(k)))return null
 if(!languages.length||languages.length>30||authors.length>100||translators.length>100)throw unavailable()
 const count=int(e["pgterms:downloads"])??0
 const summary=value(e["pgterms:marc520"])
 return {id,title,authors,translators,subjects:subjects.slice(0,200),languages,bookshelves:bookshelves.slice(0,200),formats,download_count:Math.max(0,count),copyright:false,media_type:"Text",summaries:summary&&summary.length<=20000?[summary]:[]}
}
async function officialBook(id:number){
 if(!Number.isSafeInteger(id)||id<1||id>999999999)return null
 return rdfCache.get(String(id),async()=>{
  const data=await bytes(official+"/cache/epub/"+id+"/pg"+id+".rdf",512_000,12000)
  return data?parseOfficialRdf(new TextDecoder().decode(data),id):null
 })
}
export async function fetchGutenbergBookById(id:number){
 if(Date.now() < primaryDownUntil) return officialBook(id)
 try {
  const primary=await primaryBook(id)
  if(primary) return primary
 } catch (err) {
  if(!(err instanceof GutenbergSourceError)) throw err
  const fallback=await officialBook(id)
  if(fallback) primaryDownUntil=Date.now()+300_000
  return fallback
 }
 return officialBook(id)
}
function splitCsv(line:string){const out:string[]=[];let f="",quoted=false
 for(let i=0;i<line.length;i++){const c=line[i];if(c==='"'){if(quoted&&line[i+1]==='"'){f+='"';i++}else quoted=!quoted}else if(c===","&&!quoted){out.push(f);f=""}else f+=c}out.push(f);if(quoted)throw unavailable();return out}
async function feed(){
 if(cachedFeed&&Date.now()<cachedFeed.until)return cachedFeed.bytes
 if(feedPending)return feedPending
 feedPending=(async()=>{const b=await bytes(csvUrl,8_000_000,25000);if(!b||b[0]!==31||b[1]!==139)throw unavailable();cachedFeed={bytes:b,until:Date.now()+600000};return b})().finally(()=>{feedPending=undefined})
 return feedPending
}
type Options={mode?:"standard"|"flexible";query?:string;author?:string;lang?:string;page?:number;sort?:GutenbergSort;topic?:GutenbergTopic}
const LIMIT=12
// Scan the full official CSV, not a hand-picked list. Only retain the requested
// page's ID candidates. The feed does not contain download ranks or legal rights.
export async function scanOfficialCsv(input:Uint8Array,opts:Options){
 const page=opts.page??1,language=opts.lang||"es",matches=catalogMatcher(opts.query||"",opts.mode==="flexible"),a=fold(gutenbergAuthorKey(opts.author||"")),topic=fold(opts.topic||"")
 const stream=new Response(input).body!.pipeThrough(new DecompressionStream("gzip")).getReader(),decoder=new TextDecoder("utf-8",{fatal:true})
 let pending="",record="",total=0,columns:string[]|null=null,count=0,quoted=false,ordinal=0
 const ids:number[]=[];const offset=(page-1)*LIMIT
 function readRecord(line:string){
  const fields=splitCsv(line)
  if(!columns){columns=fields.map(x=>x.replace(/^\uFEFF/,""));if(!["Text#","Type","Title","Language","Authors","Subjects","Bookshelves"].every(x=>columns!.includes(x)))throw unavailable();return}
  if(fields.length!==columns.length)throw unavailable()
  const get=(key:string)=>fields[columns!.indexOf(key)]||""
  const id=Number(get("Text#"));if(!Number.isSafeInteger(id)||id<1||id>999999999||get("Type")!=="Text")return
  if(id<=ordinal)throw unavailable();ordinal=id
  if(language!=="all"&&!get("Language").split(/[; ,]+/).includes(language))return
  const authorField=get("Authors")
  if(a&&!authorField.split(";").some(p=>{const name=p.replace(/,\s*-?\d.*$/,"");return fold(gutenbergAuthorKey(name))===a}))return
  if(!matches(get("Title"),authorField))return
  if(topic&&!fold(get("Subjects")+" "+get("Bookshelves")).includes(topic))return
  // The official CSV is ordered by ID. Ascending/popular fallback walks the
  // page; descending uses a bounded rolling list only, never a fake rank.
  count++
  if(opts.sort==="descending"){ if(ids.length<=offset+LIMIT-1)ids.push(id);else ids[(count-1)%(offset+LIMIT)]=id }
  else if(count>offset&&count<=offset+LIMIT)ids.push(id)
 }
 function line(s:string){record+=(record?"\n":"")+s;for(const c of s)if(c==='"')quoted=!quoted
  if(record.length>100000)throw unavailable()
  if(!quoted){if(record.trim())readRecord(record);record=""}}
 try{for(;;){const {value:part,done}=await stream.read();if(done)break;total+=part.length;if(total>32_000_000)throw unavailable();pending+=decoder.decode(part,{stream:true});const lines=pending.split(/\r?\n/);pending=lines.pop()||"";for(const l of lines)line(l)}
  pending+=decoder.decode();if(pending)line(pending);if(quoted||record)throw unavailable()
 }finally{await stream.cancel().catch(()=>{});stream.releaseLock()}
 if(!columns)throw unavailable()
 if(opts.sort==="descending"){
  const pageIds:number[]=[]
  for(let i=count-1-offset;i>=0&&pageIds.length<LIMIT;i--)pageIds.push(ids[i%(offset+LIMIT)])
  return {count,ids:pageIds}
 }
 return {count,ids}
}
export async function browseOfficial(opts:Options={}):Promise<GutenbergCatalogPage & {catalogSource:"official-csv";verificationIncomplete?:boolean}>{
 const query=String(opts.query||"").trim().slice(0,120),language=opts.lang==="all"?"all":normalizeGutenbergLanguage(opts.lang||"es"),page=opts.page??1,sort=opts.sort??"popular",topic=opts.topic??""
 if(!Number.isInteger(page)||page<1||page>5000)throw unavailable()
 const normalized={query,author:opts.author||"",lang:language,page,sort,topic,mode:opts.mode}
 const cached=await catalogCache.getWithStatus(JSON.stringify(normalized),async()=>{
  const id=gutenbergIdFromQuery(query)
  const {count,ids}=id?{count:page===1?1:0,ids:page===1?[id]:[]}:await scanOfficialCsv(await feed(),normalized)
  const results:GutenbergBook[]=[]
  let errors=0
  for(let i=0;i<ids.length;i+=4){
   const batch=await Promise.allSettled(ids.slice(i,i+4).map(officialBook))
   for(const item of batch){if(item.status==="rejected"){errors++;continue}const b=item.value
    if(b&&(language==="all"||b.languages.includes(language))&&(!opts.author||b.authors.some(p=>fold(gutenbergAuthorKey(p.name))===fold(gutenbergAuthorKey(opts.author!)))))results.push({...b,coverUrl:gutenbergCover(b),requestedLanguage:language,languageMatch:b.languages.includes(language)?b.languages.length>1?"multilingual":"exact":"alternative"})
   }
  }
  // Return verified matches when a separate RDF request fails, with a visible
  // incomplete-verification notice. Never return the unverified book or fake zero.
  if(errors&&!results.length)throw unavailable()
  return {query,language,page,sort,topic,flexible:opts.mode==="flexible",count:id?results.length:count,previousPage:page>1?page-1:null,nextPage:!id&&count>page*LIMIT&&page<5000?page+1:null,results,catalogSource:"official-csv",...(errors?{verificationIncomplete:true}:{})}
 }, error=>error instanceof GutenbergSourceError || error instanceof GutenbergBusyError)
 return {...cached.value,cacheStatus:cached.stale?"stale" as const:"fresh" as const,fetchedAt:cached.fetchedAt}
}
export async function browseGutenberg(opts:Options={}):Promise<GutenbergCatalogPage>{
 if(opts.mode==="flexible" || Date.now()<primaryDownUntil)return browseOfficial(opts)
 try{
  return await primaryBrowse(opts)
 }catch(e){
  if(!(e instanceof GutenbergSourceError))throw e
  const fallback=await browseOfficial(opts)
  primaryDownUntil=Date.now()+300000
  return fallback
 }
}
export async function searchGutenberg(query:string,lang="es"){
 const p=await browseGutenberg({query,lang});if(p.results.length)return p.results
 return (await browseGutenberg({query,lang:"all"})).results.map(b=>({...b,requestedLanguage:lang,languageMatch:b.languages.includes(lang)?b.languages.length>1?"multilingual" as const:"exact" as const:"alternative" as const}))
}
