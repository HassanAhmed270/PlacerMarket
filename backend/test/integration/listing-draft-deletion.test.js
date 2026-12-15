const db = require('../../src/db.service');
const listings = require('../../src/modules/listings.service');
const queue = require('../../src/lib/queue');
const { createFixture } = require('./fixtures');

jest.setTimeout(30000);

let fixture;
let cleanupKey;

beforeEach(async () => {
  fixture = await createFixture({ listingStatus: 'draft' });
  cleanupKey = `private-media/draft-delete-${fixture.suffix}.webp`;
});

afterEach(async () => {
  await db.query(
    `DELETE FROM pgboss.job
     WHERE name = $1::text AND data @> $2::jsonb`,
    [queue.QUEUES.MEDIA, JSON.stringify({ cleanupKeys: [cleanupKey] })]
  );
  await fixture.cleanup();
});

describe('FR-90 draft listing deletion on PostgreSQL', () => {
  test('FR-90: owner deletion removes the draft and queues its image object for cleanup', async () => {
    await db.query(
      `INSERT INTO listing_images
         (listing_id, image_url, display_order, original_key, thumbnail_key)
       VALUES ($1::uuid, $2::text, 0, $3::text, $4::text)`,
      [
        fixture.listingId,
        'https://storage.example.test/draft.webp',
        cleanupKey,
        cleanupKey,
      ]
    );

    await expect(listings.deleteOwnDraftListing(fixture.listingId, fixture.userId))
      .resolves.toEqual({ deleted: true, id: fixture.listingId });

    const { rows: listingRows } = await db.query(
      'SELECT id FROM listings WHERE id = $1::uuid',
      [fixture.listingId]
    );
    const { rows: imageRows } = await db.query(
      'SELECT id FROM listing_images WHERE listing_id = $1::uuid',
      [fixture.listingId]
    );
    const { rows: jobs } = await db.query(
      `SELECT data->'cleanupKeys' AS cleanup_keys
       FROM pgboss.job
       WHERE name = $1::text AND data @> $2::jsonb`,
      [queue.QUEUES.MEDIA, JSON.stringify({ cleanupKeys: [cleanupKey] })]
    );
    expect(listingRows).toEqual([]);
    expect(imageRows).toEqual([]);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].cleanup_keys).toContain(cleanupKey);
  });

  test('FR-90: deletion is unavailable for another seller and conflicts for non-draft status', async () => {
    await expect(listings.deleteOwnDraftListing(fixture.listingId, fixture.otherUserId))
      .rejects.toMatchObject({ statusCode: 404 });

    for (const status of ['pending_review', 'published']) {
      await db.query(
        'UPDATE listings SET status = $1::listing_status WHERE id = $2::uuid',
        [status, fixture.listingId]
      );
      await expect(listings.deleteOwnDraftListing(fixture.listingId, fixture.userId))
        .rejects.toMatchObject({ statusCode: 409 });
    }

    const { rows } = await db.query(
      'SELECT status FROM listings WHERE id = $1::uuid',
      [fixture.listingId]
    );
    expect(rows[0].status).toBe('published');
  });
});
