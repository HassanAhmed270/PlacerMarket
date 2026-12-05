const db = require('../../src/db.service');
const request = require('supertest');
const app = require('../../src/app');
const catalog = require('../../src/modules/catalog.service');
const discovery = require('../../src/modules/discovery.service');
const listingSearch = require('../../src/modules/listingSearch.service');
const listingRevisions = require('../../src/modules/listingRevisions.service');
const listings = require('../../src/modules/listings.service');
const { createFixture } = require('./fixtures');

describe('catalog sizes on PostgreSQL', () => {
  let fixture;
  let alphaOption;
  let otherAlphaOption;
  let kidsOption;

  beforeEach(async () => {
    fixture = await createFixture();
    const { rows } = await db.query(
      `SELECT id, size_system, label FROM size_options
       WHERE (size_system = 'alpha' AND label IN ('M', 'L'))
          OR (size_system = 'kids' AND label = '3-4 years')
       ORDER BY size_system, label`
    );
    alphaOption = rows.find((option) => option.size_system === 'alpha' && option.label === 'M');
    otherAlphaOption = rows.find((option) => option.size_system === 'alpha' && option.label === 'L');
    kidsOption = rows.find((option) => option.size_system === 'kids');
  });

  afterEach(async () => {
    if (fixture) await fixture.cleanup();
  });

  function listingInput(condition = 'brand_new', sizeOptionId) {
    return {
      title: `Size listing ${fixture.suffix}`,
      mainCategoryId: fixture.categoryId,
      subCategoryId: fixture.subCategoryId,
      condition,
      askingPrice: 75,
      ...(sizeOptionId === undefined ? {} : { sizeOptionId }),
    };
  }

  test('FR-11: size options endpoint and sub-category rows expose the active size system', async () => {
    await db.query("UPDATE sub_categories SET size_system = 'alpha' WHERE id = $1", [fixture.subCategoryId]);
    const response = await request(app)
      .get(`/api/catalog/size-options?subCategoryId=${fixture.subCategoryId}`)
      .expect(200);
    expect(response.body.sizeSystem).toBe('alpha');
    expect(response.body.options).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: alphaOption.id, sizeSystem: 'alpha', label: 'M' }),
    ]));
    const categories = await catalog.listSubCategories(fixture.categoryId);
    expect(categories).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: fixture.subCategoryId, sizeSystem: 'alpha' }),
    ]));

    await db.query("UPDATE sub_categories SET size_system = 'none' WHERE id = $1", [fixture.subCategoryId]);
    await expect(catalog.getSizeOptions(fixture.subCategoryId))
      .resolves.toEqual({ sizeSystem: 'none', options: [] });
  });

  test('FR-15: alpha and kids sizes are required and options must be active in the matching system', async () => {
    await db.query("UPDATE sub_categories SET size_system = 'alpha' WHERE id = $1", [fixture.subCategoryId]);
    await expect(listings.createListing(fixture.userId, listingInput()))
      .rejects.toThrow('sizeOptionId is required');

    const created = await listings.createListing(
      fixture.userId, listingInput('brand_new', alphaOption.id)
    );
    expect(created.size_option_id).toBe(alphaOption.id);

    await expect(listings.createListing(fixture.userId, listingInput('brand_new', kidsOption.id)))
      .rejects.toThrow('active size option');
    await db.query('UPDATE size_options SET is_active = FALSE WHERE id = $1', [alphaOption.id]);
    try {
      await expect(listings.createListing(fixture.userId, listingInput('brand_new', alphaOption.id)))
        .rejects.toThrow('active size option');
    } finally {
      await db.query('UPDATE size_options SET is_active = TRUE WHERE id = $1', [alphaOption.id]);
    }

    await db.query("UPDATE sub_categories SET size_system = 'kids' WHERE id = $1", [fixture.subCategoryId]);
    await expect(listings.createListing(fixture.userId, listingInput()))
      .rejects.toThrow('sizeOptionId is required');
  });

  test('FR-15: custom-made listings may omit sizes; none-system listings forbid size options', async () => {
    await db.query("UPDATE sub_categories SET size_system = 'alpha' WHERE id = $1", [fixture.subCategoryId]);
    const customMade = await listings.createListing(fixture.userId, listingInput('custom_made'));
    expect(customMade.size_option_id).toBeNull();

    await db.query("UPDATE sub_categories SET size_system = 'none' WHERE id = $1", [fixture.subCategoryId]);
    await expect(listings.createListing(fixture.userId, listingInput('brand_new', alphaOption.id)))
      .rejects.toThrow('custom measurements only');
  });

  test('FR-15, FR-73: submission and revision paths enforce and persist size selections', async () => {
    await db.query("UPDATE sub_categories SET size_system = 'alpha' WHERE id = $1", [fixture.subCategoryId]);
    await expect(listings.submitListingForReview(fixture.listingId, fixture.userId))
      .rejects.toThrow('sizeOptionId is required');

    await db.query(
      `UPDATE listings SET status = 'published', published_at = now(), size_option_id = $1
       WHERE id = $2`,
      [alphaOption.id, fixture.listingId]
    );
    const revision = await listingRevisions.submitListingRevision(
      fixture.listingId, fixture.userId, { sizeOptionId: otherAlphaOption.id }
    );
    expect(revision.proposed_size_option_id).toBe(otherAlphaOption.id);
    await listingRevisions.approveListingRevision(revision.id, fixture.otherUserId);
    const { rows } = await db.query(
      'SELECT size_option_id FROM listings WHERE id = $1',
      [fixture.listingId]
    );
    expect(rows[0].size_option_id).toBe(otherAlphaOption.id);

    await db.query('UPDATE listings SET size_option_id = NULL WHERE id = $1', [fixture.listingId]);
    await expect(listingRevisions.submitListingRevision(
      fixture.listingId, fixture.userId, { title: `Revised ${fixture.suffix}` }
    )).rejects.toThrow('sizeOptionId is required');
  });

  test('FR-23, FR-25: published detail and size-filtered search results include size and sizeOptionId', async () => {
    await db.query("UPDATE sub_categories SET size_system = 'alpha' WHERE id = $1", [fixture.subCategoryId]);
    const listing = await listings.createListing(
      fixture.userId, listingInput('brand_new', alphaOption.id)
    );
    const { rows: updated } = await db.query(
      `UPDATE listings SET status = 'published', published_at = now()
       WHERE id = $1 RETURNING search_version`,
      [listing.id]
    );
    await listingSearch.processListingSearchJob({
      listingId: listing.id,
      searchVersion: String(updated[0].search_version),
    });

    await expect(discovery.getListingDetail(listing.id)).resolves.toMatchObject({
      size: 'M',
      sizeOptionId: alphaOption.id,
    });
    for (const size of [alphaOption.id, 'm']) {
      const results = await discovery.searchListings({ size });
      expect(results.items).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: listing.id, size: 'M', sizeOptionId: alphaOption.id }),
      ]));
    }
    const filtered = await discovery.filterListings({ size: ['L', alphaOption.id] });
    expect(filtered).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: listing.id, size: 'M', sizeOptionId: alphaOption.id }),
    ]));
    await expect(discovery.searchListings({ size: Array(11).fill('M') }))
      .rejects.toThrow('between 1 and 10');
  });
});
