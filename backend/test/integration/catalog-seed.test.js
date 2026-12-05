const crypto = require('node:crypto');
const { Pool } = require('pg');
const db = require('../../src/db.service');
const { CATALOG_SEED_DATA, seedCatalog, seedId } = require('../../scripts/seed-catalog');

describe('production catalog seed on PostgreSQL', () => {
  let schema;
  let pool;

  beforeEach(async () => {
    schema = `catalog_seed_${crypto.randomUUID().replace(/-/g, '')}`;
    await db.query(`CREATE SCHEMA "${schema}"`);
    const connectionUrl = new URL(process.env.DATABASE_URL);
    connectionUrl.searchParams.set('options', `-c search_path=${schema},public`);
    pool = new Pool({ connectionString: connectionUrl.toString() });
    await pool.query(`
      CREATE TABLE platform_settings (key text PRIMARY KEY, value text NOT NULL);
      CREATE TABLE cities (
        id uuid PRIMARY KEY,
        name varchar(100) NOT NULL UNIQUE,
        is_active boolean NOT NULL DEFAULT true
      );
      CREATE TABLE supported_delivery_cities (
        city_id uuid PRIMARY KEY REFERENCES cities(id),
        active boolean NOT NULL DEFAULT true,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE main_categories (
        id uuid PRIMARY KEY,
        name varchar(50) NOT NULL UNIQUE
      );
      CREATE TABLE sub_categories (
        id uuid PRIMARY KEY,
        main_category_id uuid NOT NULL REFERENCES main_categories(id),
        name varchar(50) NOT NULL,
        size_system text NOT NULL DEFAULT 'alpha',
        is_active boolean NOT NULL DEFAULT true,
        UNIQUE (main_category_id, name)
      );
      CREATE TABLE measurement_field_defs (
        id uuid PRIMARY KEY,
        sub_category_id uuid NOT NULL REFERENCES sub_categories(id),
        field_name varchar(50) NOT NULL,
        unit varchar(20),
        display_order integer NOT NULL,
        required boolean NOT NULL DEFAULT false,
        is_active boolean NOT NULL DEFAULT true,
        UNIQUE (sub_category_id, field_name)
      );
    `);
  });

  afterEach(async () => {
    if (pool) {
      await pool.end();
      pool = null;
    }
    if (schema) {
      await db.query(`DROP SCHEMA "${schema}" CASCADE`);
      schema = null;
    }
  });

  test('FR-11: catalog seed is idempotent and creates the configured catalog', async () => {
    const first = await seedCatalog(pool);
    const second = await seedCatalog(pool);
    expect(second).toEqual(Object.fromEntries(
      Object.entries(first).map(([table, count]) => [
        table,
        { created: 0, alreadyPresent: count.created + count.alreadyPresent },
      ])
    ));

    const expectedSubCategories = CATALOG_SEED_DATA.categories.flatMap((category) =>
      category.subCategories.map((subCategory) => ({
        mainCategory: category.name,
        name: subCategory.name,
        sizeSystem: subCategory.sizeSystem,
      }))
    );
    const { rows: subCategories } = await pool.query(
      `SELECT main.name AS main_category, sub.name, sub.size_system
       FROM sub_categories sub
       JOIN main_categories main ON main.id = sub.main_category_id`
    );
    expect(subCategories).toHaveLength(expectedSubCategories.length);
    for (const expected of expectedSubCategories) {
      expect(subCategories).toContainEqual({
        main_category: expected.mainCategory,
        name: expected.name,
        size_system: expected.sizeSystem,
      });
    }

    const { rows: cities } = await pool.query(
      `SELECT city.name, city.is_active, delivery.active AS delivery_active
       FROM cities city
       LEFT JOIN supported_delivery_cities delivery ON delivery.city_id = city.id`
    );
    expect(cities).toHaveLength(CATALOG_SEED_DATA.cities.length);
    expect(cities.every((city) => city.is_active)).toBe(true);
    expect(cities.filter((city) => city.delivery_active).map((city) => city.name).sort())
      .toEqual([...CATALOG_SEED_DATA.supportedDeliveryCities].sort());

    const { rows: measurements } = await pool.query(
      `SELECT main.name AS main_category, sub.name AS sub_category,
              field.field_name, field.unit, field.display_order, field.required
       FROM measurement_field_defs field
       JOIN sub_categories sub ON sub.id = field.sub_category_id
       JOIN main_categories main ON main.id = sub.main_category_id`
    );
    const expectedMeasurements = CATALOG_SEED_DATA.categories.flatMap((category) =>
      category.subCategories.flatMap((subCategory) =>
        subCategory.measurements.map((field) => ({
          main_category: category.name,
          sub_category: subCategory.name,
          field_name: field.fieldName,
          unit: field.unit,
          display_order: field.displayOrder,
          required: field.required,
        }))
      )
    );
    expect(measurements).toHaveLength(expectedMeasurements.length);
    for (const expected of expectedMeasurements) expect(measurements).toContainEqual(expected);

  });

  test('FR-11: catalog seed preserves administrator edits to existing rows', async () => {
    await seedCatalog(pool);
    const bridalMainCategory = CATALOG_SEED_DATA.categories.find((category) =>
      category.subCategories.some((subCategory) => subCategory.name === 'Bridal')
    );
    await pool.query(
      `UPDATE sub_categories SET name = 'Bridal edited'
       WHERE main_category_id = (SELECT id FROM main_categories WHERE name = $1)
         AND name = 'Bridal'`,
      [bridalMainCategory.name]
    );
    await seedCatalog(pool);
    const { rows: edited } = await pool.query(
      `SELECT name FROM sub_categories
       WHERE main_category_id = (SELECT id FROM main_categories WHERE name = $1)
         AND id = $2`,
      [bridalMainCategory.name, seedId(`sub-category:${bridalMainCategory.name}:Bridal`)]
    );
    expect(edited).toEqual([{ name: 'Bridal edited' }]);
  });
});
