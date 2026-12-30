import test from "node:test"
import assert from "node:assert/strict"
import { priceFor, authorShareFor, TINTA_PACKS } from "../server/payments"
import { economicQuote, settlementWindow, COMMERCIAL_AUTHOR_CENTS } from "../shared/commerce"
import { editionPrice } from "../shared/pricing"
import { paidFunding, displayTinta } from "../shared/tinta"

test("Una recarga de $20 cubre un libro, dos cuentos o una licencia comercial", () => {
  assert.deepEqual(TINTA_PACKS.map(pack => [pack.id, displayTinta(pack.tinta), pack.cents]), [
    ["entrada", 200, 2000], ["gota", 300, 3000], ["tintero", 400, 4000],
    ["biblioteca", 1000, 10000], ["archivo", 2000, 20000],
  ])
  for (const pack of TINTA_PACKS) assert.equal(displayTinta(pack.tinta) * 10, pack.cents)
  const first = TINTA_PACKS[0]
  assert.equal(first.cents, 2000)
  assert.equal(displayTinta(first.tinta), 200)
  for (const type of ["story","book","saga"]) for (const kind of ["support","sale"] as const) {
    const short = type === "story" && kind === "support"
    const rate = priceFor(kind,{type})
    assert.deepEqual(rate,editionPrice(kind,type === "story"))
    assert.equal(rate.cents,short ? 1000 : 2000)
    assert.equal(displayTinta(rate.tinta),short ? 100 : 200)
    for (const provider of ["tinta","stripe"] as const) {
      const result=economicQuote({provider,bookId:1,workHash:"test",agreementId:1,agreementHash:"example",kind,
        currency:"mxn",units:rate.tinta,nominalCents:rate.cents,holdDays:30,minimumCents:10000,
        availableBackingCents:2000,walletFunding:paidFunding(first.tinta,first.cents),
        authorShareBps:authorShareFor(kind,{type},provider==="stripe"?"money":"tinta")*10000,
        ...(kind==="sale"?{fixedAuthorCents:COMMERCIAL_AUTHOR_CENTS}:{})})
      const expectedAuthor = kind === "sale" ? 1800
        : provider === "stripe" ? (short ? 300 : 1000) : (short ? 500 : 1800)
      assert.equal(result.authorCents, expectedAuthor)
      assert.equal(result.platformCents, rate.cents - expectedAuthor)
      assert.equal(result.authorCents+result.platformCents,rate.cents)
    }
  }
})

test("los plazos de las compras anteriores siguen vigentes", () => {
  const old=settlementWindow("2026-11-09",{version:"2026-11-09.1",holdDays:30,minimumCents:10000},{holdDays:7,minimumCents:1000})
  assert.equal(old.frozen,true)
  assert.equal(old.holdDays,30)
  assert.equal(old.minimumCents,10000)
  assert.equal(settlementWindow("2026-12-30", { version: "2026-12-30.1", holdDays: 30, minimumCents: 10000 }, { holdDays: 7, minimumCents: 1000 }).frozen, true)
})
