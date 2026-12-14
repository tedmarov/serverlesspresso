const http = require('node:http')
const { randomUUID } = require('node:crypto')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')

const escapeHtml = (value) => value.replace(/[&<>"']/g, (character) => ({
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;'
})[character])

function createServer () {
  const menu = JSON.parse(readFileSync(join(__dirname, '../01-appCore/initDB/initMenuState.JSON'), 'utf8'))
  const drinks = menu.menu.L
    .map(({ M }) => M)
    .filter((drink) => drink.available.BOOL)
    .map((drink) => drink.drink.S)
  const orders = new Map()
  let nextOrderNumber = 1

  return http.createServer((request, response) => {
    const url = new URL(request.url, 'http://localhost')

    if (request.method === 'GET' && url.pathname === '/') {
      const orderId = url.searchParams.get('order')
      const order = orderId ? orders.get(orderId) : undefined
      if (orderId && !order) {
        response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        response.end('Order not found.')
        return
      }

      const options = drinks.map((drink) => `<option value="${escapeHtml(drink)}">${escapeHtml(drink)}</option>`).join('')
      const completeButton = order && order.status === 'Created'
        ? `<form method="post" action="/orders/${encodeURIComponent(orderId)}/complete"><button type="submit">Complete order</button></form>`
        : ''
      const status = order
        ? `<h2>Order ${order.number}</h2><p>${escapeHtml(order.drink)} - ${order.status}</p>${completeButton}`
        : ''
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      response.end(`<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Serverlesspresso local demo</title>
<style>
body { max-width: 36rem; margin: 3rem auto; padding: 0 1rem; font: 1rem/1.5 system-ui, sans-serif; color: #29211c; }
label, select, button { display: block; margin: 0.75rem 0; font: inherit; }
select, button { padding: 0.5rem; }
</style>
</head>
<body>
<h1>Serverlesspresso local demo</h1>
<p>Orders are stored in memory and disappear when the server stops. AWS is not used.</p>
<form method="post" action="/orders">
<label for="drink">Drink</label>
<select id="drink" name="drink">${options}</select>
<button type="submit">Place order</button>
</form>
${status}
</body>
</html>`)
      return
    }

    if (request.method === 'POST' && url.pathname === '/orders') {
      const contentType = (request.headers['content-type'] || '').split(';')[0].trim().toLowerCase()
      if (contentType !== 'application/x-www-form-urlencoded') {
        response.writeHead(415, { 'Content-Type': 'text/plain; charset=utf-8' })
        response.end('Expected form data.')
        request.resume()
        return
      }

      let size = 0
      const chunks = []
      request.on('error', (error) => {
        console.error('Request error:', error.message)
        response.destroy()
      })
      request.on('data', (chunk) => {
        size += chunk.length
        if (size <= 4096) chunks.push(chunk)
      })
      request.on('end', () => {
        if (size > 4096) {
          response.writeHead(413, { 'Content-Type': 'text/plain; charset=utf-8' })
          response.end('Request too large.')
          return
        }

        const form = new URLSearchParams(Buffer.concat(chunks).toString('utf8'))
        const drink = form.get('drink')
        if (!drinks.includes(drink)) {
          response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
          response.end('Select a drink from the menu.')
          return
        }

        const orderId = randomUUID()
        orders.set(orderId, { number: nextOrderNumber++, drink, status: 'Created' })
        response.writeHead(303, { Location: `/?order=${orderId}` })
        response.end()
      })
      return
    }

    const completeMatch = url.pathname.match(/^\/orders\/([^/]+)\/complete$/)
    if (request.method === 'POST' && completeMatch) {
      request.resume()
      const order = orders.get(completeMatch[1])
      if (!order) {
        response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
        response.end('Order not found.')
        return
      }

      order.status = 'Completed'
      response.writeHead(303, { Location: `/?order=${completeMatch[1]}` })
      response.end()
      return
    }

    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    response.end('Not found.')
  })
}

if (require.main === module) {
  createServer().listen(3000, '127.0.0.1', () => {
    console.log('Local demo: http://127.0.0.1:3000')
  })
}

module.exports = { createServer }
