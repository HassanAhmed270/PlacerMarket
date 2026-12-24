/**
 * modules/listings.service.js
 *
 * Owns: FR-15 to FR-21a (specs.md section "3. Listings")
 * Tables owned: listings, listing_measurements, listing_images, listing_evidence
 *
 * Cross-module dependencies OUT:
 * - catalog.service.getMeasurementFieldDefs() to validate FR-15a values
 *   against the admin-defined field set for the listing's sub-category.
 * - users.service.isApprovedSeller() / isIdVerificationRequired()
 *   to gate seller listing actions (FR-08) and high-value publication on
 *   registered-email verification (FR-08a, FR-19b).
 * - catalog.service.assertReplicaDisclosureIfNeeded() / assertNotRentalListing()
 *   for FR-14/FR-14a validation at creation time.
 *
 * FR-18a (OPEN, Verified-badge criteria): no automatic scoring exists or is
 * planned yet — `is_verified` is a plain boolean a moderator sets by hand
 * after reviewing evidence. That's the deliberate interim behavior per
 * schema.sql, not a gap needing a thrown error.
 */

const db = require('../db.service');
const catalog = require('./catalog.service');
const users = require('./users.service');
const eventBus = require('../lib/eventBus');
const events = require('../lib/events');
const listingSearch = require('./listingSearch.service');
const pageSnapshots = require('./pageSnapshots.service');
const availability = require('./availability.service');
const reservations = require('./reservations.service');
const orders = require('./orders.service');
const { validateSeoChoice, buildSeoPayload, generateSeoRecommendation } = require('../lib/listingSeo');
const { canonicalListingUrl } = require('../lib/listingUrls');
const { performance } = require('node:perf_hooks');
const { logger: defaultLogger } = require('../lib/logger');
const {
  NotFoundError, ValidationError, ForbiddenError, ConflictError, ConfigurationError,
} = require('../lib/errors');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MIN_LISTING_IMAGES = 3;
const MAX_LISTING_IMAGES = 6;
let systemTakedownHandler = null;
const EDITABLE_LISTING_FIELDS = new Map([
  ['title', 'title'],
  ['mainCategoryId', 'main_category_id'],
  ['subCategoryId', 'sub_category_id'],
  ['sizeOptionId', 'size_option_id'],
  ['condition', 'condition'],
  ['replicaDisclosure', 'replica_disclosure'],
  ['askingPrice', 'asking_price'],
  ['description', 'description'],
  ['embellishmentDetail', 'embellishment_detail'],
  ['seoChoice', 'seo_choice'],
  ['seoTitle', 'seo_title'],
  ['seoDescription', 'seo_description'],
]);
const MANAGED_ATTRIBUTE_INPUTS = Object.freeze({
  color: { id: 'colorId', value: 'color', type: 'color' },
  fabric: { id: 'fabricId', value: 'fabricMaterial', type: 'fabric' },
  brand: { id: 'brandId', value: 'brand', type: 'brand' },
});
const CREATE_LISTING_FIELDS = new Set([
  'title', 'mainCategoryId', 'subCategoryId', 'condition', 'replicaDisclosure',
  'sizeOptionId',
  'askingPrice', 'description', 'fabricMaterial', 'brand', 'color',
  'seoChoice', 'seoTitle', 'seoDescription',
  'fabricId', 'brandId', 'colorId',
  'embellishmentDetail', 'measurements',
]);

/** FR-16, FR-74: require three through six listing images before submission or publication. */
function assertValidListingImageCount(count) {
  if (count < MIN_LISTING_IMAGES || count > MAX_LISTING_IMAGES) {
    throw new ValidationError(`A listing needs ${MIN_LISTING_IMAGES} to ${MAX_LISTING_IMAGES} photos before review`);
  }
}

/** FR-19: move a seller-owned draft or rejected listing into the review queue. */
async function transitionListingToReview(listingId, sellerId, expectedStatus) {
  await assertApprovedSeller(sellerId);
  return db.withTransaction(async (client) => {
    const { rows } = await client.query('SELECT * FROM listings WHERE id = $1 FOR UPDATE', [listingId]);
    const listing = rows[0];
    if (!listing) throw new NotFoundError('listing', listingId);
    if (listing.seller_id !== sellerId) throw new ForbiddenError('Not your listing');
    if (listing.status !== expectedStatus) {
      throw new ValidationError(`Only ${expectedStatus} listings may use this review transition`);
    }
    await catalog.validateSizeOption(
      client, listing.sub_category_id, listing.condition, listing.size_option_id
    );

    const { rows: imageRows } = await client.query(
      `SELECT count(*)::int AS count,
              count(*) FILTER (WHERE processing_state <> 'ready')::int AS unprocessed,
              count(*) FILTER (WHERE slot = 'front' AND processing_state = 'ready')::int AS front,
              count(*) FILTER (WHERE slot = 'back' AND processing_state = 'ready')::int AS back,
              count(*) FILTER (WHERE slot = 'other' AND processing_state = 'ready')::int AS other
       FROM listing_images WHERE listing_id = $1`, [listingId]
    );
    assertValidListingImageCount(imageRows[0].count);
    if (imageRows[0].unprocessed > 0 || !imageRows[0].front || !imageRows[0].back || !imageRows[0].other) {
      throw new ValidationError('Front, Back, and Other photos must finish processing before submission');
    }
    const requiresId = await users.isIdVerificationRequired(listing.asking_price);
    const { rows: updated } = await client.query(
      `UPDATE listings
       SET status = 'pending_review', requires_id_verification = $1, updated_at = now()
       WHERE id = $2 RETURNING *`,
      [requiresId, listingId]
    );
    await eventBus.emitAsync(events.LISTING_STATUS_CHANGED, { listingId, status: 'pending_review' }, { transaction: client });
    return updated[0];
  });
}

/** FR-08: seller listing operations require a currently approved, active seller. */
async function assertApprovedSeller(sellerId) {
  if (!(await users.isApprovedSeller(sellerId))) {
    throw new ForbiddenError('Only active approved sellers can manage listings (FR-08)', 'seller_not_approved');
  }
}

/** FR-61, FR-62: enqueue search and page snapshots after availability changes. */
async function syncAvailabilityProjection(client, listingId) {
  const { rows } = await client.query(
    `UPDATE listings
     SET search_version = search_version + 1, updated_at = now()
     WHERE id = $1
     RETURNING search_version`,
    [listingId]
  );
  if (!rows[0]) throw new NotFoundError('listing', listingId);
  await listingSearch.enqueueListingSearchSync(client, listingId, rows[0].search_version);
  await pageSnapshots.enqueueListingSnapshotSync(client, listingId, rows[0].search_version);
  return rows[0].search_version;
}

async function expireOneDueReservation(reservationId) {
  return db.withTransactionRetry(async (client) => {
    const orderId = await orders.getOrderIdForReservation(client, reservationId);
    if (!orderId) return false;
    const context = await orders.getMoneyLockContext(client, orderId);
    if (!context || context.reservation_id !== reservationId) return false;
    if (!(await lockListingForMoneyAction(client, context.listing_id))) return false;
    if (!(await users.lockBuyerForMoneyAction(client, context.buyer_id))) return false;

    const order = await orders.lockReservationOrderForSystemAction(client, orderId);
    if (!order || order.listing_id !== context.listing_id ||
        order.buyer_id !== context.buyer_id || order.reservation_id !== reservationId) return false;
    const reservation = await reservations.lockReservationForSystemAction(client, reservationId);
    if (!reservation || reservation.status !== 'active' || !reservation.is_expired ||
        !['reserved', 'payment_pending'].includes(order.status)) return false;

    const cancelled = await orders.cancelExpiredReservationOrders(client, [reservationId]);
    if (!cancelled.some((row) => row.id === orderId)) return false;
    const expired = await reservations.endReservationForSystemAction(client, reservationId, {
      status: 'expired',
      endReason: 'expired',
      allowedStatuses: ['active'],
    });
    if (!expired) throw new ConflictError('The reservation changed during expiry.');

    await syncAvailabilityProjection(client, context.listing_id);
    return true;
  });
}

/** FR-63a: expire due unpaid reservations in bounded, independent transactions. */
async function expireDueReservations({ limit = 100, timeBudgetMs = 20000, logger = defaultLogger } = {}) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new ValidationError('Reservation expiry batch limit must be from 1 to 100.');
  }
  if (!Number.isFinite(timeBudgetMs) || timeBudgetMs <= 0) {
    throw new ValidationError('Reservation expiry time budget must be positive.');
  }

  const startedAt = performance.now();
  const candidates = await reservations.getDueReservationIds(limit);
  const counts = { processed: 0, skipped: 0, failed: 0 };
  for (let index = 0; index < candidates.length; index += 1) {
    if (performance.now() - startedAt >= timeBudgetMs) {
      counts.skipped += candidates.length - index;
      break;
    }
    try {
      if (await expireOneDueReservation(candidates[index])) counts.processed += 1;
      else counts.skipped += 1;
    } catch {
      counts.failed += 1;
    }
  }

  logger.info('Reservation expiry sweep completed', counts);
  return counts;
}

/** FR-63a, FR-65, FR-69, FR-72: lock the listing before buyer, order, and escrow rows. */
async function lockListingForMoneyAction(client, listingId) {
  const { rows } = await client.query(
    'SELECT id FROM listings WHERE id = $1 FOR UPDATE',
    [listingId]
  );
  return rows[0] || null;
}

/** FR-63a: inject the escrow-owned reservation handler without a circular service require. */
function setSystemTakedownHandler(handler) {
  if (typeof handler !== 'function') {
    throw new ValidationError('The system take-down handler must be a function.');
  }
  systemTakedownHandler = handler;
}

// ---- FR-15, FR-15a, FR-15b: create listing ----

/** FR-15, FR-15a, FR-15b: approved sellers create a draft listing. */
async function createListing(sellerId, data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new ValidationError('Listing details are required');
  }
  await assertApprovedSeller(sellerId);
  catalog.assertNotRentalListing(data); // FR-14a
  catalog.assertReplicaDisclosureIfNeeded(data); // FR-14
  const unsupported = Object.keys(data).find((key) => !CREATE_LISTING_FIELDS.has(key));
  if (unsupported) throw new ValidationError(`Unsupported or retired listing field: ${unsupported}`);
  if (typeof data.title !== 'string' || !data.title.trim() || data.title.trim().length > 150) {
    throw new ValidationError('title is required and must be at most 150 characters');
  }
  const input = { ...data, title: data.title.trim() };
  const seo = validateSeoChoice(input, input.condition);
  const [subCategory, city] = await Promise.all([
    catalog.getSubCategoryName(input.subCategoryId),
    users.getSellerCityName(sellerId),
  ]);

  const listing = await db.withTransaction(async (client) => {
    await catalog.lockSubCategoryForListing(client, input.subCategoryId);
    const sizeOption = await catalog.validateSizeOption(
      client, input.subCategoryId, input.condition, input.sizeOptionId
    );
    const attributes = {};
    for (const [key, attribute] of Object.entries(MANAGED_ATTRIBUTE_INPUTS)) {
      attributes[key] = await catalog.resolveListingAttribute(
        client, attribute.type, input[attribute.id], input[attribute.value], sellerId
      );
    }
    const { rows } = await client.query(
      `INSERT INTO listings
         (seller_id, main_category_id, sub_category_id, condition, title, replica_disclosure,
          asking_price, description, fabric_material, brand, color, fabric_id, brand_id, color_id,
          embellishment_detail, status, seo_choice, seo_title, seo_description, size_option_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'draft',$16,$17,$18,$19) RETURNING *`,
      [
        sellerId, input.mainCategoryId, input.subCategoryId, input.condition, input.title,
        input.replicaDisclosure, input.askingPrice, input.description, attributes.fabric?.value ?? null,
        attributes.brand?.value ?? null, attributes.color?.value ?? null,
        attributes.fabric?.id ?? null, attributes.brand?.id ?? null, attributes.color?.id ?? null,
        input.embellishmentDetail, seo.seoChoice, seo.seoTitle, seo.seoDescription, sizeOption?.id ?? null,
      ]
    );
    const listing = rows[0];

    await saveListingMeasurements(client, listing.id, input.subCategoryId, input.measurements); // FR-15a
    return listing;
  });
  return {
    ...listing,
    canonicalUrl: canonicalListingUrl(listing),
    seo: buildSeoPayload(listing, {
      condition: listing.condition, subCategory, color: listing.color,
      fabricMaterial: listing.fabric_material, brand: listing.brand, city,
    }),
  };
}

/** FR-82: preview recommended SEO text from validated structured listing fields. */
async function getSeoRecommendation(sellerId, details) {
  await assertApprovedSeller(sellerId);
  if (!details || typeof details !== 'object' || Array.isArray(details)) {
    throw new ValidationError('Structured listing details are required');
  }
  const supportedFields = new Set([
    'condition', 'subCategoryId', 'color', 'fabricMaterial', 'brand',
  ]);
  const unsupported = Object.keys(details).find((key) => !supportedFields.has(key));
  if (unsupported) throw new ValidationError(`Unsupported SEO recommendation field: ${unsupported}`);
  if (!catalog.listConditionTypes().includes(details.condition)) {
    throw new ValidationError('A valid listing condition is required');
  }
  if (typeof details.subCategoryId !== 'string' || !details.subCategoryId) {
    throw new ValidationError('A sub-category is required for an SEO recommendation');
  }
  for (const [field, limit] of [['color', 50], ['fabricMaterial', 100], ['brand', 100]]) {
    const value = details[field];
    if (value !== undefined && value !== null &&
        (typeof value !== 'string' || value.length > limit)) {
      throw new ValidationError(`${field} must be text up to ${limit} characters`);
    }
  }
  const subCategory = await catalog.getSubCategoryName(details.subCategoryId);
  if (!subCategory) throw new ValidationError('The selected sub-category does not exist');
  const city = await users.getSellerCityName(sellerId);
  return buildSeoPayload({ seo_choice: 'recommended' }, {
    condition: details.condition, subCategory, city,
    color: details.color, fabricMaterial: details.fabricMaterial, brand: details.brand,
  });
}

/** FR-15a: validates values against catalog.service's admin-defined field set before storing. */
async function saveListingMeasurements(client, listingId, subCategoryId, measurements) {
  if (measurements != null && !Array.isArray(measurements)) {
    throw new ValidationError('measurements must be an array');
  }
  const submitted = measurements || [];
  const defs = await catalog.getMeasurementFieldDefs(subCategoryId, { includeInactive: true });
  const submittedIds = new Set();
  const resolved = [];
  for (const m of submitted) {
    if (!m || typeof m !== 'object' || Array.isArray(m)) {
      throw new ValidationError('Each measurement needs one fieldName or fieldDefId and a value');
    }
    const hasName = Object.hasOwn(m, 'fieldName');
    const hasId = Object.hasOwn(m, 'fieldDefId');
    if (hasName === hasId) throw new ValidationError('Each measurement must specify exactly one of fieldName or fieldDefId');
    let matches;
    if (hasName && typeof m.fieldName === 'string') {
      matches = defs.filter((def) => def.field_name === m.fieldName);
    } else if (hasId && typeof m.fieldDefId === 'string') {
      matches = defs.filter((def) => def.id === m.fieldDefId);
    } else {
      throw new ValidationError('Each measurement needs a valid fieldName or fieldDefId');
    }
    if (!matches.length) throw new ValidationError('Unknown measurement field for this sub-category (FR-15a)');
    if (matches.length > 1) throw new ValidationError('Measurement field name is ambiguous; use its fieldDefId');
    const definition = matches[0];
    if (!definition.is_active) throw new ValidationError(`Measurement field "${definition.field_name}" is inactive`);
    if (submittedIds.has(definition.id)) throw new ValidationError(`Measurement field "${definition.field_name}" was submitted more than once`);
    submittedIds.add(definition.id);
    resolved.push({ definition, value: m.value });
  }
  const missingRequired = defs.find((definition) => definition.is_active && definition.required && !submittedIds.has(definition.id));
  if (missingRequired) {
    throw new ValidationError(`Required measurement field "${missingRequired.field_name}" is missing (FR-15a)`);
  }
  for (const { definition, value } of resolved) {
    await client.query(
      `INSERT INTO listing_measurements (listing_id, field_def_id, value) VALUES ($1, $2, $3)`,
      [listingId, definition.id, value]
    );
  }
}

/** FR-15a: report which catalog definitions have stored listing measurements. */
async function getReferencedMeasurementDefinitionIds(client, definitionIds) {
  if (!definitionIds.length) return [];
  const { rows } = await client.query(
    'SELECT DISTINCT field_def_id FROM listing_measurements WHERE field_def_id = ANY($1::uuid[])',
    [definitionIds]
  );
  return rows.map((row) => row.field_def_id);
}

/** FR-16, FR-20: the listing owner may add photos while a draft or rejected listing is editable. */
async function addListingImages(listingId, sellerId, imageUrls) {
  await assertApprovedSeller(sellerId);
  if (!Array.isArray(imageUrls)) throw new ValidationError('imageUrls must be an array');
  if (imageUrls.length === 0) return;

  return db.withTransaction(async (client) => {
    const { rows } = await client.query(
      'SELECT seller_id, status FROM listings WHERE id = $1 FOR UPDATE', [listingId]
    );
    if (!rows[0]) throw new NotFoundError('listing', listingId);
    if (rows[0].seller_id !== sellerId) throw new ForbiddenError('Not your listing');
    if (!['draft', 'rejected'].includes(rows[0].status)) {
      throw new ValidationError('Photos can only be added to draft or rejected listings');
    }

    const { rows: countRows } = await client.query(
      'SELECT count(*)::int AS count FROM listing_images WHERE listing_id = $1', [listingId]
    );
    const existingCount = countRows[0].count;
    if (existingCount + imageUrls.length > MAX_LISTING_IMAGES) {
      throw new ValidationError(`A listing cannot have more than ${MAX_LISTING_IMAGES} photos`);
    }
    for (const [index, url] of imageUrls.entries()) {
      await client.query(
        'INSERT INTO listing_images (listing_id, image_url, display_order) VALUES ($1, $2, $3)',
        [listingId, url, existingCount + index]
      );
    }
  });
}

/** FR-25: expose a listing's ordered photo rows to public detail reads. */
async function getListingImages(listingId) {
  const { rows } = await db.read(
    'SELECT id, image_url, display_order FROM listing_images WHERE listing_id = $1 ORDER BY display_order, id',
    [listingId]
  );
  return rows;
}

/** FR-61, FR-62: return only the listing fields needed on a buyer order screen. */
async function getBuyerOrderListingSummary(listingId) {
  const { rows } = await db.read(
    `SELECT l.id, l.title,
            (SELECT image.image_url
             FROM listing_images image
             WHERE image.listing_id = l.id AND image.processing_state = 'ready'
             ORDER BY image.display_order, image.id
             LIMIT 1) AS image_url
     FROM listings l
     WHERE l.id = $1`,
    [listingId]
  );
  if (!rows[0]) throw new NotFoundError('listing', listingId);
  return {
    id: rows[0].id,
    title: rows[0].title,
    imageUrl: rows[0].image_url || null,
  };
}

/** FR-34: return listing titles and first ready image URLs for seller order reads. */
async function getSellerOrderListingSummaries(listingIds) {
  if (!listingIds.length) return [];
  const { rows } = await db.read(
    `SELECT l.id AS listing_id, l.title,
            (SELECT image.image_url
             FROM listing_images image
             WHERE image.listing_id = l.id AND image.processing_state = 'ready'
             ORDER BY image.display_order, image.id
             LIMIT 1) AS image_url
     FROM listings l
     WHERE l.id = ANY($1::uuid[])`,
    [listingIds]
  );
  return rows.map((row) => ({
    listingId: row.listing_id,
    title: row.title,
    imageUrl: row.image_url || null,
  }));
}

/** FR-68: return the listing identity and title for an Admin reservation-order read. */
async function getAdminOrderSummary(listingId) {
  const { rows } = await db.read(
    'SELECT id, title FROM listings WHERE id = $1',
    [listingId]
  );
  return rows[0] || null;
}

/** FR-20: seller workspace list with status and safe image processing metadata. */
async function getOwnListings(sellerId) {
  // cross-module read: sub_categories (owned by catalog.service.js)
  // cross-module read: users and cities (owned by users.service.js)
  const { rows } = await db.query(
    `SELECT l.id, l.title, l.status, l.asking_price, l.created_at, l.updated_at, l.published_at, l.content_version,
            l.slug, l.short_id, l.seo_choice, l.seo_title, l.seo_description, l.condition,
            l.rejection_reason,
            l.main_category_id, l.sub_category_id, l.size_option_id, l.description,
            l.replica_disclosure, l.embellishment_detail,
            l.color, l.fabric_material, l.brand, sc.name AS sub_category_name, c.name AS seller_city,
       coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'slot', i.slot,
         'processingState', i.processing_state, 'imageUrl', CASE WHEN i.processing_state = 'ready' THEN i.image_url ELSE NULL END)
         ORDER BY i.display_order) FROM listing_images i WHERE i.listing_id = l.id), '[]'::jsonb) AS photos
     FROM listings l
     JOIN sub_categories sc ON sc.id = l.sub_category_id
     JOIN users u ON u.id = l.seller_id
     LEFT JOIN cities c ON c.id = u.city_id
     WHERE l.seller_id = $1 ORDER BY l.updated_at DESC, l.id DESC LIMIT 100`, [sellerId]
  );
  return rows.map((listing) => ({
    ...listing,
    canonicalUrl: canonicalListingUrl(listing),
    seo: buildSeoPayload(listing, {
      condition: listing.condition, subCategory: listing.sub_category_name,
      color: listing.color, fabricMaterial: listing.fabric_material, brand: listing.brand,
      city: listing.seller_city,
    }),
  }));
}

/** FR-82c: return the canonical URL components for a listing. */
async function getListingUrlData(listingId) {
  const { rows } = await db.query('SELECT id, slug, short_id FROM listings WHERE id = $1', [listingId]);
  if (!rows[0]) throw new NotFoundError('listing', listingId);
  return rows[0];
}

/** FR-19: sellers explicitly submit a draft after completing its required photos. */
async function submitListingForReview(listingId, sellerId) {
  return transitionListingToReview(listingId, sellerId, 'draft');
}

// ---- FR-17, FR-18, FR-18a: evidence & verified badge ----

/** FR-17: seller optionally submits authenticity evidence (receipts, tags, docs). */
async function submitAuthenticityEvidence(listingId, sellerId, evidenceUrls) {
  await assertApprovedSeller(sellerId);
  const { rows } = await db.query('SELECT seller_id FROM listings WHERE id = $1', [listingId]);
  if (!rows[0]) throw new NotFoundError('listing', listingId);
  if (rows[0].seller_id !== sellerId) throw new ForbiddenError('Not your listing');

  const inserts = evidenceUrls.map((url) =>
    db.query(
      'INSERT INTO listing_evidence (listing_id, evidence_url, evidence_type) VALUES ($1, $2, $3)',
      [listingId, url, null]
    )
  );
  await Promise.all(inserts);
}

/**
 * FR-18 / FR-18a: admin/moderator reviews evidence and manually grants (or
 * doesn't grant) the Verified badge. No automated criteria — see file header.
 */
async function setVerifiedBadge(listingId, { granted, reviewerId }) {
  const { rows } = await db.query(
    `UPDATE listings
     SET is_verified = $1,
         verified_by = CASE WHEN $1 THEN $2::uuid ELSE NULL END,
         verified_at = CASE WHEN $1 THEN now() ELSE NULL END
     WHERE id = $3 RETURNING *`,
    [granted, reviewerId, listingId]
  );
  if (!rows[0]) throw new NotFoundError('listing', listingId);
  return rows[0];
}

// ---- FR-19, FR-19a, FR-19b: moderation queue & go-live ----

/** FR-19: ONE unified moderation queue; high-value / evidence-submitted listings are flagged inline, not split out. */
async function getModerationQueue() {
  // cross-module read: platform_settings (owned by settlement.service.js), allowed for this queue view.
  const { rows } = await db.query(
    `WITH pending_listings AS (
       SELECT l.*,
              (l.asking_price > (SELECT value::numeric FROM platform_settings WHERE key = 'high_value_threshold_pkr')) AS is_high_value,
              EXISTS(SELECT 1 FROM listing_evidence e WHERE e.listing_id = l.id) AS has_evidence_submitted
       FROM listings l
       WHERE l.status = 'pending_review'
     ),
     measurement_aggregates AS (
       SELECT measurement.listing_id,
              jsonb_agg(jsonb_build_object(
                'fieldName', definition.field_name,
                'label', definition.field_name,
                'unit', definition.unit,
                'value', measurement.value
              ) ORDER BY definition.display_order, definition.id) AS measurements
       FROM listing_measurements measurement
       JOIN measurement_field_defs definition ON definition.id = measurement.field_def_id
       JOIN pending_listings pending ON pending.id = measurement.listing_id
       GROUP BY measurement.listing_id
     )
     SELECT pending.*,
            jsonb_build_object(
              'id', seller.id,
              'name', seller.full_name,
              'cityName', city.name,
              'role', seller.role,
              'memberSince', seller.created_at
            ) AS seller,
            jsonb_build_object('id', main_category.id, 'name', main_category.name) AS "mainCategory",
            jsonb_build_object(
              'id', sub_category.id,
              'name', sub_category.name,
              'sizeSystem', sub_category.size_system
            ) AS "subCategory",
            CASE WHEN size_option.id IS NULL THEN NULL
              ELSE jsonb_build_object('id', size_option.id, 'label', size_option.label)
            END AS size,
            coalesce(measurement_aggregates.measurements, '[]'::jsonb) AS measurements,
            coalesce((SELECT jsonb_agg(jsonb_build_object('id', i.id, 'slot', i.slot,
              'imageUrl', CASE WHEN i.processing_state = 'ready' AND i.medium_key IS NOT NULL
                THEN '/api/media/moderation-images/' || i.id || '/medium/' || split_part(i.medium_key, '/', 2) || '.webp'
                ELSE NULL END,
              'processingState', i.processing_state, 'labelConfirmedAt', i.label_confirmed_at,
              'labelRejectedBy', i.label_rejected_by, 'labelRejectedAt', i.label_rejected_at,
              'labelRejectedReason', i.label_rejected_reason) ORDER BY i.display_order)
              FROM listing_images i WHERE i.listing_id = pending.id), '[]'::jsonb) AS photos
     FROM pending_listings pending
     JOIN users seller ON seller.id = pending.seller_id
     LEFT JOIN cities city ON city.id = seller.city_id
     JOIN main_categories main_category ON main_category.id = pending.main_category_id
     JOIN sub_categories sub_category ON sub_category.id = pending.sub_category_id
     LEFT JOIN size_options size_option ON size_option.id = pending.size_option_id
     LEFT JOIN measurement_aggregates ON measurement_aggregates.listing_id = pending.id
     ORDER BY pending.created_at ASC`
  );
  return rows;
}

/** FR-74a: moderator confirms that a processed photo matches its assigned label. */
async function confirmListingPhoto(imageId, reviewerId) {
  const { rows } = await db.query(
    `UPDATE listing_images i SET label_confirmed_by = $2, label_confirmed_at = now(),
       label_rejected_by = NULL, label_rejected_at = NULL, label_rejected_reason = NULL
     FROM listings l WHERE i.id = $1 AND l.id = i.listing_id AND l.status = 'pending_review'
       AND i.processing_state = 'ready' AND i.slot IS NOT NULL
     RETURNING i.id, i.slot, i.label_confirmed_by, i.label_confirmed_at`, [imageId, reviewerId]
  );
  if (!rows[0]) throw new ValidationError('Only processed photos on a listing pending review can be confirmed');
  return rows[0];
}

/** FR-74a: moderator rejects a photo label with an auditable reason. */
async function rejectListingPhoto(imageId, reviewerId, reason) {
  if (typeof reason !== 'string' || !reason.trim() || reason.trim().length > 500) {
    throw new ValidationError('A photo rejection reason of at most 500 characters is required');
  }
  const { rows } = await db.query(
    `UPDATE listing_images i SET label_confirmed_by = NULL, label_confirmed_at = NULL,
       label_rejected_by = $2, label_rejected_at = now(), label_rejected_reason = $3
     FROM listings l WHERE i.id = $1 AND l.id = i.listing_id AND l.status = 'pending_review' AND i.slot IS NOT NULL
     RETURNING i.id, i.slot, i.label_rejected_by, i.label_rejected_at, i.label_rejected_reason`, [imageId, reviewerId, reason.trim()]
  );
  if (!rows[0]) throw new ValidationError('Only photos on a listing pending review can be rejected');
  return rows[0];
}

/**
 * FR-19a/FR-19b: approval is separate from the Verified badge. High-value
 * listings remain pending until the required email-verification flow exists.
 */
async function approveListing(listingId, reviewerId) {
  const updated = await db.withTransaction(async (client) => {
    const { rows } = await client.query('SELECT * FROM listings WHERE id = $1 FOR UPDATE', [listingId]);
    const listing = rows[0];
    if (!listing) throw new NotFoundError('listing', listingId);
    if (listing.status !== 'pending_review') {
      throw new ValidationError('Only listings pending review can be published');
    }

    const { rows: imageRows } = await client.query(
      `SELECT count(*)::int AS count,
              count(*) FILTER (WHERE processing_state <> 'ready')::int AS unprocessed,
              count(*) FILTER (WHERE slot IN ('front', 'back', 'other'))::int AS required_slots,
              count(*) FILTER (WHERE slot IN ('front', 'back', 'other') AND label_confirmed_at IS NULL)::int AS unconfirmed
       FROM listing_images WHERE listing_id = $1`, [listingId]
    );
    assertValidListingImageCount(imageRows[0].count);
    if (imageRows[0].unprocessed > 0 || imageRows[0].required_slots !== 3 || imageRows[0].unconfirmed > 0) {
      throw new ValidationError('All required photos must be processed and confirmed before publication');
    }

    const requiresEmailVerification = await users.isIdVerificationRequired(listing.asking_price); // FR-08a
    if (requiresEmailVerification && !(await users.isEmailVerified(listing.seller_id))) {
      throw new ForbiddenError(
        'Listing crosses the high-value threshold and cannot be published until the seller email is verified (FR-08a)', 'email_not_verified'
      );
    }

    const { rows: published } = await client.query(
      `UPDATE listings SET status = 'published', reviewed_by = $1, published_at = now(),
       search_version = search_version + 1, updated_at = now()
       WHERE id = $2 AND status = 'pending_review' RETURNING *`,
      [reviewerId, listingId]
    );
    await listingSearch.enqueueListingSearchSync(client, listingId, published[0].search_version);
    await pageSnapshots.enqueueListingSnapshotSync(client, listingId, published[0].search_version);
    await eventBus.emitAsync(events.LISTING_STATUS_CHANGED, { listingId, status: 'published' }, { transaction: client });
    return published[0];
  });
  return updated;
}

// ---- FR-20, FR-21, FR-21a: seller/admin edits ----

/** FR-20: sellers may edit supported content fields on drafts and rejected listings they own. */
async function updateOwnListing(listingId, sellerId, patch) {
  await assertApprovedSeller(sellerId);
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw new ValidationError('Listing patch must be an object');
  }
  const keys = Object.keys(patch);
  if (keys.length === 0) throw new ValidationError('Listing patch must include at least one supported field');
  const managedInputKeys = new Set(Object.values(MANAGED_ATTRIBUTE_INPUTS)
    .flatMap((attribute) => [attribute.id, attribute.value]));
  const unsupported = keys.filter((key) => !EDITABLE_LISTING_FIELDS.has(key) && !managedInputKeys.has(key));
  if (unsupported.length) throw new ValidationError(`Unsupported listing field: ${unsupported[0]}`);
  const requiredFields = ['title', 'mainCategoryId', 'subCategoryId', 'condition', 'askingPrice'];
  const missingRequired = keys.find((key) => requiredFields.includes(key) && patch[key] == null);
  if (missingRequired) throw new ValidationError(`${missingRequired} cannot be null`);

  return db.withTransaction(async (client) => {
    const { rows } = await client.query('SELECT * FROM listings WHERE id = $1 FOR UPDATE', [listingId]);
    const listing = rows[0];
    if (!listing) throw new NotFoundError('listing', listingId);
    if (listing.seller_id !== sellerId) throw new ForbiddenError('Not your listing');
    if (listing.published_at) {
      throw new ValidationError('Previously published listing edits require a moderated revision (FR-73)');
    }
    if (listing.status === 'published') {
      throw new ValidationError(
        'Published listing edits require pending-version storage (FR-73); this schema has no safe place to keep them'
      );
    }
    if (!['draft', 'rejected'].includes(listing.status)) {
      throw new ValidationError('Only draft or rejected listings can be edited');
    }

    const merged = {
      condition: patch.condition ?? listing.condition,
      replicaDisclosure: Object.prototype.hasOwnProperty.call(patch, 'replicaDisclosure')
        ? patch.replicaDisclosure
        : listing.replica_disclosure,
    };
    if (!catalog.listConditionTypes().includes(merged.condition)) {
      throw new ValidationError('Unsupported listing condition');
    }
    catalog.assertReplicaDisclosureIfNeeded(merged);
    const seo = validateSeoChoice({
      seoChoice: patch.seoChoice ?? (
        Object.hasOwn(patch, 'seoTitle') || Object.hasOwn(patch, 'seoDescription')
          ? 'custom'
          : listing.seo_choice ?? 'recommended'
      ),
      seoTitle: Object.hasOwn(patch, 'seoTitle') ? patch.seoTitle : listing.seo_title,
      seoDescription: Object.hasOwn(patch, 'seoDescription') ? patch.seoDescription : listing.seo_description,
    }, merged.condition);

    const nextMainCategoryId = patch.mainCategoryId ?? listing.main_category_id;
    const nextSubCategoryId = patch.subCategoryId ?? listing.sub_category_id;
    if (keys.includes('mainCategoryId') || keys.includes('subCategoryId')) {
      const subCategories = await catalog.listSubCategories(nextMainCategoryId);
      if (!subCategories.some((subCategory) => subCategory.id === nextSubCategoryId)) {
        throw new ValidationError('Sub-category must belong to the selected main category');
      }
      if (nextSubCategoryId !== listing.sub_category_id) {
        const { rows: measurements } = await client.query(
          'SELECT 1 FROM listing_measurements WHERE listing_id = $1 LIMIT 1', [listingId]
        );
        if (measurements.length) {
          throw new ValidationError('Cannot change sub-category while listing measurements use its field definitions');
        }
      }
    }
    const sizeOption = await catalog.validateSizeOption(
      client,
      nextSubCategoryId,
      merged.condition,
      Object.hasOwn(patch, 'sizeOptionId') ? patch.sizeOptionId : listing.size_option_id
    );

    const assignments = [];
    const values = [];
    for (const key of keys) {
      if (Object.values(MANAGED_ATTRIBUTE_INPUTS).some((attribute) =>
        key === attribute.id || key === attribute.value
      )) continue;
      if (key === 'seoChoice' || key === 'seoTitle' || key === 'seoDescription') continue;
      const column = EDITABLE_LISTING_FIELDS.get(key);
      values.push(key === 'sizeOptionId' ? sizeOption?.id ?? null : patch[key]);
      assignments.push(`${column} = $${values.length}`);
    }
    if (keys.some((key) => ['seoChoice', 'seoTitle', 'seoDescription'].includes(key))) {
      for (const key of ['seoChoice', 'seoTitle', 'seoDescription']) {
        values.push(seo[key]);
        assignments.push(`${EDITABLE_LISTING_FIELDS.get(key)} = $${values.length}`);
      }
    }
    for (const attribute of Object.values(MANAGED_ATTRIBUTE_INPUTS)) {
      if (!keys.includes(attribute.id) && !keys.includes(attribute.value)) continue;
      const resolved = await catalog.resolveListingAttribute(
        client, attribute.type,
        Object.hasOwn(patch, attribute.id) ? patch[attribute.id] : undefined,
        Object.hasOwn(patch, attribute.value) ? patch[attribute.value] : undefined,
        sellerId
      );
      values.push(resolved?.value ?? null);
      assignments.push(`${attribute.type === 'fabric' ? 'fabric_material' : attribute.type} = $${values.length}`);
      values.push(resolved?.id ?? null);
      assignments.push(`${attribute.type}_id = $${values.length}`);
    }
    assignments.push('updated_at = now()');
    values.push(listingId);
    const { rows: updated } = await client.query(
      `UPDATE listings SET ${assignments.join(', ')} WHERE id = $${values.length} RETURNING *`, values
    );
    return updated[0];
  });
}

/** FR-21: admin can unpublish/reject a live listing post-publication, with a reason. */
async function rejectOrUnpublishListing(listingId, { reviewerId, reason }) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const result = await db.withTransactionRetry(async (client) => {
      const { rows: listingRows } = await client.query(
        'SELECT id, status FROM listings WHERE id = $1 FOR UPDATE',
        [listingId]
      );
      if (!listingRows[0]) throw new NotFoundError('listing', listingId);

      const liveReservation = await reservations.getLiveReservationForListing(client, listingId);
      let handledReservation = false;
      if (liveReservation) {
        if (!systemTakedownHandler) {
          throw new ConfigurationError('The escrow take-down handler is not configured.');
        }
        handledReservation = await systemTakedownHandler(client, listingId);
      }

      if (!handledReservation &&
          await reservations.getLiveReservationForListing(client, listingId)) {
        return { retry: true };
      }
      if (!['pending_review', 'published'].includes(listingRows[0].status)) {
        throw new ValidationError('Only listings pending review or published can be rejected or unpublished');
      }

      const { rows: updated } = await client.query(
        `UPDATE listings
         SET status = CASE WHEN status = 'published' THEN 'unpublished'::listing_status ELSE 'rejected'::listing_status END,
             reviewed_by = $1, rejection_reason = $2, search_version = search_version + 1, updated_at = now()
         WHERE id = $3
         RETURNING *`,
        [reviewerId, reason, listingId]
      );
      await listingSearch.enqueueListingSearchSync(client, listingId, updated[0].search_version);
      await pageSnapshots.enqueueListingSnapshotSync(client, listingId, updated[0].search_version);
      await eventBus.emitAsync(
        events.LISTING_STATUS_CHANGED,
        { listingId, status: updated[0].status, reason },
        { transaction: client }
      );
      return {
        retry: false,
        listing: updated[0],
        cancelledOrderId: typeof handledReservation === 'string' ? handledReservation : null,
      };
    });
    if (!result.retry) {
      if (result.cancelledOrderId) {
        eventBus.emit(events.ORDER_CANCELLED, { orderId: result.cancelledOrderId });
      }
      return result.listing;
    }
  }
  throw new ConflictError('The listing reservation changed during take-down. Please retry.');
}

/** FR-20: sellers may immediately pause or resume a published listing they own. */
async function assertNoReservationForSellerAction(client, listingId) {
  const { rows } = await client.query(
    `SELECT ${availability.reservationBlocksSellerActionSql('l')} AS blocked
     FROM listings l WHERE l.id = $1`,
    [listingId]
  );
  if (rows[0].blocked) {
    const error = new ConflictError('This listing cannot be changed while it has a reservation.');
    error.code = 'reservation_active';
    throw error;
  }
}

/** FR-20: sellers may immediately pause or resume a published listing they own. */
async function setOwnListingPaused(listingId, sellerId, paused) {
  if (typeof paused !== 'boolean') throw new ValidationError('paused must be a boolean');
  return db.withTransaction(async (client) => {
    const { rows } = await client.query('SELECT seller_id, status FROM listings WHERE id = $1 FOR UPDATE', [listingId]);
    if (!rows[0]) throw new NotFoundError('listing', listingId);
    if (rows[0].seller_id !== sellerId) throw new ForbiddenError('Not your listing');
    if (!['published', 'paused'].includes(rows[0].status)) {
      throw new ValidationError('Only a published or paused listing can be paused or resumed');
    }
    if (paused) await assertNoReservationForSellerAction(client, listingId);
    const status = paused ? 'paused' : 'published';
    const { rows: updated } = await client.query(
      'UPDATE listings SET status = $1, search_version = search_version + 1, updated_at = now() WHERE id = $2 RETURNING *',
      [status, listingId]
    );
    await listingSearch.enqueueListingSearchSync(client, listingId, updated[0].search_version);
    await pageSnapshots.enqueueListingSnapshotSync(client, listingId, updated[0].search_version);
    await eventBus.emitAsync(events.LISTING_STATUS_CHANGED, { listingId, status }, { transaction: client });
    return updated[0];
  });
}

/** FR-20: sellers may immediately remove their own listings from the marketplace. */
async function removeOwnListing(listingId, sellerId) {
  return db.withTransaction(async (client) => {
    const { rows } = await client.query('SELECT seller_id, status FROM listings WHERE id = $1 FOR UPDATE', [listingId]);
    if (!rows[0]) throw new NotFoundError('listing', listingId);
    if (rows[0].seller_id !== sellerId) throw new ForbiddenError('Not your listing');
    if (['removed', 'unpublished'].includes(rows[0].status)) {
      throw new ValidationError('This listing is already unavailable');
    }
    await assertNoReservationForSellerAction(client, listingId);
    const { rows: updated } = await client.query(
      "UPDATE listings SET status = 'removed', search_version = search_version + 1, updated_at = now() WHERE id = $1 RETURNING *",
      [listingId]
    );
    await listingSearch.enqueueListingSearchSync(client, listingId, updated[0].search_version);
    await pageSnapshots.enqueueListingSnapshotSync(client, listingId, updated[0].search_version);
    await eventBus.emitAsync(events.LISTING_STATUS_CHANGED, { listingId, status: 'removed' }, { transaction: client });
    return updated[0];
  });
}

/** FR-90: permanently discard only an owned draft and enqueue retryable object cleanup. */
async function deleteOwnDraftListing(listingId, sellerId) {
  if (typeof listingId !== 'string' || !UUID.test(listingId)) {
    throw new ValidationError('listingId must be a UUID.');
  }
  const media = require('./media.service');
  return db.withTransaction(async (client) => {
    const { rows } = await client.query(
      'SELECT seller_id, status FROM listings WHERE id = $1::uuid FOR UPDATE',
      [listingId]
    );
    if (!rows[0]) throw new NotFoundError('listing', listingId);
    if (rows[0].seller_id !== sellerId) throw new NotFoundError('listing', listingId);
    if (rows[0].status !== 'draft') {
      throw new ConflictError('Only draft listings can be deleted.');
    }

    const { rows: images } = await client.query(
      `SELECT original_key, thumbnail_key, medium_key, large_key, social_key
       FROM listing_images WHERE listing_id = $1::uuid`,
      [listingId]
    );
    const cleanupKeys = [...new Set(images.flatMap((image) =>
      [image.original_key, image.thumbnail_key, image.medium_key, image.large_key, image.social_key]
        .filter((key) => typeof key === 'string' && key)
    ))];

    await client.query('DELETE FROM listing_measurements WHERE listing_id = $1::uuid', [listingId]);
    await client.query('DELETE FROM listing_evidence WHERE listing_id = $1::uuid', [listingId]);
    await client.query('DELETE FROM listing_images WHERE listing_id = $1::uuid', [listingId]);
    await client.query('DELETE FROM listings WHERE id = $1::uuid', [listingId]);

    if (cleanupKeys.length) {
      const queue = require('../lib/queue');
      await queue.enqueue(queue.QUEUES.MEDIA, { cleanupKeys }, {
        idempotencyKey: `listing-draft-cleanup:${listingId}`,
        orderingKey: `listing-draft:${listingId}`,
        transaction: client,
      });
    }

    return { deleted: true, id: listingId };
  });
}

/** FR-88: archive all non-sold listings and enqueue their public projections atomically. */
async function archiveAccountSellerListings(client, sellerId) {
  const { rows } = await client.query(
    `UPDATE listings
     SET status = 'removed'::listing_status,
         search_version = search_version + 1,
         updated_at = now()
     WHERE seller_id = $1::uuid
       AND status NOT IN ('sold'::listing_status, 'removed'::listing_status)
     RETURNING id, search_version`,
    [sellerId]
  );
  for (const listing of rows) {
    await listingSearch.enqueueListingSearchSync(client, listing.id, listing.search_version);
    await pageSnapshots.enqueueListingSnapshotSync(client, listing.id, listing.search_version);
  }
}

/** FR-21a: rejected listings can be resubmitted after edits, reviewed case-by-case, no cooldown. */
async function resubmitListing(listingId, sellerId) {
  return transitionListingToReview(listingId, sellerId, 'rejected');
}

module.exports = {
  syncAvailabilityProjection,
  lockListingForMoneyAction,
  expireDueReservations,
  setSystemTakedownHandler,
  createListing,
  getSeoRecommendation,
  getReferencedMeasurementDefinitionIds,
  addListingImages,
  getListingImages,
  getBuyerOrderListingSummary,
  getSellerOrderListingSummaries,
  getAdminOrderSummary,
  getOwnListings,
  getListingUrlData,
  submitListingForReview,
  submitAuthenticityEvidence,
  setVerifiedBadge,
  getModerationQueue,
  confirmListingPhoto,
  rejectListingPhoto,
  approveListing,
  updateOwnListing,
  setOwnListingPaused,
  removeOwnListing,
  deleteOwnDraftListing,
  archiveAccountSellerListings,
  rejectOrUnpublishListing,
  resubmitListing,
};
