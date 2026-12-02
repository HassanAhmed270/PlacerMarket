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
    'node scripts/build-header-configs.js --check',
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

test('FR-81d: Lighthouse runs only in the frontend workflow job', () => {
  const workflow = fs.readFileSync(path.join(repoDir, '.github/workflows/backend.yml'), 'utf8')
  const jobsSection = workflow.split(/^jobs:\s*$/m)[1]
  assert.ok(jobsSection, 'workflow must define jobs')
  const jobs = jobsSection
    .split(/(?=^  [A-Za-z0-9_-]+:\s*$)/m)
    .map((block) => ({
      name: block.match(/^  ([A-Za-z0-9_-]+):\s*$/m)?.[1],
      block,
    }))
    .filter((job) => job.name)
  const lighthouseJobs = jobs
    .filter(({ block }) => /^      - run: npm run check:lighthouse\s*$/m.test(block))
    .map(({ name }) => name)
  assert.deepEqual(lighthouseJobs, ['frontend'])
})

test('FR-81d: frontend CI supplies the production API URL', () => {
  const workflow = fs.readFileSync(path.join(repoDir, '.github/workflows/backend.yml'), 'utf8')
  const frontend = workflow.slice(workflow.indexOf('  frontend:'), workflow.length)
  assert.match(frontend, /^    env:\s*$/m)
  assert.match(frontend, /^      VITE_API_BASE_URL: http:\/\/localhost:3000\/api\s*$/m)
})

test('FR-81d: lighthouse budgets match the owner decision', () => {
  const config = JSON.parse(fs.readFileSync(path.join(frontendDir, 'lighthouserc.json'), 'utf8'))
  assert.equal(config.ci.collect.settings.formFactor, 'mobile')
  assert.equal(config.ci.collect.numberOfRuns, 3)
  assert.deepEqual(config.ci.assert.assertions['categories:performance'], ['error', { minScore: 0.85 }])
  assert.deepEqual(config.ci.assert.assertions['largest-contentful-paint'], ['error', { maxNumericValue: 2500 }])
  assert.deepEqual(config.ci.assert.assertions['cumulative-layout-shift'], ['error', { maxNumericValue: 0.1 }])
  assert.equal(JSON.stringify(config).includes('upload'), false)
})
