import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

test('FR-83d: verification screen displays backend errors and enforces a visible resend cooldown', async () => {
  const source = await readFile(new URL('../AuthScreen.jsx', import.meta.url), 'utf8')
  const appSource = await readFile(new URL('../App.jsx', import.meta.url), 'utf8')

  assert.match(source, /setError\(cause\.payload\?\.error \|\| 'The request could not be completed/)
  assert.match(source, /disabled=\{busy \|\| resendSeconds > 0 \|\| !verificationEmail \|\| \(turnstileEnabled && !challengeToken\)\}/)
  assert.match(source, /Send a new code \(\$\{resendSeconds\}s\)/)
  assert.match(source, /You can request another code in \{resendSeconds\} seconds/)
  assert.match(source, /maxLength="12" pattern="\[0-9\]\{1,12\}"/)
  assert.match(source, /href="\/verify-email"/)
  assert.match(appSource, /'\/verify-email'/)
})

test('FR-83d: verification codes are transient form values, never logged or persistently stored', async () => {
  const source = await readFile(new URL('../AuthScreen.jsx', import.meta.url), 'utf8')

  assert.match(source, /api\.confirmEmailVerification\(\{ email: form\.get\('email'\), code: form\.get\('code'\) \}\)/)
  assert.match(source, /formElement\.elements\.code\.value = ''/)
  assert.doesNotMatch(source, /localStorage|sessionStorage|console\.log/)
  assert.doesNotMatch(source, /useState\([^)]*code/i)
})
