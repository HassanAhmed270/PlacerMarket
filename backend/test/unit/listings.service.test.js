jest.mock('../../src/db.service', () => ({
  withTransaction: jest.fn(),
  read: jest.fn(),
  query: jest.fn(),
}));
jest.mock('../../src/modules/catalog.service', () => ({
  assertNotRentalListing: jest.fn(),
  assertReplicaDisclosureIfNeeded: jest.fn(),
  getMeasurementFieldDefs: jest.fn(),
  lockSubCategoryForListing: jest.fn(),
  validateSizeOption: jest.fn(async (_client, _subCategoryId, _condition, sizeOptionId) =>
    sizeOptionId ? { id: sizeOptionId } : null),
  getSubCategoryName: jest.fn(async () => 'Sub-category'),
  resolveListingAttribute: jest.fn(async (_client, _type, id, value) => {
    if (!id && !value) return null;
    return { id: id || 'attribute-id', value: value || 'Approved value' };
  }),
  listConditionTypes: jest.fn(() => ['brand_new', 'pre_owned', 'custom_made', 'replica']),
  listSubCategories: jest.fn(),
}));
jest.mock('../../src/modules/users.service', () => ({
  isIdVerificationRequired: jest.fn(),
  isIdVerified: jest.fn(),
  isApprovedSeller: jest.fn(),
  getSellerCityName: jest.fn(async () => 'City'),
}));

const db = require('../../src/db.service');
const catalog = require('../../src/modules/catalog.service');
const users = require('../../src/modules/users.service');
const listings = require('../../src/modules/listings.service');
const listingSearch = require('../../src/modules/listingSearch.service');
const pageSnapshots = require('../../src/modules/pageSnapshots.service');
const { ForbiddenError } = require('../../src/lib/errors');

describe('listings.service submission flow', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    users.isIdVerificationRequired.mockResolvedValue(false);
    users.isApprovedSeller.mockResolvedValue(true);
  });

  test('FR-89: own listing query includes rejection_reason and rejects no other seller data', async () => {
    db.query.mockResolvedValue({
      rows: [{ id: 'listing-1', seller_id: 'seller-1', rejection_reason: 'Photos are unclear' }],
    });
    await listings.getOwnListings('seller-1');
    expect(db.query.mock.calls[0][0]).toContain('l.rejection_reason');
    expect(db.query.mock.calls[0][1]).toEqual(['seller-1']);
  });

  test('FR-90: deleting a draft owner-owned listing is owner and status scoped', async () => {
    const client = {
      query: jest.fn()
        .mockResolvedValueOnce({ rows: [{ seller_id: 'seller-1', status: 'draft' }] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] })
        .mockResolvedValueOnce({ rows: [] }),
    };
    db.withTransaction.mockImplementation((callback) => callback(client));
    await expect(listings.deleteOwnDraftListing(
      '11111111-1111-4111-8111-111111111111',
      'seller-1'
    )).resolves.toEqual({
      deleted: true,
      id: '11111111-1111-4111-8111-111111111111',
    });
  });

  test('FR-90: cannot delete a published listing', async () => {
    const client = {
      query: jest.fn().mockResolvedValueOnce({ rows: [{ seller_id: 'seller-1', status: 'published' }] }),
    };
    db.withTransaction.mockImplementation((callback) => callback(client));
    await expect(listings.deleteOwnDraftListing(
      '11111111-1111-4111-8111-111111111111',
      'seller-1'
    )).rejects.toMatchObject({ statusCode: 409 });
  });

  describe('FR-68 Admin order listing summary', () => {
    test('FR-68: reads only listing id and title for the Admin order view', async () => {
      db.read.mockResolvedValue({ rows: [{ id: 'listing-1', title: 'Order listing' }] });
      await expect(listings.getAdminOrderSummary('listing-1')).resolves.toEqual({
        id: 'listing-1',
        title: 'Order listing',
      });
      expect(db.read).toHaveBeenCalledWith(
        'SELECT id, title FROM listings WHERE id = $1',
        ['listing-1']
      );
    });
  });

  test('FR-19: seller submission checks ownership, photos, and moves a draft into review', async () => {
    const listing = {
      id: 'listing-1', seller_id: 'seller-1', status: 'draft', asking_price: '10.00',
    };
    const client = {
      query: jest.fn()
        .mockResolvedValueOnce({ rows: [listing] })
        .mockResolvedValueOnce({ rows: [{ count: 3, unprocessed: 0, front: 1, back: 1, other: 1 }] })
        .mockResolvedValueOnce({ rows: [{ ...listing, status: 'pending_review', requires_id_verification: false }] }),
    };
    db.withTransaction.mockImplementation((callback) => callback(client));

    const submitted = await listings.submitListingForReview('listing-1', 'seller-1');

    expect(submitted.status).toBe('pending_review');
    expect(users.isApprovedSeller).toHaveBeenCalledWith('seller-1');
    expect(users.isIdVerificationRequired).toHaveBeenCalledWith('10.00');
    expect(client.query).toHaveBeenNthCalledWith(1, expect.stringContaining('FOR UPDATE'), ['listing-1']);
    expect(client.query).toHaveBeenNthCalledWith(2, expect.stringContaining('FROM listing_images'), ['listing-1']);
    expect(client.query).toHaveBeenNthCalledWith(
      3, expect.stringContaining("status = 'pending_review'"), [false, 'listing-1']
    );
  });

  test('FR-08: seller submission is refused when approval is inactive', async () => {
    users.isApprovedSeller.mockResolvedValue(false);

    await expect(listings.submitListingForReview('listing-1', 'seller-1'))
      .rejects.toBeInstanceOf(ForbiddenError);
    expect(db.withTransaction).not.toHaveBeenCalled();
  });

  test('FR-61: availability changes bump the listing version and enqueue both projections in the transaction', async () => {
    const client = {
      query: jest.fn().mockResolvedValue({ rows: [{ search_version: 12 }] }),
    };
    const searchSync = jest.spyOn(listingSearch, 'enqueueListingSearchSync').mockResolvedValue();
    const snapshotSync = jest.spyOn(pageSnapshots, 'enqueueListingSnapshotSync').mockResolvedValue();

    await expect(listings.syncAvailabilityProjection(client, 'listing-1')).resolves.toBe(12);
    expect(client.query).toHaveBeenCalledWith(
      expect.stringContaining('search_version = search_version + 1'),
      ['listing-1']
    );
    expect(searchSync).toHaveBeenCalledWith(client, 'listing-1', 12);
    expect(snapshotSync).toHaveBeenCalledWith(client, 'listing-1', 12);
    jest.restoreAllMocks();
  });

  test('FR-15: createListing validates a non-empty bounded title and rejects retired fields', async () => {
    await expect(listings.createListing('seller-1', {
      title: ' '.repeat(2), mainCategoryId: 'main', subCategoryId: 'sub', condition: 'brand_new', askingPrice: 10,
    })).rejects.toThrow('title is required');
    await expect(listings.createListing('seller-1', {
      title: 'x'.repeat(151), mainCategoryId: 'main', subCategoryId: 'sub', condition: 'brand_new', askingPrice: 10,
    })).rejects.toThrow('150 characters');
    await expect(listings.createListing('seller-1', {
      title: 'Valid title', mainCategoryId: 'main', subCategoryId: 'sub', condition: 'brand_new', askingPrice: 10,
      listingType: 'sale',
    })).rejects.toThrow('Unsupported or retired listing field: listingType');
    expect(db.withTransaction).not.toHaveBeenCalled();
  });

  test('FR-82: listing creation stores the seller SEO choice and returns both recommendation and choice', async () => {
    catalog.getMeasurementFieldDefs.mockResolvedValue([]);
    const client = {
      query: jest.fn().mockResolvedValue({ rows: [{
        id: 'listing-1', condition: 'brand_new', sub_category_id: 'sub',
        title: 'Festive suit', seo_choice: 'custom',
        seo_title: 'Navy festive suit', seo_description: 'A navy silk outfit for celebrations.',
      }] }),
    };
    db.withTransaction.mockImplementation((callback) => callback(client));

    const result = await listings.createListing('seller-1', {
      title: 'Festive suit', mainCategoryId: 'main', subCategoryId: 'sub',
      condition: 'brand_new', askingPrice: 100,
      seoChoice: 'custom', seoTitle: 'Navy festive suit',
      seoDescription: 'A navy silk outfit for celebrations.',
    });

    expect(client.query.mock.calls[0][0]).toContain('seo_choice, seo_title, seo_description');
    expect(client.query.mock.calls[0][1].slice(-4)).toEqual([
      'custom', 'Navy festive suit', 'A navy silk outfit for celebrations.',
      null,
    ]);
    expect(result.seo).toMatchObject({
      recommendation: { title: expect.any(String), description: expect.any(String) },
      choice: {
        type: 'custom',
        title: 'Navy festive suit',
        description: 'A navy silk outfit for celebrations.',
      },
      note: expect.stringMatching(/recommendation based on the seller's details/i),
    });
  });

  test('FR-82: seller SEO preview includes the recommendation and seller-details note', async () => {
    const preview = await listings.getSeoRecommendation('seller-1', {
      condition: 'replica', subCategoryId: 'sub', color: 'Black',
    });

    expect(preview.recommendation.title).toMatch(/^Replica\b/);
    expect(preview.choice).toMatchObject({ type: 'recommended' });
    expect(preview.note).toMatch(/recommendation based on the seller's details/i);
    expect(users.getSellerCityName).toHaveBeenCalledWith('seller-1');
  });

  test('FR-15a: createListing resolves either field name or definition ID and rejects ambiguous selectors', async () => {
    catalog.getMeasurementFieldDefs.mockResolvedValue([
      { id: 'field-1', field_name: 'chest', required: true, is_active: true },
      { id: 'field-2', field_name: 'sleeve', required: false, is_active: true },
    ]);
    const client = { query: jest.fn((sql) => Promise.resolve({
      rows: String(sql).includes('INSERT INTO listings') ? [{ id: 'listing-1' }] : [],
    })) };
    db.withTransaction.mockImplementation((callback) => callback(client));
    await listings.createListing('seller-1', {
      title: ' Listing title ', mainCategoryId: 'main', subCategoryId: 'sub', condition: 'brand_new', askingPrice: 10,
      measurements: [{ fieldDefId: 'field-1', value: 40 }, { fieldName: 'sleeve', value: 20 }],
    });
    expect(client.query.mock.calls[0][1][4]).toBe('Listing title');
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO listing_measurements'), ['listing-1', 'field-1', 40]);
    expect(client.query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO listing_measurements'), ['listing-1', 'field-2', 20]);

    await expect(listings.createListing('seller-1', {
      title: 'Another title', mainCategoryId: 'main', subCategoryId: 'sub', condition: 'brand_new', askingPrice: 10,
      measurements: [{ fieldName: 'chest', fieldDefId: 'field-1', value: 40 }],
    })).rejects.toThrow('exactly one of fieldName or fieldDefId');
  });

  test('FR-15a: createListing rejects unknown and inactive measurement definitions', async () => {
    const client = { query: jest.fn().mockResolvedValue({ rows: [{ id: 'listing-1' }] }) };
    db.withTransaction.mockImplementation((callback) => callback(client));
    catalog.getMeasurementFieldDefs.mockResolvedValueOnce([
      { id: 'field-1', field_name: 'chest', required: false, is_active: true },
    ]);
    const input = { title: 'Valid title', mainCategoryId: 'main', subCategoryId: 'sub', condition: 'brand_new', askingPrice: 10 };
    await expect(listings.createListing('seller-1', { ...input, measurements: [{ fieldName: 'unknown', value: 1 }] }))
      .rejects.toThrow('Unknown measurement field');
    catalog.getMeasurementFieldDefs.mockResolvedValueOnce([
      { id: 'field-1', field_name: 'chest', required: false, is_active: false },
    ]);
    await expect(listings.createListing('seller-1', { ...input, measurements: [{ fieldDefId: 'field-1', value: 1 }] }))
      .rejects.toThrow('is inactive');
  });
});
