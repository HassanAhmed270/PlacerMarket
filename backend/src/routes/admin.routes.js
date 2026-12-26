const { Router } = require('express');
const admin = require('../modules/admin.service');
const listingSearch = require('../modules/listingSearch.service');
const payout = require('../modules/payout.service');
const settlement = require('../modules/settlement.service');
const sellerPayouts = require('../modules/sellerPayouts.service');
const sellerHeldFunds = require('../modules/sellerHeldFunds.service');
const media = require('../modules/media.service');
const settlementConsistency = require('../modules/settlementConsistency.service');
const reservations = require('../modules/reservations.service');
const accountDeletion = require('../modules/accountDeletion.service');
const queue = require('../lib/queue');
const { requireAuth, requirePermission } = require('../middleware/auth');
const { ValidationError, NotFoundError } = require('../lib/errors');
const { ROLES } = require('../lib/roles');
const { createConfiguredRateLimiters } = require('../middleware/rateLimit');
const deliveryRoutes = require('./delivery.routes');
const { snapshotMetrics } = require('../lib/metrics');

const router = Router();
const limiters = createConfiguredRateLimiters();

router.get(
  '/metrics',
  noStoreOrderResponses,
  requireAuth,
  requirePermission('operations.view'),
  limiters.adminOps,
  async (_req, res) => res.status(200).json(snapshotMetrics())
);

function noStoreOrderResponses(_req, res, next) {
  res.set('Cache-Control', 'private, no-store');
  return next();
}

router.use('/orders', noStoreOrderResponses);
router.use('/refunds', noStoreOrderResponses);
router.use('/returns', noStoreOrderResponses);
router.use('/seller-payouts', noStoreOrderResponses);
router.use('/consistency-findings', noStoreOrderResponses);
router.use(requireAuth);
// Permission checks live HERE, per route (rules.md Section 5) — admin.service.js
// does not check roles. Every route below must carry its own requirePermission();
// test/unit/admin.routes.permissions.test.js fails if one is missing.

function validateSynonymBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((key) => !['sourceTerm', 'targetTerm'].includes(key)) ||
      typeof body.sourceTerm !== 'string' || typeof body.targetTerm !== 'string') {
    throw new ValidationError('sourceTerm and targetTerm are required');
  }
}

function refundBody(body) {
  return body && typeof body === 'object' && !Array.isArray(body) ? body : {};
}

function validateMessageFields(body, fields) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some((key) => !fields.includes(key))) {
    throw new ValidationError('The message request contains unsupported fields.');
  }
}

router.get(
  '/messages',
  noStoreOrderResponses,
  requirePermission('message.send'),
  limiters.adminOps,
  async (req, res) => {
    validateMessageFields(req.query, ['includeArchived']);
    if (req.query.includeArchived !== undefined &&
        !['true', 'false'].includes(req.query.includeArchived)) {
      throw new ValidationError('includeArchived must be true or false.');
    }
    res.json(await admin.getAdminMessageInbox({
      includeArchived: req.query.includeArchived === 'true',
    }));
  }
);

router.post(
  '/messages/recipients/search',
  noStoreOrderResponses,
  requirePermission('message.send'),
  limiters.adminOps,
  async (req, res) => {
    validateMessageFields(req.body, ['query']);
    res.json(await admin.searchAdminMessageRecipients(req.body.query));
  }
);

router.get(
  '/messages/announcement-count',
  noStoreOrderResponses,
  requirePermission('message.send'),
  limiters.adminOps,
  async (req, res) => {
    validateMessageFields(req.query, ['audience', 'category']);
    res.json(await admin.getAdminAnnouncementRecipientCount(req.query.audience, req.query.category));
  }
);

router.post(
  '/messages/direct',
  noStoreOrderResponses,
  requirePermission('message.send'),
  limiters.adminOps,
  async (req, res) => {
    validateMessageFields(req.body, ['recipientId', 'category', 'subject', 'body', 'orderId']);
    res.status(201).json(await admin.sendAdminDirectMessage(req.user.id, req.body));
  }
);

router.post(
  '/messages/announcements',
  noStoreOrderResponses,
  requirePermission('message.send'),
  limiters.adminOps,
  async (req, res) => {
    validateMessageFields(req.body, ['audience', 'category', 'subject', 'body', 'stepUpGrant']);
    res.status(201).json(await admin.sendAdminAnnouncement(
      req.user.id, req.authSessionId, req.body
    ));
  }
);

router.get(
  '/messages/threads/:threadId',
  noStoreOrderResponses,
  requirePermission('message.send'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await admin.getAdminMessageThread(req.params.threadId, req.user.id));
  }
);

router.post(
  '/messages/threads/:threadId/replies',
  noStoreOrderResponses,
  requirePermission('message.send'),
  limiters.adminOps,
  async (req, res) => {
    validateMessageFields(req.body, ['body']);
    res.status(201).json(await admin.replyToAdminMessageThread(
      req.params.threadId, req.user.id, req.body.body
    ));
  }
);

router.patch(
  '/messages/threads/:threadId/archive',
  noStoreOrderResponses,
  requirePermission('message.send'),
  limiters.adminOps,
  async (req, res) => {
    validateMessageFields(req.body, []);
    res.json(await admin.archiveAdminMessageThread(req.params.threadId, req.user.id));
  }
);

router.get(
  '/messages/announcements/:announcementId',
  noStoreOrderResponses,
  requirePermission('message.send'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await admin.getAdminAnnouncement(req.params.announcementId));
  }
);

router.get(
  '/orders/:orderId/refundable-balance',
  noStoreOrderResponses,
  requirePermission('refund.view_balance'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await admin.getRefundableBalance(req.params.orderId, req.user.id)); // FR-69, SEC-39
  }
);

router.get(
  '/refunds',
  noStoreOrderResponses,
  requirePermission('refund.view'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await admin.listManualRefunds(req.query, req.user.id)); // FR-69, SEC-39
  }
);

router.get(
  '/refunds/attention',
  noStoreOrderResponses,
  requirePermission('refund.view'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await admin.listFailedRefundsNeedingAttention(req.query)); // FR-69
  }
);

router.get(
  '/refunds/:refundId',
  noStoreOrderResponses,
  requirePermission('refund.view'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await admin.getManualRefund(req.params.refundId, req.user.id)); // FR-69, SEC-39
  }
);

router.get(
  '/returns',
  noStoreOrderResponses,
  requirePermission('refund.view'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await admin.listReturnRequests(req.query)); // FR-43, FR-56
  }
);

router.get(
  '/chargebacks',
  noStoreOrderResponses,
  requirePermission('refund.view'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await admin.listChargebacks(req.query)); // FR-57, FR-58
  }
);

router.get(
  '/chargebacks/:chargebackId',
  noStoreOrderResponses,
  requirePermission('refund.view'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await admin.getChargeback(req.params.chargebackId)); // FR-57, FR-58
  }
);

router.post(
  '/orders/:orderId/chargebacks',
  noStoreOrderResponses,
  requirePermission('refund.decide'),
  limiters.adminOps,
  async (req, res) => {
    res.status(201).json(await admin.recordChargeback(
      req.params.orderId,
      req.user.id,
      req.authSessionId,
      refundBody(req.body)
    )); // FR-57, FR-58
  }
);

router.post(
  '/chargebacks/:chargebackId/resolve',
  noStoreOrderResponses,
  requirePermission('refund.decide'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await admin.resolveChargeback(
      req.params.chargebackId,
      req.user.id,
      req.authSessionId,
      refundBody(req.body)
    )); // FR-57, FR-58
  }
);

router.get(
  '/returns/:returnId',
  noStoreOrderResponses,
  requirePermission('refund.view'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await admin.getReturnRequest(req.params.returnId)); // FR-43, FR-56
  }
);

router.post(
  '/returns/:returnId/decide',
  noStoreOrderResponses,
  requirePermission('refund.decide'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await admin.decideReturnRequest(
      req.params.returnId,
      req.user.id,
      req.authSessionId,
      refundBody(req.body)
    )); // FR-43, FR-45, FR-56
  }
);

router.post(
  '/refunds/:refundId/retry',
  noStoreOrderResponses,
  requirePermission('refund.decide'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await admin.retryFailedRefund(req.params.refundId, req.user.id)); // FR-69
  }
);

router.post(
  '/orders/:orderId/refunds',
  noStoreOrderResponses,
  requirePermission('refund.request'),
  limiters.adminOps,
  async (req, res) => {
    res.status(201).json(await admin.requestManualRefund(
      req.params.orderId,
      req.user.id,
      req.authSessionId,
      refundBody(req.body)
    )); // FR-69, SEC-39
  }
);

router.post(
  '/refunds/:refundId/approve',
  noStoreOrderResponses,
  requirePermission('refund.decide'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await admin.decideManualRefund(
      req.params.refundId,
      req.user.id,
      req.authSessionId,
      { ...refundBody(req.body), decision: 'approved' }
    )); // FR-69, SEC-39
  }
);

router.post(
  '/refunds/:refundId/reject',
  noStoreOrderResponses,
  requirePermission('refund.decide'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await admin.decideManualRefund(
      req.params.refundId,
      req.user.id,
      req.authSessionId,
      { ...refundBody(req.body), decision: 'rejected' }
    )); // FR-69, SEC-39
  }
);

router.get('/listing-search/synonyms', requirePermission('search.synonyms.manage'), async (_req, res) => {
  res.json(await listingSearch.listSearchSynonyms()); // FR-80a
});

router.get(
  '/delivery-cities',
  noStoreOrderResponses,
  requirePermission('delivery_city.configure'),
  limiters.adminOps,
  async (_req, res) => {
    res.json(await reservations.listAdminSupportedDeliveryCities()); // FR-86
  }
);

router.put(
  '/delivery-cities/:cityId',
  noStoreOrderResponses,
  requirePermission('delivery_city.configure'),
  limiters.adminOps,
  async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body) ||
        Object.keys(req.body).some((key) => key !== 'active') ||
        typeof req.body.active !== 'boolean') {
      throw new ValidationError('active must be a boolean.');
    }
    res.json(await reservations.setSupportedDeliveryCity(req.params.cityId, req.body.active)); // FR-86
  }
);

router.post('/listing-search/synonyms', requirePermission('search.synonyms.manage'), limiters.adminOps, async (req, res) => {
  validateSynonymBody(req.body);
  res.status(201).json(await listingSearch.createSearchSynonym(req.body, req.user.id)); // FR-80a
});

router.patch('/listing-search/synonyms/:id', requirePermission('search.synonyms.manage'), limiters.adminOps, async (req, res) => {
  validateSynonymBody(req.body);
  res.json(await listingSearch.updateSearchSynonym(req.params.id, req.body, req.user.id)); // FR-80a
});

router.delete('/listing-search/synonyms/:id', requirePermission('search.synonyms.manage'), limiters.adminOps, async (req, res) => {
  res.json(await listingSearch.deleteSearchSynonym(req.params.id)); // FR-80a
});

router.post('/users/:id/suspend', requirePermission('user.suspend'), limiters.adminOps, async (req, res) => {
  res.json(await admin.suspendUser(req.params.id, { adminId: req.user.id, reason: req.body.reason })); // FR-52
});

router.post(
  '/users/contact-reveal',
  noStoreOrderResponses,
  requirePermission('payout.record'),
  limiters.adminOps,
  limiters.adminContactReveal,
  async (req, res) => {
    const body = req.body;
    if (!body || typeof body !== 'object' || Array.isArray(body) ||
        Object.keys(body).some((key) => !['userId', 'context'].includes(key)) ||
        typeof body.userId !== 'string' ||
        !body.context || typeof body.context !== 'object' || Array.isArray(body.context)) {
      throw new ValidationError('userId and a record context are required.');
    }
    res.json(await admin.revealAdminUserContact(body.userId, req.user.id, body.context));
  }
);

router.post(
  '/orders/:orderId/payout/release',
  (req, res, next) => {
    res.set('Cache-Control', 'private, no-store');
    next();
  },
  requirePermission('order.release_payout'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await payout.releaseReservationPayout(req.params.orderId, req.user.id, req.body)); // FR-65
  }
);

router.get(
  '/payout-settings',
  noStoreOrderResponses,
  requirePermission('payout.record'),
  limiters.adminOps,
  async (_req, res) => {
    const values = {};
    for (const [key, alias] of [
      ['commission_percent', 'commissionPercent'],
      ['payout_two_admin_threshold', 'payoutTwoAdminThreshold'],
    ]) {
      try {
        values[alias] = await settlement.getSetting(key);
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
        values[alias] = null;
      }
    }
    res.json({
      commissionPercent: values.commissionPercent,
      payoutTwoAdminThreshold: values.payoutTwoAdminThreshold,
      currency: 'PKR',
    });
  }
);

router.get(
  '/consistency-findings',
  requirePermission('operations.view'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await settlementConsistency.listSettlementConsistencyFindings(req.query)); // FR-70
  }
);

router.get(
  '/seller-payouts',
  noStoreOrderResponses,
  requirePermission('payout.record'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await sellerPayouts.listSellerPayouts(req.query));
  }
);

router.post(
  '/seller-payouts/reveal-details',
  noStoreOrderResponses,
  requirePermission('payout.record'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await sellerPayouts.revealSellerPayoutDetails(
      req.user.id,
      req.authSessionId,
      req.body,
      payout.getReservationOrderHold,
      payout.getDisputePayoutGuards()
    ));
  }
);

router.post(
  '/seller-payouts/:payoutId/proof',
  noStoreOrderResponses,
  requirePermission('payout.record'),
  limiters.adminOps,
  async (req, res) => {
    const proof = await media.storePayoutProof(req.body);
    try {
      const result = await sellerPayouts.addPayoutProof(
        req.params.payoutId,
        req.user.id,
        proof,
        payout.getReservationOrderHold,
        payout.getDisputePayoutGuards()
      );
      return res.status(201).json(result);
    } catch (error) {
      await media.deletePayoutProof(proof.key);
      throw error;
    }
  }
);

router.post(
  '/seller-payouts/export',
  noStoreOrderResponses,
  requirePermission('payout.record'),
  limiters.adminOps,
  async (req, res) => {
    const csv = await sellerPayouts.exportSellerPayoutsCsv(
      req.user.id,
      req.authSessionId,
      req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {}
    );
    res.status(200).set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'Content-Disposition': 'attachment; filename=payouts.csv',
    }).send(csv);
  }
);

router.get(
  '/reports/sales',
  noStoreOrderResponses,
  requirePermission('payout.review'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await sellerPayouts.getAdminSalesReport(req.query)); // FR-48
  }
);

router.get(
  '/reports/sales/export',
  noStoreOrderResponses,
  requirePermission('payout.review'),
  limiters.adminOps,
  async (req, res) => {
    const csv = await sellerPayouts.exportAdminSalesReportCsv(
      req.user.id,
      req.authSessionId,
      { ...req.query, stepUpGrant: req.get('X-Step-Up-Grant') }
    );
    res.status(200).set({
      'Content-Type': 'text/csv; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'Content-Disposition': 'attachment; filename=sales-report.csv',
    }).send(csv);
  }
);

router.get(
  '/seller-payouts/:payoutId',
  noStoreOrderResponses,
  requirePermission('payout.record'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await sellerPayouts.getSellerPayout(
      req.params.payoutId,
      payout.getDisputeHoldStatus,
      payout.getReservationOrderHold
    ));
  }
);

router.post(
  '/seller-payouts/:payoutId/approve',
  noStoreOrderResponses,
  requirePermission('payout.approve'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await sellerPayouts.approvePayout(
      req.params.payoutId,
      req.user.id,
      req.authSessionId,
      req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {},
      payout.getDisputePayoutGuards()
    ));
  }
);

router.post(
  '/seller-payouts/:payoutId/paid',
  noStoreOrderResponses,
  requirePermission('payout.record'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await sellerPayouts.markPaid(
      req.params.payoutId,
      req.user.id,
      req.authSessionId,
      req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {},
      payout.getDisputePayoutGuards()
    ));
  }
);

router.post(
  '/seller-payouts/:payoutId/failed',
  noStoreOrderResponses,
  requirePermission('payout.record'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await sellerPayouts.markFailed(
      req.params.payoutId,
      req.user.id,
      req.authSessionId,
      req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {}
    ));
  }
);

router.post(
  '/seller-payouts/:payoutId/retry',
  noStoreOrderResponses,
  requirePermission('payout.record'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await sellerPayouts.retryPayout(
      req.params.payoutId,
      req.user.id,
      req.authSessionId,
      req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {},
      payout.getDisputePayoutGuards()
    ));
  }
);

router.get(
  '/held-funds',
  noStoreOrderResponses,
  requirePermission('payout.record'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await sellerHeldFunds.listHeldFunds(req.query));
  }
);

router.post(
  '/held-funds/:id/decision',
  noStoreOrderResponses,
  requirePermission('payout.record'),
  limiters.adminOps,
  async (req, res) => {
    res.json(await sellerHeldFunds.decideHeldFunds(
      req.params.id,
      req.user.id,
      req.authSessionId,
      req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {},
      payout.getDisputePayoutGuards()
    ));
  }
);

router.get('/seller-applications', noStoreOrderResponses, requirePermission('seller_application.approve'), async (req, res) => {
  res.json(await admin.getSellerApplicationQueue({
    status: req.query.status || 'pending',
    includeAdminContacts: req.user.role === ROLES.ADMIN,
  })); // FR-07b
});

router.get('/account-deletion-requests', requirePermission('account_deletion.review'), limiters.adminOps, async (req, res) => {
  res.set('Cache-Control', 'private, no-store')
    .json(await accountDeletion.listAdminDeletionRequests(req.query.status || 'pending'));
});

router.post('/account-deletion-requests/:id/approve', requirePermission('account_deletion.review'), limiters.adminOps, async (req, res) => {
  if (Object.keys(req.body || {}).length) throw new ValidationError('Approval takes no request fields.');
  res.set('Cache-Control', 'private, no-store')
    .json(await accountDeletion.approveDeletionRequest(req.params.id, req.user.id));
});

router.post('/account-deletion-requests/:id/reject', requirePermission('account_deletion.review'), limiters.adminOps, async (req, res) => {
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  if (Object.keys(body).some((key) => key !== 'reviewNote') || typeof body.reviewNote !== 'string' ||
      !body.reviewNote.trim() || body.reviewNote.trim().length > 500) {
    throw new ValidationError('A rejection reviewNote between 1 and 500 characters is required.');
  }
  res.set('Cache-Control', 'private, no-store')
    .json(await accountDeletion.rejectDeletionRequest(req.params.id, req.user.id, body.reviewNote));
});

router.get('/payouts', requirePermission('payout.review'), limiters.security, async (_req, res) => {
  res.set('Cache-Control', 'private, no-store').json(await admin.getSellerPayoutQueue()); // FR-09a / SEC-35
});

router.post('/payouts/:sellerId/hold', requirePermission('payout.hold'), limiters.security, async (req, res) => {
  if (Object.keys(req.body).some((key) => key !== 'reason') || typeof req.body.reason !== 'string' ||
      !req.body.reason.trim() || req.body.reason.trim().length > 500) {
    throw new ValidationError('A short payout-hold reason is required.');
  }
  res.set('Cache-Control', 'private, no-store').json(await admin.setSellerPayoutHold(req.params.sellerId, { adminId: req.user.id, reason: req.body.reason.trim() })); // FR-83l
});

router.post('/payouts/:sellerId/hold/clear', requirePermission('payout.hold'), limiters.security, async (req, res) => {
  if (Object.keys(req.body).some((key) => key !== 'reason') || typeof req.body.reason !== 'string' ||
      !req.body.reason.trim() || req.body.reason.trim().length > 500) {
    throw new ValidationError('A short payout-hold release reason is required.');
  }
  res.set('Cache-Control', 'private, no-store').json(await admin.clearSellerPayoutHold(req.params.sellerId, { adminId: req.user.id, reason: req.body.reason.trim() })); // FR-83l
});

router.post('/sellers/:sellerId/verify-identity', noStoreOrderResponses, requirePermission('payout.record'), limiters.adminOps, async (req, res) => {
  const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  if (Object.keys(body).some((key) => !['note', 'stepUpGrant'].includes(key)) ||
      typeof body.note !== 'string' || body.note.trim().length < 3 || body.note.trim().length > 300 ||
      typeof body.stepUpGrant !== 'string') {
    throw new ValidationError('A verification note of 3 to 300 characters and an authenticator step-up grant are required. Identity documents and numbers are not accepted.');
  }
  res.json(await admin.verifySellerIdentity(req.params.sellerId, {
    adminId: req.user.id,
    sessionId: req.authSessionId,
    note: body.note.trim(),
    stepUpGrant: body.stepUpGrant,
  })); // FR-66
});

router.post(
  '/seller-applications/:id/review',
  requirePermission((req) => (req.body.decision === 'approved' ? 'seller_application.approve' : 'seller_application.reject')),
  limiters.adminOps,
  async (req, res) => {
    res.json(await admin.reviewSellerApplication(req.params.id, { ...req.body, reviewerId: req.user.id })); // FR-53
  }
);

router.post('/listings/:id/approve', requirePermission('listing.approve'), limiters.adminOps, async (req, res) => {
  res.json(await admin.approveListing(req.params.id, req.user.id)); // FR-54
});

router.post('/listings/:id/reject', requirePermission('listing.reject'), limiters.adminOps, async (req, res) => {
  res.json(await admin.rejectListing(req.params.id, { reviewerId: req.user.id, reason: req.body.reason })); // FR-54
});

router.post('/listings/:id/verified-badge', requirePermission('listing.grant_verified_badge'), limiters.adminOps, async (req, res) => {
  res.json(await admin.grantVerifiedBadge(req.params.id, { granted: req.body.granted, reviewerId: req.user.id })); // FR-54
});

router.get('/operations-overview', requirePermission('operations.view'), async (req, res) => {
  res.json(await admin.getOperationsOverview()); // FR-55
});

router.get('/queue/dead-letters', requirePermission('operations.view'), async (req, res) => {
  const limit = req.query.limit === undefined ? 50 : Number(req.query.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new ValidationError('limit must be an integer from 1 to 100');
  }
  res.json({ deadLetters: await queue.listDeadLetters({ limit, after: req.query.after }) }); // FR-77a
});

router.get('/queue/health', requirePermission('operations.view'), async (_req, res) => {
  res.json(await queue.getQueueHealth()); // FR-77c
});

router.post('/disputes/:id/resolve', requirePermission('dispute.resolve'), limiters.adminOps, async (req, res) => {
  res.json(await admin.resolveDispute(req.params.id, {
    ...req.body,
    resolvedBy: req.user.id,
    sessionId: req.authSessionId,
  })); // FR-56
});

router.post('/delivery-partners', requirePermission('delivery_partner.configure'), limiters.adminOps, async (req, res) => {
  res.json(await admin.manageDeliveryPartner('create', req.body, req.user.id)); // FR-57
});

router.patch('/fees/commission', requirePermission('fee.configure'), limiters.adminOps, async (req, res) => {
  res.json(await admin.configureFees(req.body.percent, req.user.id, {
    sessionId: req.authSessionId,
    stepUpGrant: req.body.stepUpGrant,
  })); // FR-58
});

router.get('/advertising-overview', requirePermission('advertising.manage'), async (req, res) => {
  res.json(await admin.getAdvertisingOverview()); // FR-59, deferred stub
});

router.use(deliveryRoutes.adminRouter);

module.exports = router;
