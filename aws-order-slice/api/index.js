const { randomUUID } = require('node:crypto')
const { DynamoDBClient, GetItemCommand } = require('@aws-sdk/client-dynamodb')
const { EventBridgeClient, PutEventsCommand } = require('@aws-sdk/client-eventbridge')

const dynamoDB = new DynamoDBClient()
const eventBridge = new EventBridgeClient()

const respond = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  body: JSON.stringify(body)
})

async function handleRequest (event, { dynamoDB, eventBridge, tableName, eventBusName }) {
  if (event.routeKey === 'POST /orders') {
    if (typeof event.body !== 'string' || event.isBase64Encoded) {
      return respond(400, { error: 'Expected a JSON order.' })
    }

    let order
    try {
      order = JSON.parse(event.body)
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      return respond(400, { error: 'Expected a JSON order.' })
    }

    if (!order || Array.isArray(order) || typeof order.drink !== 'string' ||
        !order.drink.trim() || order.drink.trim().length > 100) {
      return respond(400, { error: 'Provide a drink of 1 to 100 characters.' })
    }
    if (!eventBusName) {
      console.error('EVENT_BUS_NAME is not configured.')
      return respond(500, { error: 'Order service is not configured.' })
    }

    const orderId = randomUUID()
    const detail = { orderId, drink: order.drink.trim(), createdAt: new Date().toISOString() }
    let result
    try {
      result = await eventBridge.send(new PutEventsCommand({
        Entries: [{
          EventBusName: eventBusName,
          Source: 'serverlesspresso.orders',
          DetailType: 'OrderRequested',
          Detail: JSON.stringify(detail)
        }]
      }))
    } catch (error) {
      console.error('EventBridge request failed:', error?.name || 'Unknown error')
      return respond(503, { error: 'Unable to accept order.' })
    }

    if (result?.FailedEntryCount !== 0 || !result.Entries?.[0]?.EventId) {
      console.error('EventBridge did not accept the order event.')
      return respond(503, { error: 'Unable to accept order.' })
    }
    return respond(202, { orderId, status: 'ACCEPTED' })
  }

  if (event.routeKey === 'GET /orders/{orderId}') {
    const orderId = event.pathParameters?.orderId
    if (typeof orderId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(orderId)) {
      return respond(400, { error: 'Invalid order ID.' })
    }
    if (!tableName) {
      console.error('ORDERS_TABLE is not configured.')
      return respond(500, { error: 'Order service is not configured.' })
    }

    let result
    try {
      result = await dynamoDB.send(new GetItemCommand({
        TableName: tableName,
        Key: { orderId: { S: orderId } },
        ConsistentRead: true
      }))
    } catch (error) {
      console.error('DynamoDB request failed:', error?.name || 'Unknown error')
      return respond(503, { error: 'Unable to read order.' })
    }

    if (!result || typeof result !== 'object') {
      console.error('DynamoDB returned an invalid response.')
      return respond(503, { error: 'Unable to read order.' })
    }
    if (!result.Item) return respond(404, { error: 'Order not found.' })
    const item = result.Item
    if (item.orderId?.S !== orderId || typeof item.drink?.S !== 'string' ||
        item.status?.S !== 'CREATED' || typeof item.createdAt?.S !== 'string') {
      console.error('Stored order is malformed.')
      return respond(500, { error: 'Unable to read order.' })
    }
    return respond(200, {
      orderId,
      drink: item.drink.S,
      status: item.status.S,
      createdAt: item.createdAt.S
    })
  }

  return respond(404, { error: 'Not found.' })
}

exports.handleRequest = handleRequest
exports.handler = (event) => handleRequest(event, {
  dynamoDB,
  eventBridge,
  tableName: process.env.ORDERS_TABLE,
  eventBusName: process.env.EVENT_BUS_NAME
})
