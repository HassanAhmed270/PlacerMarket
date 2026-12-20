import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const repositoryDir = new URL('../../', import.meta.url)

function read(relative) {
  return readFileSync(new URL(relative, repositoryDir), 'utf8')
}

function readTextFiles(directory) {
  return readdirSync(directory).flatMap((name) => {
    const path = `${directory}/${name}`
    if (statSync(path).isDirectory()) return readTextFiles(path)
    return /\.(?:js|jsx)$/.test(name) ? [readFileSync(path, 'utf8')] : []
  })
}

test('D1: dispute resolve submit builds the exact new payload after step-up', () => {
  const source = read('frontend/src/AdminDisputes.jsx')
  assert.match(source, /createStepUpGrant\('refund\.decide', authenticatorCode\.trim\(\)\)/)
  assert.match(source, /if \(outcome !== 'seller_favor'\)/)
  assert.match(source, /payload\.amount = normalizeDisputeResolutionAmount\(amount\)/)
  assert.match(source, /outcome,/)
  assert.match(source, /reason: reason\.trim\(\)/)
  assert.match(source, /sellerAtFault: outcome === 'seller_favor' \? false : Boolean\(sellerAtFault\)/)
  assert.match(source, /stepUpGrant: stepUp\.grant/)
})

test('D1: backend dispute resolver contract remains unchanged', () => {
  const source = read('backend/src/modules/disputes.service.js')
  assert.match(source, /async function resolveDispute\(disputeId,\s*\{[\s\S]*?\boutcome,\s*[\r\n ]*amount,\s*[\r\n ]*reason,\s*[\r\n ]*sellerAtFault\s*=\s*false,[\s\S]*?stepUpGrant,/)
})

test('D1: inline dispute resolution errors and stale copy contract', () => {
  const source = read('frontend/src/AdminDisputes.jsx')
  assert.match(source, /role="alert"/)
  assert.match(source, /ref=\{errorRef\}/)
  assert.doesNotMatch(source, /records the decision only and moves no money/)
  const frontendSource = readTextFiles(fileURLToPath(new URL('frontend/src/', repositoryDir)))
  assert.equal(frontendSource.some((text) => text.includes('records the decision only and moves no money')), false)
})
