/**
 * Owns: FR-32a, FR-63 and FR-63a reservation creation.
 * Tables owned: reservations, supported_delivery_cities
 */

const db = require('../db.service');
const orders = require('./orders.service');
const settlement = require('./settlement.service');
const users = require('./users.service');
const listingSearch = require('./listingSearch.service');
const pageSnapshots = require('./pageSnapshots.service');
const { validatePhone } = require('../lib/authValidation');
const {
  NotFoundError,
  ValidationError,
  ForbiddenError,
  ConflictError,
  UnprocessableEntityError,
  ConfigurationError,
} = require('../lib/errors');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const DEFAULT_SETTINGS = Object.freeze({
  reservationMinutes: '60',
  maxUnpaidReservations: '3',
  deliveryFeePkr: '300',
});

function requiredText(value, label, minLength, maxLength) {
  if (typeof value !== 'string') throw new ValidationError(`${label} must be a string.`);
  const text = value.trim();
  if (text.length < minLength || text.length > maxLength) {
    throw new ValidationError(`${label} must be ${minLength} to ${maxLength} characters.`);
  }
  return text;
}

function optionalText(value, label, maxLength) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new ValidationError(`${label} must be a string.`);
  const text = value.trim();
  if (text.length > maxLength) throw new ValidationError(`${label} must be at most ${maxLength} characters.`);
  return text || null;
}

/** FR-32a: validate and normalize the immutable delivery address snapshot. */
function validateAddress(address) {
  if (!address || typeof address !== 'object' || Array.isArray(address)) {
    throw new ValidationError('A delivery address is required.');
  }
  if (typeof address.cityId !== 'string' || !UUID.test(address.cityId)) {
    throw new ValidationError('cityId must be a UUID.');
  }
  return {
    recipientName: requiredText(address.recipientName, 'recipientName', 2, 100),
    phone: validatePhone(address.phone),
    cityId: address.cityId,
    addressLine1: requiredText(address.addressLine1, 'addressLine1', 5, 200),
    addressLine2: optionalText(address.addressLine2, 'addressLine2', 200),
    postalCode: optionalText(address.postalCode, 'postalCode', 20),
  };
}

function parsePositiveInteger(value, key) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw new ConfigurationError(`Invalid platform setting: ${key}`);
  }
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new ConfigurationError(`Invalid platform setting: ${key}`);
  }
  return parsed;
}

function parseDeliveryFee(value) {
  if (typeof value !== 'string' || !/^\+?\d+(?:\.\d{1,2})?$/.test(value)) {
    throw new ConfigurationError('Invalid platform setting: delivery_fee_pkr');
  }
  const integerPart = value.replace(/^\+/, '').split('.')[0].replace(/^0+/, '') || '0';
  if (integerPart.length > 10) {
    throw new ConfigurationError('Invalid platform setting: delivery_fee_pkr');
  }
  return value.replace(/^\+/, '');
}

function parseCommissionPercentSetting(value) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,2})(?:\.\d{1,2})?$/.test(value)) {
    throw new ConfigurationError('Invalid platform setting: commission_percent');
  }
  const percentParts = value.split('.');
  const integerVal = Number(percentParts[0]);
  if (integerVal > 100 || (integerVal === 100 && percentParts[1] && Number(percentParts[1]) > 0)) {
    throw new ConfigurationError('Invalid platform setting: commission_percent');
  }
  return value;
}

/** FR-63: parse the documented defaults and exact NUMERIC(12,2) fee. */
function parseReservationSettings(values) {
  return {
    reservationMinutes: parsePositiveInteger(values.reservationMinutes, 'reservation_minutes'),
    maxUnpaidReservations: parsePositiveInteger(values.maxUnpaidReservations, 'max_unpaid_reservations'),
    deliveryFeePkr: parseDeliveryFee(values.deliveryFeePkr),
  };
}

async function getSettingOrDefault(key, fallback) {
  try {
    return await settlement.getSetting(key);
  } catch (error) {
    if (error instanceof NotFoundError) return fallback;
    throw error;
  }
}

async function readReservationSettings() {
  const [reservationMinutes, maxUnpaidReservations, deliveryFeePkr] = await Promise.all([
    getSettingOrDefault('reservation_minutes', DEFAULT_SETTINGS.reservationMinutes),
    getSettingOrDefault('max_unpaid_reservations', DEFAULT_SETTINGS.maxUnpaidReservations),
    getSettingOrDefault('delivery_fee_pkr', DEFAULT_SETTINGS.deliveryFeePkr),
  ]);
  return parseReservationSettings({ reservationMinutes, maxUnpaidReservations, deliveryFeePkr });
}

function validateExpectedPrice(value) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' && typeof value !== 'number') {
    throw new ValidationError('expectedPrice must be a decimal amount.');
  }
  const price = String(value);
  if (!/^\+?\d{1,10}(?:\.\d{1,2})?$/.test(price)) {
    throw new ValidationError('expectedPrice must be a decimal amount with at most two decimal places.');
  }
  return price.replace(/^\+/, '');
}

async function bumpListingSearchVersion(client, listingId) {
  const { rows } = await client.query(
    `UPDATE listings SET search_version = search_version + 1, updated_at = now()
     WHERE id = $1 RETURNING search_version`,
    [listingId]
  );
  if (!rows[0]) throw new NotFoundError('listing', listingId);
  await listingSearch.enqueueListingSearchSync(client, listingId, rows[0].search_version);
  await pageSnapshots.enqueueListingSnapshotSync(client, listingId, rows[0].search_version);
}

/** FR-61, FR-62: mark a still-valid reservation paid using database time. */
async function markReservationPaid(client, reservationId) {
  const { rows } = await client.query(
    `UPDATE reservations
     SET status = 'paid', paid_at = now()
     WHERE id = $1 AND status = 'active' AND expires_at > now()
     RETURNING id`,
    [reservationId]
  );
  return rows[0] || null;
}

/** FR-61, FR-62: expire an active reservation after a confirmed late payment. */
async function expireReservationForLatePayment(client, reservationId) {
  const { rows } = await client.query(
    `UPDATE reservations
     SET status = 'expired', ended_at = now(), end_reason = 'expired'
     WHERE id = $1 AND status = 'active' AND expires_at <= now()
     RETURNING id`,
    [reservationId]
  );
  return rows[0] || null;
}

/** FR-33a, FR-63a, FR-72: find the live reservation owned by a listing. */
async function getLiveReservationForListing(client, listingId) {
  const { rows } = await client.query(
    `SELECT id
     FROM reservations
     WHERE listing_id = $1
       AND (status = 'paid' OR (status = 'active' AND expires_at > now()))
     LIMIT 1`,
    [listingId]
  );
  return rows[0] || null;
}

/** FR-33a, FR-63a, FR-72: lock an owning reservation after its order is locked. */
async function lockReservationForSystemAction(client, reservationId) {
  const { rows } = await client.query(
    `SELECT id, listing_id, status, expires_at, end_reason,
           expires_at <= now() AS is_expired
     FROM reservations
     WHERE id = $1
     FOR UPDATE`,
    [reservationId]
  );
  return rows[0] || null;
}

/** FR-65: lock and read the reservation snapshot used for payout settlement. */
async function lockReservationForPayout(client, reservationId) {
  const { rows } = await client.query(
    `SELECT id, listing_id, status, item_price_snapshot, delivery_fee_snapshot, currency,
            commission_percent_snapshot
     FROM reservations
     WHERE id = $1
     FOR UPDATE`,
    [reservationId]
  );
  return rows[0] || null;
}

/** FR-33a, FR-63a, FR-72: close an owning reservation with its system end reason. */
async function endReservationForSystemAction(client, reservationId, {
  status,
  endReason,
  allowedStatuses,
}) {
  const { rows } = await client.query(
    `UPDATE reservations
     SET status = $2, ended_at = COALESCE(ended_at, now()), end_reason = $3
     WHERE id = $1 AND status::text = ANY($4::text[])
     RETURNING id`,
    [reservationId, status, endReason, allowedStatuses]
  );
  return rows[0] || null;
}

/** FR-63a: claim a bounded set of expired reservation ids without changing their state. */
async function getDueReservationIds(limit = 100) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new ValidationError('Reservation expiry batch limit must be from 1 to 100.');
  }
  return db.withTransaction(async (client) => {
    const { rows } = await client.query(
      `SELECT id
       FROM reservations
       WHERE status = 'active' AND expires_at <= now()
       ORDER BY expires_at, id
       LIMIT $1
       FOR UPDATE SKIP LOCKED`,
      [limit]
    );
    return rows.map(({ id }) => id);
  });
}

/** FR-60a: list only active delivery cities supported for checkout. */
async function listActiveSupportedDeliveryCities() {
  // cross-module read: cities (owned by users.service.js)
  const { rows } = await db.read(
    `SELECT city.id, city.name
     FROM supported_delivery_cities supported
     JOIN cities city ON city.id = supported.city_id
     WHERE supported.active = true
     ORDER BY city.name, city.id`
  );
  return rows;
}

/** FR-86: list all cities with their supported-delivery setting for Admin management. */
async function listAdminSupportedDeliveryCities() {
  const { rows } = await db.read(
    `SELECT city.id AS "cityId", city.name,
            COALESCE(supported.active, false) AS active
     FROM cities city
     LEFT JOIN supported_delivery_cities supported ON supported.city_id = city.id
     ORDER BY city.name, city.id`
  );
  return rows;
}

/** FR-86: upsert whether a city is available for new delivery addresses. */
async function setSupportedDeliveryCity(cityId, active) {
  if (typeof cityId !== 'string' || !UUID.test(cityId)) {
    throw new ValidationError('cityId must be a UUID.');
  }
  if (typeof active !== 'boolean') {
    throw new ValidationError('active must be a boolean.');
  }

  return db.withTransaction(async (client) => {
    const { rows: cityRows } = await client.query(
      'SELECT id FROM cities WHERE id = $1 FOR KEY SHARE',
      [cityId]
    );
    if (!cityRows[0]) throw new NotFoundError('city', cityId);

    const { rows } = await client.query(
      `INSERT INTO supported_delivery_cities (city_id, active)
       VALUES ($1, $2)
       ON CONFLICT (city_id) DO UPDATE
       SET active = EXCLUDED.active, updated_at = now()
       WHERE supported_delivery_cities.active IS DISTINCT FROM EXCLUDED.active
       RETURNING city_id, active`,
      [cityId, active]
    );
    return rows[0]
      ? { cityId: rows[0].city_id, active: rows[0].active }
      : { cityId, active };
  });
}

/** FR-61, FR-62: return a buyer's reservation snapshot without seller or provider data. */
async function getBuyerReservationSnapshot(reservationId, buyerId) {
  if (typeof reservationId !== 'string' || !UUID.test(reservationId)
      || typeof buyerId !== 'string' || !UUID.test(buyerId)) {
    throw new ValidationError('Reservation and buyer ids must be UUIDs.');
  }
  // cross-module read: cities (owned by users.service.js)
  const { rows } = await db.read(
    `SELECT r.status, r.expires_at, r.item_price_snapshot, r.delivery_fee_snapshot,
            r.total_amount_snapshot, r.currency, r.recipient_name, c.name AS city,
            r.address_line1
     FROM reservations r
     JOIN cities c ON c.id = r.city_id
     WHERE r.id = $1 AND r.buyer_id = $2`,
    [reservationId, buyerId]
  );
  const row = rows[0];
  if (!row) throw new NotFoundError('reservation', reservationId);
  return {
    status: row.status,
    expiresAt: row.expires_at,
    itemPrice: String(row.item_price_snapshot),
    deliveryFee: String(row.delivery_fee_snapshot),
    total: String(row.total_amount_snapshot),
    currency: row.currency,
    recipientName: row.recipient_name,
    city: row.city,
    addressLine1: row.address_line1,
  };
}

/** FR-34: return reservation currency and delivery city for seller order reads. */
async function getSellerOrderDeliveryCities(reservationIds) {
  if (!reservationIds.length) return [];
  // cross-module read: cities (owned by users.service.js)
  const { rows } = await db.read(
    `SELECT r.id AS reservation_id, r.currency, city.name AS delivery_city
     FROM reservations r
     JOIN cities city ON city.id = r.city_id
     WHERE r.id = ANY($1::uuid[])`,
    [reservationIds]
  );
  return rows.map((row) => ({
    reservationId: row.reservation_id,
    currency: row.currency,
    deliveryCity: row.delivery_city,
  }));
}

/** FR-68: return the reservation price and courier address snapshot for an Admin read. */
async function getAdminOrderReservationSnapshot(reservationId) {
  if (typeof reservationId !== 'string' || !UUID.test(reservationId)) {
    throw new ValidationError('reservationId must be a UUID.');
  }
  const { rows } = await db.read(
    `SELECT id, status, expires_at, item_price_snapshot, delivery_fee_snapshot,
            total_amount_snapshot, recipient_name, recipient_phone, city_id,
            address_line1, address_line2, postal_code
     FROM reservations
     WHERE id = $1`,
    [reservationId]
  );
  const row = rows[0];
  if (!row) return null;
  const city = await users.getCityById(row.city_id);
  if (!city) return null;
  return {
    id: row.id,
    status: row.status,
    expiresAt: row.expires_at,
    amounts: {
      itemPrice: String(row.item_price_snapshot),
      deliveryFee: String(row.delivery_fee_snapshot),
      total: String(row.total_amount_snapshot),
    },
    deliveryAddress: {
      recipientName: row.recipient_name,
      phone: row.recipient_phone,
      city: city.name,
      addressLine1: row.address_line1,
      addressLine2: row.address_line2,
      postalCode: row.postal_code,
    },
  };
}

/** FR-32a, FR-63, FR-63a: atomically reserve a published listing for one buyer. */
async function buyListing(listingId, buyerId, input) {
  if (typeof listingId !== 'string' || !UUID.test(listingId)) {
    throw new ValidationError('listingId must be a UUID.');
  }
  const address = validateAddress(input?.address);
  const expectedPrice = validateExpectedPrice(input?.expectedPrice);
  const settings = await readReservationSettings();

  try {
    return await db.withTransactionRetry(async (client) => {
      const { rows: listingRows } = await client.query(
        `SELECT id, seller_id, status, asking_price, asking_price > 0 AS positive_price
         FROM listings WHERE id = $1 FOR UPDATE`,
        [listingId]
      );
      const listing = listingRows[0];
      if (!listing) throw new NotFoundError('listing', listingId);
      if (listing.status !== 'published' || !listing.positive_price) {
        throw new ConflictError('Listing is not available for purchase.');
      }
      if (listing.seller_id === buyerId) {
        throw new ForbiddenError('You cannot buy your own listing.', 'not_allowed');
      }

      const city = await users.getCityById(address.cityId, client);
      if (!city) throw new NotFoundError('city', address.cityId);
      const { rows: supportedCityRows } = await client.query(
        'SELECT active FROM supported_delivery_cities WHERE city_id = $1',
        [address.cityId]
      );
      if (!supportedCityRows[0]?.active) {
        throw new UnprocessableEntityError('Delivery is not available in the selected city.', 'delivery_unavailable');
      }

      if (expectedPrice !== undefined) {
        const { rows: priceRows } = await client.query(
          'SELECT $1::numeric = $2::numeric AS matches',
          [listing.asking_price, expectedPrice]
        );
        if (!priceRows[0].matches) {
          throw new ConflictError('The listing price changed. Refresh the listing before buying.');
        }
      }

      if (!(await users.lockBuyerForMoneyAction(client, buyerId))) {
        throw new NotFoundError('buyer', buyerId);
      }

      const { rows: expiredCandidates } = await client.query(
        `SELECT id
         FROM reservations
         WHERE listing_id = $1 AND status = 'active' AND expires_at <= now()
         ORDER BY id`,
        [listingId]
      );
      if (expiredCandidates.length) {
        const expiredIds = expiredCandidates.map((row) => row.id);
        await orders.cancelExpiredReservationOrders(client, expiredIds);
        const { rows: expiredRows } = await client.query(
          `UPDATE reservations
           SET status = 'expired', ended_at = now(), end_reason = 'expired'
           WHERE id = ANY($1::uuid[]) AND status = 'active' AND expires_at <= now()
           RETURNING id`,
          [expiredIds]
        );
        if (expiredRows.length) await bumpListingSearchVersion(client, listingId);
      }

      const { rows: liveRows } = await client.query(
        `SELECT id FROM reservations
         WHERE listing_id = $1
           AND (status = 'paid' OR (status = 'active' AND expires_at > now()))
         LIMIT 1 FOR UPDATE`,
        [listingId]
      );
      if (liveRows.length) throw new ConflictError('Listing is already reserved or sold.', 'listing_unavailable');

      const { rows: countRows } = await client.query(
        `SELECT count(*)::int AS count FROM reservations
         WHERE buyer_id = $1 AND status = 'active' AND expires_at > now()`,
        [buyerId]
      );
      if (countRows[0].count >= settings.maxUnpaidReservations) {
        throw new ConflictError('You have reached the active unpaid reservation limit.');
      }

      const platformSettings = await settlement.getSettingsForTransaction(client, ['commission_percent']);
      const commissionPercent = parseCommissionPercentSetting(platformSettings.commission_percent);

      const { rows: reservationRows } = await client.query(
        `INSERT INTO reservations
           (listing_id, buyer_id, seller_id, status, item_price_snapshot,
            delivery_fee_snapshot, total_amount_snapshot, currency, recipient_name,
            recipient_phone, city_id, address_line1, address_line2, postal_code,
            commission_percent_snapshot, expires_at)
         VALUES
           ($1, $2, $3, 'active', $4::numeric, $5::numeric, $4::numeric + $5::numeric,
            'PKR', $6, $7, $8, $9, $10, $11, $12::numeric,
            now() + ($13 * interval '1 minute'))
         RETURNING id, item_price_snapshot, delivery_fee_snapshot, total_amount_snapshot,
                   currency, expires_at`,
        [
          listingId,
          buyerId,
          listing.seller_id,
          listing.asking_price,
          settings.deliveryFeePkr,
          address.recipientName,
          address.phone,
          address.cityId,
          address.addressLine1,
          address.addressLine2,
          address.postalCode,
          commissionPercent,
          settings.reservationMinutes,
        ]
      );
      const reservation = reservationRows[0];

      const { rows: orderRows } = await client.query(
        `INSERT INTO orders
           (accepted_offer_id, reservation_id, listing_id, buyer_id, seller_id,
            agreed_item_price, delivery_fee, delivery_address,
            payment_method_preference, status)
         SELECT NULL, r.id, r.listing_id, r.buyer_id, r.seller_id,
                r.item_price_snapshot, r.delivery_fee_snapshot,
                '[reservation snapshot]', 'fixed_price_gateway', 'reserved'
         FROM reservations r WHERE r.id = $1
         RETURNING id`,
        [reservation.id]
      );
      await bumpListingSearchVersion(client, listingId);

      return {
        orderId: orderRows[0].id,
        reservationId: reservation.id,
        status: 'reserved',
        expiresAt: reservation.expires_at,
        itemPrice: reservation.item_price_snapshot,
        deliveryFee: reservation.delivery_fee_snapshot,
        total: reservation.total_amount_snapshot,
        currency: reservation.currency,
        payment: null,
      };
    });
  } catch (error) {
    if (error?.code === '23505' && [
      'reservations_one_live_or_sold_per_listing',
      'orders_reservation_id_key',
    ].includes(error.constraint)) {
      throw new ConflictError('Listing is already reserved or sold.', 'listing_unavailable');
    }
    throw error;
  }
}

/** FR-88: active unpaid reservations are unresolved buyer or seller obligations. */
async function hasActiveAccountDeletionReservation(client, userId) {
  const { rows } = await client.query(
    `SELECT 1 FROM reservations
     WHERE (buyer_id = $1::uuid OR seller_id = $1::uuid)
       AND status = 'active' AND paid_at IS NULL
     LIMIT 1`,
    [userId]
  );
  return rows.length > 0;
}

/** FR-88: redact buyer address snapshots; the migration trigger permits only this anonymization. */
async function redactBuyerReservationAddressesForAccountDeletion(client, userId) {
  await client.query(
    `UPDATE reservations
     SET recipient_name = 'Deleted user',
         recipient_phone = 'deleted-address',
         city_id = NULL,
         address_line1 = 'Address removed',
         address_line2 = NULL,
         postal_code = NULL
     WHERE buyer_id = $1::uuid
       AND (recipient_name <> 'Deleted user' OR recipient_phone <> 'deleted-address'
         OR city_id IS NOT NULL OR address_line1 <> 'Address removed'
         OR address_line2 IS NOT NULL OR postal_code IS NOT NULL)`,
    [userId]
  );
}

module.exports = {
  validateAddress,
  parseReservationSettings,
  markReservationPaid,
  expireReservationForLatePayment,
  getDueReservationIds,
  getLiveReservationForListing,
  lockReservationForSystemAction,
  lockReservationForPayout,
  endReservationForSystemAction,
  listActiveSupportedDeliveryCities,
  listAdminSupportedDeliveryCities,
  setSupportedDeliveryCity,
  getBuyerReservationSnapshot,
  getSellerOrderDeliveryCities,
  getAdminOrderReservationSnapshot,
  buyListing,
  hasActiveAccountDeletionReservation,
  redactBuyerReservationAddressesForAccountDeletion,
};
