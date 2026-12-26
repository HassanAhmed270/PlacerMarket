import test from 'node:test'
import assert from 'node:assert/strict'
import { limitAdminMessageText, messageOrderLabel, validateAdminMessageDraft } from './adminMessages.js'

const validDirect = {
  type: 'direct',
  recipientId: 'user-1',
  category: 'service',
  subject: 'Support update',
  body: 'Please reply if you need help.',
}

test('admin message draft validation accepts a valid direct message and optional UUID order reference', () => {
    assert.equal(validateAdminMessageDraft({
      ...validDirect,
      orderId: '123e4567-e89b-42d3-a456-426614174000',
    }), '')
})

test('admin message draft validation enforces required fields and Unicode code-point limits', () => {
    assert.equal(validateAdminMessageDraft({ ...validDirect, recipientId: '' }), 'Choose a recipient.')
    assert.equal(validateAdminMessageDraft({ ...validDirect, category: 'other' }), 'Choose a message category.')
    assert.equal(validateAdminMessageDraft({ ...validDirect, subject: '😀'.repeat(121) }), 'Subject must contain 1 to 120 characters.')
    assert.equal(validateAdminMessageDraft({ ...validDirect, body: 'x'.repeat(2001) }), 'Message must contain 1 to 2000 characters.')
})

test('admin message draft validation requires a valid announcement audience', () => {
    assert.equal(validateAdminMessageDraft({
      type: 'announcement',
      audience: 'all_sellers',
      category: 'service',
      subject: 'Service notice',
      body: 'A platform update.',
    }), '')
    assert.equal(validateAdminMessageDraft({
      type: 'announcement',
      audience: 'staff',
      category: 'service',
      subject: 'Service notice',
      body: 'A platform update.',
    }), 'Choose an announcement audience.')
})

test('message input limits count Unicode characters rather than UTF-16 code units', () => {
  assert.equal(limitAdminMessageText('😀'.repeat(3), 2), '😀😀')
})

test('FR-28: related message orders use the first eight order ID characters', () => {
  assert.equal(messageOrderLabel('123e4567-e89b-42d3-a456-426614174000'), 'Order #123E4567')
  assert.equal(messageOrderLabel(''), 'Order reference unavailable')
})
