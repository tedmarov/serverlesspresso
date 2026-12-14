const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { test } = require('node:test')
const { handleRequest } = require('../api')

const post = (body) => ({ routeKey: 'POST /orders', body })
const get = (orderId) => ({
  routeKey: 'GET /orders/{orderId}',
  pathParameters: { orderId }
})
const dependencies = (overrides = {}) => ({
  eventBusName: 'example-bus',
  tableName: 'example-table',
  eventBridge: { send: async () => { throw new Error('Unexpected EventBridge call') } },
  dynamoDB: { send: async () => { throw new Error('Unexpected DynamoDB call') } },
  ...overrides
})

test('create publishes an event and returns an accepted order ID', async () => {
  let command
  const deps = dependencies({
    eventBridge: { send: async (input) => {
      command = input
      return { FailedEntryCount: 0, Entries: [{ EventId: 'example-event' }] }
    } }
  })
  const result = await handleRequest(post(JSON.stringify({ drink: ' Latte ' })), deps)
  const body = JSON.parse(result.body)
  assert.equal(result.statusCode, 202)
  assert.equal(body.status, 'ACCEPTED')
  assert.match(body.orderId, /^[0-9a-f-]{36}$/)
  assert.equal(command.constructor.name, 'PutEventsCommand')
  const entry = command.input.Entries[0]
  assert.equal(entry.EventBusName, 'example-bus')
  assert.equal(entry.Source, 'serverlesspresso.orders')
  assert.equal(entry.DetailType, 'OrderRequested')
  const detail = JSON.parse(entry.Detail)
  assert.equal(detail.orderId, body.orderId)
  assert.equal(detail.drink, 'Latte')
  assert.ok(Number.isFinite(Date.parse(detail.createdAt)))

  const workflow = JSON.parse(readFileSync(join(__dirname, '../workflow.asl.json'), 'utf8'))
  const state = workflow.States[workflow.StartAt]
  assert.equal(state.Resource, 'arn:aws:states:::dynamodb:putItem')
  assert.equal(state.Parameters.Item.orderId['S.$'], '$.detail.orderId')
  assert.equal(state.Parameters.Item.drink['S.$'], '$.detail.drink')
  assert.equal(state.Parameters.Item.createdAt['S.$'], '$.detail.createdAt')
  assert.equal(state.Parameters.Item.status.S, 'CREATED')
})

test('invalid orders are rejected before publishing', async () => {
  for (const body of ['{', 'null', '[]', '{}', '{"drink":"  "}', JSON.stringify({ drink: 'x'.repeat(101) })]) {
    const result = await handleRequest(post(body), dependencies())
    assert.equal(result.statusCode, 400)
  }
})

test('event publication failures are not reported as accepted', async (t) => {
  t.mock.method(console, 'error', () => {})
  const partial = dependencies({ eventBridge: { send: async () => ({
    FailedEntryCount: 1,
    Entries: [{ ErrorCode: 'InternalFailure' }]
  }) } })
  assert.equal((await handleRequest(post('{"drink":"Latte"}'), partial)).statusCode, 503)

  const unavailable = dependencies({ eventBridge: { send: async () => { throw new Error('Unavailable') } } })
  assert.equal((await handleRequest(post('{"drink":"Latte"}'), unavailable)).statusCode, 503)
  const invalidResponse = dependencies({ eventBridge: { send: async () => undefined } })
  assert.equal((await handleRequest(post('{"drink":"Latte"}'), invalidResponse)).statusCode, 503)
  const unexpectedError = dependencies({ eventBridge: { send: async () => { throw null } } })
  assert.equal((await handleRequest(post('{"drink":"Latte"}'), unexpectedError)).statusCode, 503)
})

test('the SAM template routes order events and requires IAM authorization', () => {
  const template = readFileSync(join(__dirname, '../template.yaml'), 'utf8')
  const workflow = template.split('  CreateOrderWorkflow:')[1].split('\nOutputs:')[0]
  assert.match(template, /EnableIamAuthorizer: true\s+DefaultAuthorizer: AWS_IAM/)
  assert.match(workflow, /Type: EventBridgeRule/)
  assert.match(workflow, /EventBusName: !Ref OrdersBus/)
  assert.match(workflow, /source:\s+- serverlesspresso\.orders/)
  assert.match(workflow, /detail-type:\s+- OrderRequested/)
})

test('get reads the created order and handles an order not yet present', async () => {
  const orderId = 'c20e0a01-0d90-4c82-8e90-000000000001'
  let command
  const deps = dependencies({ dynamoDB: { send: async (input) => {
    command = input
    return { Item: {
      orderId: { S: orderId },
      drink: { S: 'Latte' },
      status: { S: 'CREATED' },
      createdAt: { S: '2026-01-01T00:00:00.000Z' }
    } }
  } } })
  const result = await handleRequest(get(orderId), deps)
  assert.equal(result.statusCode, 200)
  assert.deepEqual(JSON.parse(result.body), {
    orderId,
    drink: 'Latte',
    status: 'CREATED',
    createdAt: '2026-01-01T00:00:00.000Z'
  })
  assert.equal(command.constructor.name, 'GetItemCommand')
  assert.deepEqual(command.input.Key, { orderId: { S: orderId } })
  assert.equal(command.input.TableName, 'example-table')
  assert.equal(command.input.ConsistentRead, true)

  const missing = dependencies({ dynamoDB: { send: async () => ({}) } })
  assert.equal((await handleRequest(get(orderId), missing)).statusCode, 404)
  assert.equal((await handleRequest(get('invalid'), dependencies())).statusCode, 400)
})

test('read failures and malformed stored orders are explicit', async (t) => {
  t.mock.method(console, 'error', () => {})
  const orderId = 'c20e0a01-0d90-4c82-8e90-000000000001'
  const unavailable = dependencies({ dynamoDB: { send: async () => { throw new Error('Unavailable') } } })
  assert.equal((await handleRequest(get(orderId), unavailable)).statusCode, 503)
  const malformed = dependencies({ dynamoDB: { send: async () => ({ Item: {} }) } })
  assert.equal((await handleRequest(get(orderId), malformed)).statusCode, 500)
  const invalidResponse = dependencies({ dynamoDB: { send: async () => undefined } })
  assert.equal((await handleRequest(get(orderId), invalidResponse)).statusCode, 503)
})

test('missing AWS resource configuration fails explicitly', async (t) => {
  t.mock.method(console, 'error', () => {})
  const orderId = 'c20e0a01-0d90-4c82-8e90-000000000001'
  assert.equal((await handleRequest(post('{"drink":"Latte"}'), dependencies({ eventBusName: '' }))).statusCode, 500)
  assert.equal((await handleRequest(get(orderId), dependencies({ tableName: '' }))).statusCode, 500)
})
