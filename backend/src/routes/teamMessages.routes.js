const { Router } = require('express');
const adminMessages = require('../modules/adminMessages.service');
const { requireAuth } = require('../middleware/auth');
const { createConfiguredRateLimiters } = require('../middleware/rateLimit');
const { ValidationError, ForbiddenError } = require('../lib/errors');

const router = Router();
const limiters = createConfiguredRateLimiters();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

router.use(requireAuth);
router.use((req, res, next) => {
  if (!['buyer', 'seller'].includes(req.user.role)) {
    return next(new ForbiddenError('Marketplace account access is required.'));
  }
  res.set('Cache-Control', 'private, no-store');
  return next();
});

function validateUuid(value, name) {
  if (typeof value !== 'string' || !UUID.test(value)) {
    throw new ValidationError(`${name} must be a valid UUID.`);
  }
}

function validateOnlyFields(body, fields) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((key) => !fields.includes(key))) {
    throw new ValidationError('The message request contains unsupported fields.');
  }
}

router.get('/inbox', limiters.teamInbox, async (req, res) => {
  res.json(await adminMessages.getTeamInbox(req.user.id));
});

router.get('/threads/:threadId', limiters.teamInbox, async (req, res) => {
  validateUuid(req.params.threadId, 'threadId');
  res.json(await adminMessages.getTeamThread(req.params.threadId, req.user.id));
});

router.post('/threads/:threadId/replies', limiters.message, async (req, res) => {
  validateUuid(req.params.threadId, 'threadId');
  validateOnlyFields(req.body, ['body']);
  res.status(201).json(await adminMessages.sendThreadReply(
    req.params.threadId, req.user.id, req.body.body, false
  ));
});

router.patch('/announcements/:announcementId/read', limiters.teamInbox, async (req, res) => {
  validateUuid(req.params.announcementId, 'announcementId');
  validateOnlyFields(req.body, []);
  res.json(await adminMessages.markAnnouncementRead(req.params.announcementId, req.user.id));
});

router.post('/announcements/:announcementId/support-thread', limiters.message, async (req, res) => {
  validateUuid(req.params.announcementId, 'announcementId');
  validateOnlyFields(req.body, []);
  res.status(201).json(await adminMessages.openAnnouncementSupportThread(
    req.params.announcementId, req.user.id
  ));
});

module.exports = router;
