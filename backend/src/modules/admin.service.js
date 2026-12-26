/**
 * modules/admin.service.js
 *
 * Owns: FR-52 to FR-59 (specs.md section "12. Administration")
 * Tables owned: NONE — per schema.sql's own note, admin actions operate on
 * users, seller_applications, listings, orders, disputes, chargebacks,
 * platform_settings, and delivery_partners, all of which already have an
 * owning service file.
 *
 * THIS FILE IS A THIN ORCHESTRATION/FACADE LAYER, NOT A LOGIC OWNER. If a
 * change belongs in "what counts as a valid seller application decision" or
 * "how a listing gets approved", that logic goes in users.service.js /
 * listings.service.js — NOT here. This file only calls straight through to
 * the owning service's exported function. If you find yourself writing a
 * SQL query directly in this file, stop — the function belongs in the
 * owning module instead.
 *
 * PERMISSIONS ARE NOT CHECKED HERE. Per rules.md Section 5, permission
 * checks live at the route layer only (routes/admin.routes.js, via
 * requirePermission()). Nothing in this file looks at a role.
 */

const users = require('./users.service');
const listings = require('./listings.service');
const disputes = require('./disputes.service');
const delivery = require('./delivery.service');
const settlement = require('./settlement.service');
const payout = require('./payout.service');
const escrowPayments = require('./escrowPayments.service');
const sellerPayouts = require('./sellerPayouts.service');
const orders = require('./orders.service');
const adminMessages = require('./adminMessages.service');
const returnRequests = require('./returnRequests.service');
const chargebacks = require('./chargebacks.service');
const { ValidationError } = require('../lib/errors');

// ---- FR-52: users ----

/** FR-52, FR-10: admin suspends a user (delegates to users.service). */
async function suspendUser(userId, { adminId, reason }) {
  return users.suspendSeller(userId, { adminId, reason });
}

// ---- FR-53: seller applications ----

/** FR-53, FR-07: admin/moderator decides a seller application (delegates to users.service). */
async function reviewSellerApplication(applicationId, { decision, reason, reviewerId }) {
  return users.reviewSellerApplication(applicationId, { decision, reason, reviewerId });
}

/** FR-07b: admin/moderator reads the seller-application review queue. */
async function getSellerApplicationQueue(options) {
  return users.getSellerApplicationQueue(options);
}

/** FR-68: return a context-bound user contact and audit the reveal in users.service. */
async function revealAdminUserContact(userId, actorId, context) {
  return users.revealAdminContact(userId, actorId, context, {
    orderId: orders.getAdminContactContext,
    disputeId: disputes.getAdminContactContext,
    payoutId: sellerPayouts.getAdminContactContext,
    applicationId: users.getAdminSellerApplicationContactContext,
  });
}

/** FR-28: search marketplace users for a direct Admin message. */
async function searchAdminMessageRecipients(query) {
  return adminMessages.searchRecipients(query);
}

/** FR-28: count the recipients shown in the Admin broadcast confirmation. */
async function getAdminAnnouncementRecipientCount(audience, category) {
  return adminMessages.getAnnouncementRecipientCount(audience, category);
}

/** FR-28: delegate a direct Admin message to its owning service. */
async function sendAdminDirectMessage(adminId, input) {
  return adminMessages.sendDirectMessage(adminId, input);
}

/** FR-28: delegate an Admin reply to its owning service. */
async function replyToAdminMessageThread(threadId, adminId, body) {
  return adminMessages.sendThreadReply(threadId, adminId, body, true);
}

/** FR-28: delegate an Admin broadcast to its owning service. */
async function sendAdminAnnouncement(adminId, sessionId, input) {
  return adminMessages.sendAnnouncement(adminId, sessionId, input);
}

/** FR-28: list Admin direct threads and announcements. */
async function getAdminMessageInbox(options) {
  return adminMessages.getAdminInbox(options);
}

/** FR-28: read an Admin direct thread and its replies. */
async function getAdminMessageThread(threadId, adminId) {
  return adminMessages.getAdminThread(threadId, adminId);
}

/** FR-28: read an Admin announcement. */
async function getAdminAnnouncement(announcementId) {
  return adminMessages.getAdminAnnouncement(announcementId);
}

/** FR-28: archive a direct Admin support thread. */
async function archiveAdminMessageThread(threadId, adminId) {
  return adminMessages.archiveAdminThread(threadId, adminId);
}

/** FR-09a / SEC-35: Admin view contains masked payout metadata and safety flags only. */
async function getSellerPayoutQueue() {
  return users.getSellerPayoutAdminQueue();
}

/** FR-83l: Admin sets a seller-level disbursement pause. */
async function setSellerPayoutHold(sellerId, { adminId, reason }) {
  return users.setSellerPayoutHold(sellerId, { adminId, reason });
}

/** FR-83l: Admin clears a payout pause with a separate reason. */
async function clearSellerPayoutHold(sellerId, { adminId, reason }) {
  return users.clearSellerPayoutHold(sellerId, { adminId, reason });
}

/** FR-69, SEC-39: return the server-calculated refundable balance. */
async function getRefundableBalance(orderId, actorId) {
  return escrowPayments.getRefundableBalance(orderId, actorId);
}

/** FR-69, SEC-39: list manual refund requests for the Admin queue. */
async function listManualRefunds(query, actorId) {
  return escrowPayments.listAdminManualRefunds(query, actorId);
}

/** FR-69, SEC-39: return one manual refund request for Admin review. */
async function getManualRefund(refundId, actorId) {
  return escrowPayments.getAdminManualRefund(refundId, actorId);
}

/** FR-69, SEC-39: create a step-up-protected manual refund request. */
async function requestManualRefund(orderId, actorId, sessionId, input) {
  return escrowPayments.requestManualRefund(orderId, actorId, sessionId, input);
}

/** FR-69, SEC-39: decide a step-up-protected manual refund request. */
async function decideManualRefund(refundId, actorId, sessionId, input) {
  return escrowPayments.decideManualRefund(refundId, actorId, sessionId, input, {
    isOrderPayoutReleased: payout.isOrderPayoutReleased,
    getOrderPayoutStatus: sellerPayouts.getOrderPayoutStatus,
  });
}

/** FR-69: list failed refunds that require admin attention. */
async function listFailedRefundsNeedingAttention(query) {
  return escrowPayments.listFailedRefundsNeedingAttention(query);
}

/** FR-69: queue a failed refund for manual admin retry. */
async function retryFailedRefund(refundId, actorId) {
  return escrowPayments.retryFailedRefund(refundId, actorId, {
    isOrderPayoutReleased: payout.isOrderPayoutReleased,
  });
}

/** FR-43, FR-56: list return requests for Admin review. */
async function listReturnRequests(query) {
  return returnRequests.listAdminReturnRequests(query);
}

/** FR-43, FR-56: return one full return record for Admin review. */
async function getReturnRequest(returnId) {
  return returnRequests.getAdminReturnRequest(returnId);
}

/** FR-43, FR-45, FR-56: decide a return with the existing Admin step-up gate. */
async function decideReturnRequest(returnId, adminId, sessionId, input) {
  return returnRequests.decideReturnRequest(returnId, adminId, sessionId, input, {
    hasOpenDispute: disputes.hasOpenDisputeInTransaction,
    hasOpenOtherPayoutIssue: chargebacks.hasOpenPayoutIssue,
    failInitiatedPayout: sellerPayouts.failInitiatedPayoutForReturn,
  });
}

/** FR-57, FR-58: record a chargeback with the existing Admin step-up gate. */
async function recordChargeback(orderId, adminId, sessionId, input) {
  return chargebacks.recordChargeback(orderId, adminId, sessionId, input, {
    failInitiatedPayout: sellerPayouts.failInitiatedPayoutForChargeback,
  });
}

/** FR-57, FR-58: resolve a chargeback with the existing Admin step-up gate. */
async function resolveChargeback(chargebackId, adminId, sessionId, input) {
  return chargebacks.resolveChargeback(chargebackId, adminId, sessionId, input);
}

/** FR-66: Admin manual identity check with one-use step-up delegates storage to users.service. */
async function verifySellerIdentity(sellerId, { adminId, sessionId, note, stepUpGrant }) {
  return users.verifyApprovedSellerIdentity(sellerId, {
    adminId, sessionId, note, stepUpGrant,
  });
}

// ---- FR-54: listings ----

/** FR-54, FR-19a: approve a listing to go live (delegates to listings.service). */
async function approveListing(listingId, reviewerId) {
  return listings.approveListing(listingId, reviewerId);
}

/** FR-54, FR-21: reject/unpublish a listing with a reason (delegates to listings.service). */
async function rejectListing(listingId, { reviewerId, reason }) {
  return listings.rejectOrUnpublishListing(listingId, { reviewerId, reason });
}

/** FR-54, FR-18: manually set the Verified badge (delegates to listings.service). */
async function grantVerifiedBadge(listingId, { granted, reviewerId }) {
  return listings.setVerifiedBadge(listingId, { granted, reviewerId });
}

// ---- FR-55: monitor orders/delivery/COD (read-only aggregation) ----

/** FR-55, FR-45h: combined held-orders + dispute view for ops (delegates to payout.service). */
async function getOperationsOverview() {
  // Delegates to the owning modules' existing read functions rather than
  // querying `orders` / `cod_collections` directly from here.
  return payout.getHeldOrdersWithDisputeStatus(); // combined HELD + dispute view (FR-44/FR-45h) already covers most of this
}

// ---- FR-56: disputes ----

/** FR-56, FR-45: resolve a dispute (delegates to disputes.service). */
async function resolveDispute(disputeId, input) {
  return disputes.resolveDispute(disputeId, input, {
    failInitiatedPayoutForDispute: sellerPayouts.failInitiatedPayoutForDispute,
    hasOpenOtherPayoutIssue: chargebacks.hasOpenPayoutIssue,
  });
}

// ---- FR-57: delivery partner config ----

/** FR-57, FR-40a: admin creates/activates delivery partners (delegates to delivery.service). */
async function manageDeliveryPartner(action, ...args) {
  if (action === 'create') return delivery.createDeliveryPartner(...args);
  if (action === 'setActive') return delivery.setDeliveryPartnerActive(...args);
  throw new ValidationError(`Unknown delivery partner admin action: ${action}`);
}

// ---- FR-58: fee configuration ----

/** FR-58, FR-50: admin adjusts the commission % (delegates to settlement.service). */
async function configureFees(newCommissionPercent, adminId, options = {}) {
  return settlement.adjustCommissionPercent(newCommissionPercent, adminId, {
    ...options,
    consumeStepUpGrantWithClient: users.consumeStepUpGrantWithClient,
  });
}

// ---- FR-59: advertising/analytics ----

/**
 * FR-59: no ad_campaigns table exists yet (per schema.sql's own note —
 * "future ad_campaigns table, not yet modeled — deferred"). This is a
 * placeholder so the route/router surface exists; do NOT build real logic
 * against it until that table is scoped and added to schema.sql.
 */
async function getAdvertisingOverview() {
  return { note: 'FR-59 deferred — ad_campaigns table not yet modeled in schema.sql' };
}

module.exports = {
  suspendUser,
  reviewSellerApplication,
  getSellerApplicationQueue,
  revealAdminUserContact,
  searchAdminMessageRecipients,
  getAdminAnnouncementRecipientCount,
  sendAdminDirectMessage,
  replyToAdminMessageThread,
  sendAdminAnnouncement,
  getAdminMessageInbox,
  getAdminMessageThread,
  getAdminAnnouncement,
  archiveAdminMessageThread,
  getSellerPayoutQueue,
  setSellerPayoutHold,
  clearSellerPayoutHold,
  getRefundableBalance,
  listManualRefunds,
  getManualRefund,
  requestManualRefund,
  decideManualRefund,
  listFailedRefundsNeedingAttention,
  retryFailedRefund,
  listReturnRequests,
  getReturnRequest,
  decideReturnRequest,
  recordChargeback,
  resolveChargeback,
  listChargebacks: chargebacks.listAdminChargebacks,
  getChargeback: chargebacks.getAdminChargeback,
  verifySellerIdentity,
  approveListing,
  rejectListing,
  grantVerifiedBadge,
  getOperationsOverview,
  resolveDispute,
  manageDeliveryPartner,
  configureFees,
  getAdvertisingOverview,
};
