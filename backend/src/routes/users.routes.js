const { Router } = require('express');
const users = require('../modules/users.service');
const accountDeletion = require('../modules/accountDeletion.service');
const sellerPayouts = require('../modules/sellerPayouts.service');
const media = require('../modules/media.service');
const { requireAuth } = require('../middleware/auth');
const { validateRegistration, validateLogin, validateLoginCode, validateStaffLogin, validateResetRequest, validatePasswordReset } = require('../lib/authValidation');
const { createConfiguredRateLimiters } = require('../middleware/rateLimit');
const { createChallengeVerifier } = require('../lib/adapters/challengeVerifier');
const { ValidationError, ForbiddenError } = require('../lib/errors');
const { parseAllowedOrigins } = require('../middleware/cors');
const { STEP_UP_ACTIONS } = require('../modules/users.service');

const limiters = createConfiguredRateLimiters();

const router = Router();
const REFRESH_COOKIE = 'poshaak_refresh';
const REFRESH_COOKIE_PATH = '/api/users/auth/refresh';

function requireSeller(req, _res, next) {
  if (req.user?.role !== 'seller') {
    return next(new ForbiddenError('Seller access is required.', 'not_allowed'));
  }
  return next();
}

function sessionContext(req) {
  const suppliedDevice = req.get('x-device-id');
  const userAgent = req.get('user-agent') || 'unknown-device';
  const deviceIdentity = typeof suppliedDevice === 'string' && suppliedDevice.length >= 8 && suppliedDevice.length <= 128
    ? `id:${suppliedDevice}` : `ua:${userAgent.slice(0, 512)}`;
  return { deviceIdentity };
}

function setRefreshCookie(res, refreshToken, maxAgeSeconds) {
  res.cookie(REFRESH_COOKIE, refreshToken, {
    httpOnly: true, secure: true, sameSite: 'strict', path: REFRESH_COOKIE_PATH,
    maxAge: Math.max(0, maxAgeSeconds) * 1000,
  });
  res.set('Cache-Control', 'private, no-store');
}

function clearRefreshCookie(res) {
  res.clearCookie(REFRESH_COOKIE, {
    httpOnly: true, secure: true, sameSite: 'strict', path: REFRESH_COOKIE_PATH,
  });
}

function refreshCookie(req) {
  const pair = String(req.headers.cookie || '').split(';').map((value) => value.trim())
    .find((value) => value.startsWith(`${REFRESH_COOKIE}=`));
  return pair ? pair.slice(REFRESH_COOKIE.length + 1) : null;
}

function assertRefreshOrigin(req) {
  const origin = req.get('origin');
  const allowed = parseAllowedOrigins(process.env.CORS_ORIGINS || '');
  if (!origin || !allowed.has(origin)) throw new ValidationError('Refresh origin is not allowed.');
}

function sendSession(res, session) {
  setRefreshCookie(res, session.refreshToken, session.refreshMaxAge);
  return res.status(200).json({
    accessToken: session.accessToken,
    tokenType: 'Bearer',
    expiresIn: session.accessExpiresIn,
    role: session.user?.role || null,
  });
}

router.post('/register', limiters.signup, async (req, res) => {
  const { challengeToken, ...input } = validateRegistration(req.body); // FR-01 / SEC-16
  const challengeRequired = process.env.NODE_ENV === 'production' ||
    process.env.CHALLENGE_VERIFIER_ADAPTER === 'provider';
  if (challengeRequired || challengeToken) {
    if (!challengeToken) {
      return res.status(400).json({ error: 'Verification failed. Please try again.', code: 'invalid_credentials' });
    }
    const verifier = req.app.locals.challengeVerifier || createChallengeVerifier({
      adapter: process.env.CHALLENGE_VERIFIER_ADAPTER,
      allowFake: process.env.ALLOW_FAKE_ADAPTERS === 'true' || process.env.DEV_FAKES === '1',
      production: process.env.NODE_ENV === 'production',
    });
    const verification = await verifier.verify({ token: challengeToken, ip: req.ip });
    if (!verification?.verified) {
      return res.status(400).json({ error: 'Verification failed. Please try again.', code: 'invalid_credentials' });
    }
  }
  await users.registerUser(input); // SEC-01: only the server hashes passwords.
  try { await users.requestEmailVerification(input.email); }
  catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    // Keep duplicate registrations indistinguishable when an address is cooling down or capped.
  }
  res.status(202).json({ message: 'Registration request received.' });
});

router.post('/login', limiters.login, async (req, res) => {
  const result = await users.authenticate(validateLogin(req.body), sessionContext(req)); // FR-02 / SEC-16
  if (!result) return res.status(401).json({ error: 'Email or password is incorrect.', code: 'invalid_credentials' });
  if (result.session) return sendSession(res, result.session);
  if (result.challengeRequired) {
    if (result.factor === 'email') {
      req.challengeSignal = await limiters.emailCodeIpSignal.evaluate(req);
      if (req.challengeSignal) {
        const verifier = req.app.locals.challengeVerifier || createChallengeVerifier({
          adapter: process.env.CHALLENGE_VERIFIER_ADAPTER,
          allowFake: process.env.ALLOW_FAKE_ADAPTERS === 'true' || process.env.DEV_FAKES === '1',
          production: process.env.NODE_ENV === 'production',
        });
        const verification = await verifier.verify({ token: req.body.challengeToken, ip: req.ip });
        if (!verification?.verified) {
          return res.status(202).json({ challengeRequired: true, factor: 'email', challenge: true });
        }
      }
      await users.requestLoginEmailCode(result.loginAttemptId, result.userId, result.email);
    }
    return res.status(202).json({
      challengeRequired: true,
      factor: result.factor,
      ...(result.loginAttemptId ? { loginAttemptId: result.loginAttemptId } : {}),
    });
  }
  return res.status(401).json({ error: 'Email or password is incorrect.', code: 'invalid_credentials' });
});

router.post('/login/verify-email-code', limiters.login, async (req, res) => {
  const input = validateLoginCode(req.body);
  const session = await users.completeBuyerLogin(input.loginAttemptId, input.code, input.email, sessionContext(req));
  if (!session) return res.status(401).json({ error: 'Email or code is incorrect or expired.', code: 'invalid_credentials' });
  return sendSession(res, session);
});

router.post('/login/totp', limiters.login, async (req, res) => {
  const session = await users.authenticateStaffWithTotp(validateStaffLogin(req.body), sessionContext(req));
  if (!session) return res.status(401).json({ error: 'Email, password, or authenticator code is incorrect.', code: 'invalid_credentials' });
  return sendSession(res, session);
});

router.post('/password/forgot', limiters.reset, async (req, res) => {
  await users.requestPasswordReset(validateResetRequest(req.body).email);
  res.status(202).json({ message: 'If the address can be verified, password reset instructions will be sent.' });
});

router.post('/password/reset', limiters.reset, async (req, res) => {
  const input = validatePasswordReset(req.body);
  const reset = await users.resetPassword(input.token, input.password);
  if (!reset) return res.status(400).json({ error: 'The reset token is invalid or expired.', code: 'link_expired' });
  res.status(200).json({ message: 'Password updated. Please sign in again.' });
});

router.post('/auth/refresh', async (req, res) => {
  assertRefreshOrigin(req);
  const token = refreshCookie(req);
  const session = token ? await users.refreshSession(token) : null;
  if (!session) {
    clearRefreshCookie(res);
    return res.status(401).set('Cache-Control', 'private, no-store').json({ error: 'Refresh session is invalid or expired.', code: 'auth_required' });
  }
  return sendSession(res, session);
});

router.post('/logout', requireAuth, async (req, res) => {
  await users.revokeSessionFamily(req.user.id, req.authSessionId);
  clearRefreshCookie(res);
  res.status(204).end();
});

router.post('/email/verification/request', limiters.emailCodeIpSignal, async (req, res) => {
  if (Object.keys(req.body).some((key) => !['email', 'challengeToken'].includes(key)) ||
      typeof req.body.email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(req.body.email)) {
    throw new ValidationError('A valid email address is required.');
  }
  if (req.challengeSignal) {
    const verifier = req.app.locals.challengeVerifier || createChallengeVerifier({
      adapter: process.env.CHALLENGE_VERIFIER_ADAPTER,
      allowFake: process.env.ALLOW_FAKE_ADAPTERS === 'true',
      production: process.env.NODE_ENV === 'production',
    });
    const verification = await verifier.verify({ token: req.body.challengeToken, ip: req.ip });
    if (!verification?.verified) return res.status(202).json({ message: 'If the address can be verified, instructions will be sent.' });
  }
  await users.requestEmailVerification(req.body.email);
  res.status(202).json({ message: 'If the address can be verified, instructions will be sent.' });
});

router.post('/email/verification/confirm', async (req, res) => {
  if (Object.keys(req.body).some((key) => !['email', 'code'].includes(key))) {
    throw new ValidationError('Invalid verification request.');
  }
  const verified = await users.confirmEmailVerification(req.body.email, req.body.code);
  if (!verified) return res.status(400).json({ error: 'The verification code is invalid or expired.', code: 'invalid_credentials' });
  res.status(200).json({ message: 'Email address verified.' });
});

router.get('/cities', async (req, res) => {
  res.json(await users.listCities()); // FR-04
});

router.get('/me', requireAuth, async (req, res) => {
  res.set('Cache-Control', 'private, no-store').json(await users.getCurrentUser(req.user.id)); // FR-03
});

router.patch('/me/marketing-opt-in', requireAuth, limiters.marketingOptIn, async (req, res) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) ||
      Object.keys(req.body).some((key) => key !== 'marketingOptIn') ||
      typeof req.body.marketingOptIn !== 'boolean') {
    throw new ValidationError('marketingOptIn must be a boolean.');
  }
  res.set('Cache-Control', 'private, no-store')
    .json(await users.updateMarketingOptIn(req.user.id, req.body.marketingOptIn)); // FR-28
});

router.get('/me/payouts', requireAuth, requireSeller, limiters.sellerPayoutReads, async (req, res) => {
  if (Object.keys(req.query).some((key) => key !== 'before')) {
    throw new ValidationError('Only the before payout cursor is accepted.');
  }
  res.set('Cache-Control', 'private, no-store')
    .json(await sellerPayouts.listOwnPaidPayouts(req.user.id, req.query));
});

router.get('/me/payouts/:payoutId/proof', requireAuth, requireSeller, limiters.sellerPayoutReads, async (req, res) => {
  const proof = await sellerPayouts.getOwnPayoutProof(req.user.id, req.params.payoutId);
  const bytes = await media.getPayoutProof(proof.key);
  res.set({
    'Content-Type': proof.contentType,
    'Cache-Control': 'private, no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': 'inline; filename="payout-proof.webp"',
  });
  return res.send(bytes);
});

router.patch('/me/city', requireAuth, limiters.security, async (req, res) => {
  if (!req.body || Object.keys(req.body).some((key) => key !== 'cityId') ||
      typeof req.body.cityId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(req.body.cityId)) {
    throw new ValidationError('cityId must be a valid UUID.');
  }
  res.set('Cache-Control', 'private, no-store')
    .json(await users.updateCity(req.user.id, req.body.cityId)); // FR-03
});

router.post('/me/deletion-request', requireAuth, limiters.security, async (req, res) => {
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  if (Object.keys(body).some((key) => !['password', 'reason'].includes(key)) ||
      typeof body.password !== 'string' || body.password.length < 1 || body.password.length > 128 ||
      (body.reason !== undefined && (typeof body.reason !== 'string' || body.reason.trim().length > 500))) {
    throw new ValidationError('Provide only a current password and an optional reason of at most 500 characters.');
  }
  const result = await accountDeletion.createDeletionRequest(req.user.id, {
    password: body.password,
    reason: body.reason === undefined ? null : body.reason.trim() || null,
  });
  res.set('Cache-Control', 'private, no-store').status(201).json(result);
});

router.get('/me/deletion-request', requireAuth, async (req, res) => {
  res.set('Cache-Control', 'private, no-store').json(await accountDeletion.getOwnDeletionRequest(req.user.id));
});

router.delete('/me/deletion-request', requireAuth, limiters.security, async (req, res) => {
  if (Object.keys(req.body || {}).length) throw new ValidationError('Cancellation takes no request fields.');
  res.set('Cache-Control', 'private, no-store').json(await accountDeletion.cancelOwnDeletionRequest(req.user.id));
});

router.post('/seller-applications', requireAuth, async (req, res) => {
  res.status(201).json(await users.submitSellerApplication(req.user.id, req.body)); // FR-06
});

router.get('/me/seller-application', requireAuth, async (req, res) => {
  res.json(await users.getSellerApplicationStatus(req.user.id)); // FR-06, FR-07a
});

router.get('/me/seller-profile', requireAuth, async (req, res) => {
  res.set('Cache-Control', 'private, no-store').json(await users.getSellerProfile(req.user.id)); // FR-09
});

router.patch('/me/payout-method', requireAuth, limiters.security, async (req, res) => {
  res.set('Cache-Control', 'private, no-store').json(await users.updateSellerPayoutMethod(req.user.id, { ...req.body, sessionId: req.authSessionId })); // FR-09a / SEC-35
});

router.get('/me/payout', requireAuth, limiters.sellerPayoutReads, async (req, res) => {
  res.set('Cache-Control', 'private, no-store').json(await users.getSellerPayoutSummary(req.user.id)); // FR-09a
});

router.post('/me/authenticator/enroll', requireAuth, limiters.security, async (req, res) => {
  if (!req.enrollmentOnly) throw new ValidationError('Please sign in again to set up your authenticator.');
  if (Object.keys(req.body).length) throw new ValidationError('Enrollment takes no request fields.');
  res.set('Cache-Control', 'private, no-store').json(await users.beginSellerAuthenticatorEnrollment(req.user.id));
});

router.post('/me/authenticator/confirm', requireAuth, limiters.security, async (req, res) => {
  if (Object.keys(req.body).some((key) => key !== 'code') || typeof req.body.code !== 'string' || !/^\d{6}$/.test(req.body.code)) {
    throw new ValidationError('A six-digit authenticator code is required.');
  }
  res.set('Cache-Control', 'private, no-store').json(await users.confirmSellerAuthenticatorEnrollment(req.user.id, req.authSessionId, req.body.code));
});

router.post('/auth/step-up', requireAuth, limiters.security, async (req, res) => {
  if (Object.keys(req.body).some((key) => !['action', 'code'].includes(key)) ||
      !STEP_UP_ACTIONS.includes(req.body.action) || typeof req.body.code !== 'string') {
    throw new ValidationError('A supported action and authenticator code are required.');
  }
  const result = await users.createStepUpGrant(req.user.id, req.authSessionId, req.body.action, req.body.code);
  res.set('Cache-Control', 'private, no-store').json(result);
});

router.post('/me/authenticator/disable', requireAuth, limiters.security, async (req, res) => {
  if (Object.keys(req.body).some((key) => key !== 'stepUpGrant') || typeof req.body.stepUpGrant !== 'string') {
    throw new ValidationError('A step-up grant is required.', 'step_up_required');
  }
  await users.disableSellerAuthenticator(req.user.id, req.authSessionId, req.body.stepUpGrant);
  res.status(204).end();
});

router.post('/auth/password/change', requireAuth, limiters.security, async (req, res) => {
  const fields = new Set(['currentPassword', 'newPassword', 'stepUpGrant']);
  if (Object.keys(req.body).some((key) => !fields.has(key)) || typeof req.body.stepUpGrant !== 'string') {
    throw new ValidationError('Current password, new password, and a step-up grant are required.', 'step_up_required');
  }
  await users.changePasswordWithStepUp(req.user.id, req.authSessionId, {
    currentPassword: passwordForChange(req.body.currentPassword),
    newPassword: passwordForChange(req.body.newPassword),
    stepUpGrant: req.body.stepUpGrant,
  });
  res.status(200).json({ message: 'Password updated.' });
});

function passwordForChange(value) {
  if (typeof value !== 'string' || value.length < 12 || value.length > 128 || value.includes('\0')) {
    throw new ValidationError('Password must be 12 to 128 characters');
  }
  return value;
}

module.exports = router;
