import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  addToast,
  dismissToast,
  initialToastState,
  pauseToast,
  resumeToast,
  createToast,
  toastReducer,
} from './toastState.js'

test('FR-83c: toast reducer keeps at most three visible and queues the rest', () => {
  let state = initialToastState
  state = addToast(state, createToast('success', 'One'))
  state = addToast(state, createToast('info', 'Two'))
  state = addToast(state, createToast('warning', 'Three'))
  state = addToast(state, createToast('error', 'Four'))
  assert.equal(state.visible.length, 3)
  assert.equal(state.queue.length, 1)
  assert.equal(state.visible[0].title, 'Two')
  state = dismissToast(state, state.visible[0].id)
  assert.equal(state.visible.length, 3)
  assert.equal(state.visible.at(-1).title, 'One')
})

test('FR-83c: oldest non-error is dropped before an error when visible is full', () => {
  let state = initialToastState
  state = addToast(state, createToast('error', 'Error'))
  state = addToast(state, createToast('success', 'Success'))
  state = addToast(state, createToast('error', 'Error two'))
  state = addToast(state, createToast('error', 'Error three'))
  assert.equal(state.visible.length, 3)
  assert.equal(state.visible.some((item) => item.title === 'Error'), true)
  assert.equal(state.queue[0].title, 'Success')
})

test('FR-83c: identical consecutive success toasts merge', () => {
  let state = initialToastState
  state = addToast(state, createToast('success', 'Saved'))
  state = addToast(state, createToast('success', 'Saved'))
  assert.equal(state.visible.length, 1)
})

test('FR-83c: success, info and warning auto-dismiss; errors persist', () => {
  for (const tone of ['success', 'info', 'warning']) {
    const toast = createToast(tone, 'Test')
    assert.equal(toast.duration, 5000)
  }
  const error = createToast('error', 'No')
  assert.equal(error.duration, null)
})

test('FR-83c: pause and resume update toast timer state', () => {
  let state = addToast(initialToastState, createToast('success', 'Pause me'))
  const id = state.visible[0].id
  state = pauseToast(state, id)
  assert.equal(state.visible[0].paused, true)
  state = resumeToast(state, id)
  assert.equal(state.visible[0].paused, false)
})

test('FR-83c: queued toast order is preserved', () => {
  let state = initialToastState
  state = addToast(state, createToast('success', 'Oldest'))
  state = addToast(state, createToast('success', 'Second'))
  state = addToast(state, createToast('success', 'Third'))
  state = addToast(state, createToast('success', 'Fourth'))
  state = addToast(state, createToast('success', 'Fifth'))
  assert.deepEqual(state.queue.map((item) => item.title), ['Oldest', 'Second'])
})

test('FR-83c: dismiss removes a toast and promotes the queue', () => {
  let state = addToast(initialToastState, createToast('error', 'One'))
  state = addToast(state, createToast('success', 'Two'))
  state = addToast(state, createToast('success', 'Three'))
  state = addToast(state, createToast('success', 'Four'))
  state = dismissToast(state, state.visible[0].id)
  assert.equal(state.visible.length, 3)
  assert.equal(state.visible.some((item) => item.title === 'Two'), true)
})

test('FR-83c: toast viewport source contract has accessibility placement attributes', async () => {
  const source = await readFile(new URL('../components/Toast.jsx', import.meta.url), 'utf8')
  assert.match(source, /role="region"/)
  assert.match(source, /aria-label="Notifications"/)
  assert.match(source, /toast\.tone === 'error' \? 'alert' : 'status'/)
  const css = await readFile(new URL('../components/Toast.css', import.meta.url), 'utf8')
  assert.match(css, /@media \(max-width: 767px\)/)
  assert.match(css, /prefers-reduced-motion/)
  assert.match(css, /width: 44px/)
  assert.match(css, /height: 44px/)
})
