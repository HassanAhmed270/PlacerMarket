import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

const frontendDir = path.resolve(import.meta.dirname, '..')
const repoDir = path.resolve(frontendDir, '..')

test('FR-81d: CI frontend job runs lint, test, build, bundle budget, audit and Lighthouse', () => {
  const workflow = fs.readFileSync(path.join(repoDir, '.github/workflows/backend.yml'), 'utf8')
  const frontend = workflow.slice(workflow.indexOf('  frontend:'), workflow.length)
  const steps = [
    'npm ci',
    'npm run lint',
    'npm test',
    'npm run build',
    'npm run check:bundle',
    'npm audit --omit=dev',
    'npm run check:lighthouse',
  ]
  let previous = -1
  for (const step of steps) {
    const index = frontend.indexOf(`- run: ${step}`)
    assert.ok(index >= 0, `missing frontend step: ${step}`)
    assert.ok(index > previous, `frontend step out of order: ${step}`)
    previous = index
  }
})

test('FR-81d: lighthouse budgets match the owner decision', () => {
  const config = JSON.parse(fs.readFileSync(path.join(frontendDir, 'lighthouserc.json'), 'utf8'))
  assert.equal(config.ci.collect.settings.preset, 'mobile')
  assert.equal(config.ci.collect.numberOfRuns, 3)
  assert.deepEqual(config.ci.assert.assertions['categories:performance'], ['error', { minScore: 0.85 }])
  assert.deepEqual(config.ci.assert.assertions['largest-contentful-paint'], ['error', { maxNumericValue: 2500 }])
  assert.deepEqual(config.ci.assert.assertions['cumulative-layout-shift'], ['error', { maxNumericValue: 0.1 }])
  assert.equal(JSON.stringify(config).includes('upload'), false)
})
