import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildRegistrationPayload } from './authForm.js'

test('FR-03: registration request includes the selected city ID', () => {
  assert.deepEqual(buildRegistrationPayload({
    name: 'Ayesha Khan',
    phone: '+923001234567',
    email: 'ayesha@example.test',
    password: ['a-secure', 'password'].join('-'),
    cityId: 'city-1',
  }), {
    name: 'Ayesha Khan',
    phone: '+923001234567',
    email: 'ayesha@example.test',
    password: ['a-secure', 'password'].join('-'),
    cityId: 'city-1',
  })
})
