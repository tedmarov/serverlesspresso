const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { test } = require('node:test')

const workflow = JSON.parse(readFileSync(join(__dirname, '../statemachine/op.asl.json'), 'utf8'))
const generate = workflow.States['Generate Order Number']

test('order numbers use an atomic increment scoped to the event', () => {
  assert.equal(generate.Resource, 'arn:aws:states:::dynamodb:updateItem')
  assert.equal(generate.Parameters.TableName, '${CountingTableName}')
  assert.equal(generate.Parameters.Key.PK['S.$'], "States.Format('orderID-{}', $.detail.bucket.eventId)")
  assert.equal(generate.Parameters.UpdateExpression, 'set IDvalue = IDvalue + :val')
  assert.deepEqual(generate.Parameters.ExpressionAttributeValues, { ':val': { N: '1' } })
  assert.equal(generate.Parameters.ReturnValues, 'UPDATED_NEW')
})

test('the workflow uses the counting table defined by the app stack', () => {
  const template = readFileSync(join(__dirname, '../../../01-appCore/template.yaml'), 'utf8')
  const stateMachine = template.split('  OrderProcessorStateMachine:')[1].split('      Events:')[0]
  assert.match(stateMachine, /^\s+CountingTableName: !Ref CountingTable\s*$/m)
})

test('the updated order number reaches the awaiting-completion event', () => {
  assert.equal(generate.ResultPath, '$.Order.Payload')
  assert.equal(generate.ResultSelector['orderNumber.$'], '$.Attributes.IDvalue.N')
  const next = workflow.States[generate.Next]
  assert.equal(next.Parameters.Entries[0].DetailType, 'OrderProcessor.WaitingCompletion')
  assert.equal(next.Parameters.Entries[0].Detail['orderNumber.$'], '$.Order.Payload.orderNumber')
})
