/**
 * lib/events.js
 *
 * Single source of truth for event names used on the in-process event bus
 * (see lib/eventBus.js). Any module.service.js that fires or listens for an
 * event MUST import the name from here — never inline a string literal like
 * 'order.status_changed' directly in a service file. This is what keeps the
 * emitter side and the listener side from silently drifting apart.
 *
 * Convention: '<owning module>.<past-tense event>'
 */

module.exports = {
  // Module 1: Identity & Users
  SELLER_APPLICATION_STATUS_CHANGED: 'seller_application.status_changed', // FR-07
  SELLER_SUSPENDED: 'seller.suspended', // FR-10

  // Module 3: Listings
  LISTING_STATUS_CHANGED: 'listing.status_changed', // FR-19, FR-21
  LISTING_REVISION_DECIDED: 'listing_revision.decided', // FR-73
  LISTING_REVISION_BLOCKED_BY_RESERVATION: 'listing_revision.blocked_by_reservation', // FR-73

  // Module 5: Messaging & Negotiation
  OFFER_CREATED: 'offer.created', // FR-29
  OFFER_COUNTERED: 'offer.countered', // FR-29
  OFFER_ACCEPTED: 'offer.accepted', // FR-29
  MESSAGE_SENT: 'message.sent', // FR-28
  ADMIN_MESSAGE_EMAIL_CHECK: 'admin_message.email_check', // FR-28

  // Module 6: Orders
  ORDER_STATUS_CHANGED: 'order.status_changed', // FR-33
  ORDER_CANCELLED: 'order.cancelled', // FR-33a
  ORDER_FUNDED: 'order.funded', // FR-51
  ORDER_AUTO_CANCELLED: 'order.auto_cancelled', // FR-51
  ORDER_HANDED_OVER: 'order.handed_over', // FR-51
  ORDER_DELIVERED: 'order.delivered', // FR-51
  REVIEW_WAITING: 'review.waiting', // FR-27b
  REVIEWS_REVEALED: 'reviews.revealed', // FR-27b

  // Module 8: Delivery
  DELIVERY_STATUS_CHANGED: 'delivery.status_changed', // FR-41, FR-42

  // Module 9: Disputes
  DISPUTE_FILED: 'dispute.filed', // FR-43
  DISPUTE_EVIDENCE_ADDED: 'dispute.evidence_added', // FR-43c
  DISPUTE_SLA_BREACHED: 'dispute.sla_breached', // FR-56
  DISPUTE_RESOLVED: 'dispute.resolved', // FR-45
  DISPUTE_RESOLUTION_COMMITTED: 'dispute.resolution_committed', // FR-51
  DISPUTE_REFUND_EXCEPTION_REQUIRED: 'dispute.refund_exception_required', // FR-45
  RETURN_REQUESTED: 'return.requested', // FR-43
  RETURN_SELLER_RESPONDED: 'return.seller_responded', // FR-43
  RETURN_DECIDED: 'return.decided', // FR-43, FR-45
  MANUAL_REFUND_SUCCEEDED: 'manual_refund.succeeded', // FR-45, FR-69
  REFUND_STATUS_CHANGED: 'refund.status_changed', // FR-51, FR-69

  // Module 9a: Payout Hold
  PAYOUT_HELD: 'payout.held', // FR-45b
  PAYOUT_RELEASED: 'payout.released', // FR-47
  PAYOUT_FORCE_RELEASED: 'payout.force_released', // FR-45e
  PAYOUT_PAID: 'payout.paid', // FR-48
  PAYOUT_FAILED: 'payout.failed', // FR-48
  HELD_FUNDS_REMINDER: 'held_funds.reminder', // FR-65, FR-51
};
