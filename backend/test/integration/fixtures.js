const db = require('../../src/db.service');
const queue = require('../../src/lib/queue');
const nextTestPhone = require('../helpers/testPhone');
require('../../src/modules/notifications.service');

async function cleanupListingProjections(listingId) {
  const projectionQueues = [queue.QUEUES.LISTING_SEARCH, queue.QUEUES.PAGE_SNAPSHOTS];
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline) {
    await db.query(
      `DELETE FROM pgboss.job
       WHERE name = ANY($1::text[]) AND data->>'listingId' = $2 AND state <> 'active'`,
      [projectionQueues, listingId]
    );
    const { rows } = await db.query(
      `SELECT count(*)::int AS active
       FROM pgboss.job
       WHERE name = ANY($1::text[]) AND data->>'listingId' = $2 AND state = 'active'`,
      [projectionQueues, listingId]
    );
    if (rows[0].active === 0) break;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const { rows: activeRows } = await db.query(
    `SELECT count(*)::int AS active
     FROM pgboss.job
     WHERE name = ANY($1::text[]) AND data->>'listingId' = $2 AND state = 'active'`,
    [projectionQueues, listingId]
  );
  if (activeRows[0].active) {
    throw new Error(`Timed out waiting for projection jobs for listing ${listingId}.`);
  }

  const { rows: listingRows } = await db.query(
    'SELECT slug, short_id FROM listings WHERE id = $1',
    [listingId]
  );
  if (listingRows[0]) {
    await db.query(
      'DELETE FROM page_snapshots WHERE path = $1',
      [`/listing/${listingRows[0].slug}-${listingRows[0].short_id}`]
    );
  }
  await db.query('DELETE FROM listing_search WHERE listing_id = $1', [listingId]);
  await db.query(
    `DELETE FROM pgboss.job
     WHERE name = ANY($1::text[]) AND data->>'listingId' = $2`,
    [projectionQueues, listingId]
  );
}

async function createFixture({ askingPrice = 10, listingStatus = 'draft' } = {}) {
  const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const { rows: cityRows } = await db.query('INSERT INTO cities (name) VALUES ($1) RETURNING id', [`Probe city ${suffix}`]);
  const { rows: userRows } = await db.query(
    `INSERT INTO users (full_name, phone, password_hash, city_id, role)
     VALUES ($1, $2, 'fixture-hash', $3, 'seller') RETURNING id`,
    [`Fixture seller ${suffix}`, nextTestPhone(), cityRows[0].id]
  );
  const userId = userRows[0].id;
  await db.query(
    `INSERT INTO seller_profiles (user_id, display_alias, is_approved, approved_at)
     VALUES ($1, $2, true, now())`,
    [userId, `Fixture alias ${suffix}`]
  );
  const { rows: otherUserRows } = await db.query(
    `INSERT INTO users (full_name, phone, password_hash, city_id, role)
     VALUES ($1, $2, 'fixture-hash', $3, 'seller') RETURNING id`,
    [`Other fixture seller ${suffix}`, nextTestPhone(), cityRows[0].id]
  );
  const otherUserId = otherUserRows[0].id;
  await db.query(
    `INSERT INTO seller_profiles (user_id, display_alias, is_approved, approved_at)
     VALUES ($1, $2, true, now())`,
    [otherUserId, `Other fixture alias ${suffix}`]
  );
  const { rows: categoryRows } = await db.query(
    'INSERT INTO main_categories (name) VALUES ($1) RETURNING id', [`Fixture main ${suffix}`]
  );
  const { rows: subCategoryRows } = await db.query(
    `INSERT INTO sub_categories (main_category_id, name, size_system)
     VALUES ($1, $2, 'none') RETURNING id`,
    [categoryRows[0].id, `Fixture sub ${suffix}`]
  );
  const { rows: listingRows } = await db.query(
    `INSERT INTO listings (seller_id, main_category_id, sub_category_id, condition, title, asking_price, status)
     VALUES ($1, $2, $3, 'brand_new', $4, $5, $6) RETURNING id`,
    [userId, categoryRows[0].id, subCategoryRows[0].id, `Fixture listing ${suffix}`, askingPrice, listingStatus]
  );
  const { rows: applicationRows } = await db.query(
    'INSERT INTO seller_applications (user_id) VALUES ($1) RETURNING id', [userId]
  );
  const { rows: fieldRows } = await db.query(
    `INSERT INTO measurement_field_defs (sub_category_id, field_name, display_order)
     VALUES ($1, 'chest', 1) RETURNING id`,
    [subCategoryRows[0].id]
  );

  return {
    userId,
    otherUserId,
    suffix,
    cityId: cityRows[0].id,
    categoryId: categoryRows[0].id,
    subCategoryId: subCategoryRows[0].id,
    listingId: listingRows[0].id,
    applicationId: applicationRows[0].id,
    fieldDefId: fieldRows[0].id,
    async cleanup() {
      await global.drainIntegrationListeners(5000);
      await db.query('DELETE FROM notifications WHERE user_id = $1', [userId]);
      await db.query('DELETE FROM notifications WHERE user_id = $1', [otherUserId]);
      await db.query('DELETE FROM listing_images WHERE listing_id IN (SELECT id FROM listings WHERE seller_id = $1)', [userId]);
      await db.query('DELETE FROM listing_revisions WHERE listing_id IN (SELECT id FROM listings WHERE seller_id = $1)', [userId]);
      await db.query('DELETE FROM listing_evidence WHERE listing_id IN (SELECT id FROM listings WHERE seller_id = $1)', [userId]);
      await db.query('DELETE FROM listing_measurements WHERE listing_id IN (SELECT id FROM listings WHERE seller_id = $1)', [userId]);
      await db.query('DELETE FROM favorites WHERE user_id = $1 OR listing_id IN (SELECT id FROM listings WHERE seller_id = $1)', [userId]);
      await cleanupListingProjections(listingRows[0].id);
      await db.query('DELETE FROM listings WHERE seller_id = $1', [userId]);
      await db.query('DELETE FROM managed_catalog_values WHERE created_by IN ($1, $2) OR reviewed_by IN ($1, $2)', [userId, otherUserId]);
      await db.query('DELETE FROM measurement_field_defs WHERE sub_category_id = $1', [subCategoryRows[0].id]);
      await db.query('DELETE FROM seller_applications WHERE user_id = $1', [userId]);
      await db.query('DELETE FROM seller_profiles WHERE user_id = $1', [userId]);
      await db.query('DELETE FROM seller_profiles WHERE user_id = $1', [otherUserId]);
      await db.query(
        `UPDATE users SET city_id = NULL
         WHERE id = $1 AND EXISTS (
           SELECT 1 FROM money_audit_events
           WHERE actor_id = $1 OR requested_by = $1 OR approved_by = $1
         )`,
        [otherUserId]
      );
      await db.query(
        `UPDATE users SET city_id = NULL
         WHERE id = $1 AND EXISTS (
           SELECT 1 FROM money_audit_events
           WHERE actor_id = $1 OR requested_by = $1 OR approved_by = $1
         )`,
        [userId]
      );
      await db.query(
        `DELETE FROM users
         WHERE id = $1 AND NOT EXISTS (
           SELECT 1 FROM money_audit_events
           WHERE actor_id = $1 OR requested_by = $1 OR approved_by = $1
         )`,
        [userId]
      );
      await db.query(
        `DELETE FROM users
         WHERE id = $1 AND NOT EXISTS (
           SELECT 1 FROM money_audit_events
           WHERE actor_id = $1 OR requested_by = $1 OR approved_by = $1
         )`,
        [otherUserId]
      );
      await db.query('DELETE FROM sub_categories WHERE id = $1', [subCategoryRows[0].id]);
      await db.query('DELETE FROM main_categories WHERE id = $1', [categoryRows[0].id]);
      await db.query('DELETE FROM cities WHERE id = $1', [cityRows[0].id]);
    },
  };
}

module.exports = { createFixture, cleanupListingProjections };
