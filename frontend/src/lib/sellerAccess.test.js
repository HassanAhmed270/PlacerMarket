import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canAccessSellerStudio, getSellerChecklist } from './sellerAccess.js'

test('FR-08: only seller and staff roles can access the seller studio', () => {
  assert.equal(canAccessSellerStudio('buyer'), false)
  assert.equal(canAccessSellerStudio('seller'), true)
  assert.equal(canAccessSellerStudio('admin'), true)
  assert.equal(canAccessSellerStudio('moderator'), true)
})

test('FR-08: the onboarding checklist reflects email, city, and every application state', () => {
  const incomplete = getSellerChecklist({ emailVerified: false, cityId: null }, null)
  assert.deepEqual(incomplete.map(({ id, complete, status }) => ({ id, complete, status })), [
    { id: 'email', complete: false, status: undefined },
    { id: 'city', complete: false, status: undefined },
    { id: 'application', complete: undefined, status: 'none' },
  ])

  const verified = getSellerChecklist({ emailVerified: true, cityId: 'city-1', cityName: 'Karachi' }, { status: 'pending' })
  assert.equal(verified[0].complete, true)
  assert.equal(verified[1].complete, true)
  assert.equal(verified[1].cityName, 'Karachi')
  assert.equal(verified[2].status, 'pending')
  assert.equal(getSellerChecklist({}, { status: 'rejected', rejection_reason: 'Please provide more detail.' })[2].reason, 'Please provide more detail.')
  assert.equal(getSellerChecklist({}, { status: 'approved' })[2].status, 'approved')
})
