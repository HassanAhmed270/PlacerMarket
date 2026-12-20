import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

test('FR-83c: auth, listing, and favorite pilots use the toast foundation', async () => {
  const [auth, listing, detail, customer] = await Promise.all([
    readFile(new URL('../AuthScreen.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../ListingWorkspace.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../PublicListingDetail.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../CustomerWorkspace.jsx', import.meta.url), 'utf8'),
  ])

  assert.match(auth, /useToast/)
  assert.match(auth, /toast\.fromError\(cause, 'login'\)/)
  assert.match(listing, /toast\.success\('Saved as draft'\)/)
  assert.match(listing, /toast\.success\('Draft deleted'\)/)
  assert.match(listing, /toast\.fromError\(cause, 'listing\.save'\)/)
  assert.match(listing, /toast\.fromError\(cause, 'listing\.delete'\)/)
  assert.match(detail, /toast\.fromError\(cause, 'favorite'\)/)
  assert.match(detail, /label: 'View saved'.*href: '\/favorites'/)
  assert.match(customer, /toast\.fromError\(cause, 'favorite'\)/)
  assert.match(customer, /label: 'View saved'.*href: '\/favorites'/)
})

test('FR-83c: pilot handlers keep validation inline and operational errors toast-only', async () => {
  const [auth, listing, detail, customer] = await Promise.all([
    readFile(new URL('../AuthScreen.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../ListingWorkspace.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../PublicListingDetail.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../CustomerWorkspace.jsx', import.meta.url), 'utf8'),
  ])
  for (const source of [auth, listing, detail, customer]) {
    assert.match(source, /inlineValidation/)
  }
  assert.match(auth, /code === 'invalid_credentials'/)
  assert.match(listing, /setError\(''\)/)
  assert.match(listing, /setDraftDeleteError\(''\)/)
  assert.match(detail, /setActionError\(''\)/)
  assert.match(customer, /setError\(''\)/)
})
