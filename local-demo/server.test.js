const assert = require('node:assert/strict')
const { once } = require('node:events')
const { test } = require('node:test')
const { createServer } = require('./server')

async function startServer (t) {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve())
  }))
  return `http://127.0.0.1:${server.address().port}`
}

test('a customer can place an order and view its status', async (t) => {
  const base = await startServer(t)
  const page = await fetch(base)
  assert.equal(page.status, 200)
  const html = await page.text()
  const drink = html.match(/<option value="([^"]+)">/)[1]

  const order = await fetch(`${base}/orders`, {
    method: 'POST',
    body: new URLSearchParams({ drink }),
    redirect: 'manual'
  })
  assert.equal(order.status, 303)
  const location = order.headers.get('location')
  assert.match(location, /^\/\?order=/)

  const status = await fetch(`${base}${location}`)
  assert.equal(status.status, 200)
  assert.match(await status.text(), /Order 1<\/h2><p>.* - Created<\/p>/)

  const second = await fetch(`${base}/orders`, {
    method: 'POST',
    body: new URLSearchParams({ drink }),
    redirect: 'manual'
  })
  const secondStatus = await fetch(`${base}${second.headers.get('location')}`)
  assert.match(await secondStatus.text(), /Order 2<\/h2>/)

  const restarted = await startServer(t)
  assert.equal((await fetch(`${restarted}${location}`)).status, 404)
})

test('completing an order leaves other orders unchanged', async (t) => {
  const base = await startServer(t)
  const html = await (await fetch(base)).text()
  const drink = html.match(/<option value="([^"]+)">/)[1]
  const placeOrder = () => fetch(`${base}/orders`, {
    method: 'POST',
    body: new URLSearchParams({ drink }),
    redirect: 'manual'
  })

  const first = await placeOrder()
  const firstLocation = first.headers.get('location')
  const second = await placeOrder()
  const secondLocation = second.headers.get('location')
  const id = new URL(firstLocation, base).searchParams.get('order')
  const completeUrl = `${base}/orders/${id}/complete`

  assert.equal((await fetch(completeUrl)).status, 404)
  const createdPage = await (await fetch(`${base}${firstLocation}`)).text()
  assert.match(createdPage, / - Created<\/p>/)
  assert.ok(createdPage.includes(`action="/orders/${id}/complete"><button type="submit">Complete order</button>`))

  const completed = await fetch(completeUrl, { method: 'POST', redirect: 'manual' })
  assert.equal(completed.status, 303)
  assert.equal(completed.headers.get('location'), firstLocation)
  const completedPage = await (await fetch(`${base}${firstLocation}`)).text()
  assert.match(completedPage, / - Completed<\/p>/)
  assert.doesNotMatch(completedPage, /Complete order<\/button>/)
  assert.match(await (await fetch(`${base}${secondLocation}`)).text(), / - Created<\/p>/)
  assert.equal((await fetch(completeUrl, { method: 'POST', redirect: 'manual' })).status, 303)
  assert.match(await (await fetch(`${base}${firstLocation}`)).text(), / - Completed<\/p>/)
  assert.equal((await fetch(`${base}/orders/missing/complete`, { method: 'POST' })).status, 404)
})

test('invalid orders are rejected without creating an order', async (t) => {
  const base = await startServer(t)
  const invalid = await fetch(`${base}/orders`, {
    method: 'POST',
    body: new URLSearchParams({ drink: 'not on the menu' })
  })
  assert.equal(invalid.status, 400)
  assert.equal((await fetch(`${base}/?order=missing`)).status, 404)

  const oversized = await fetch(`${base}/orders`, {
    method: 'POST',
    body: new URLSearchParams({ drink: 'a'.repeat(4097) })
  })
  assert.equal(oversized.status, 413)

  const wrongType = await fetch(`${base}/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}'
  })
  assert.equal(wrongType.status, 415)
})
