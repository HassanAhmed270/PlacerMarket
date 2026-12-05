const { createHash } = require('node:crypto');
const { Pool } = require('pg');
const { sslOptionFor } = require('../src/lib/databaseConnection');
const { SEED_SETTINGS } = require('../db/seed');

function measurementFields(names, requiredNames = []) {
  return names.map((fieldName, displayOrder) => ({
    fieldName,
    unit: 'inches',
    displayOrder,
    required: requiredNames.includes(fieldName),
  }));
}

const WOMEN_FIELDS = ['bust', 'waist', 'hip', 'length', 'sleeve length', 'shoulder'];
const MEN_FIELDS = ['chest', 'waist', 'shoulder', 'length', 'sleeve length'];

const CATALOG_SEED_DATA = Object.freeze({
  platformSettings: Object.freeze(SEED_SETTINGS.map(([key, value]) => Object.freeze({ key, value }))),
  cities: Object.freeze([
    'Karachi', 'Lahore', 'Islamabad', 'Rawalpindi', 'Faisalabad', 'Multan',
    'Peshawar', 'Quetta', 'Hyderabad', 'Sialkot', 'Gujranwala',
  ]),
  supportedDeliveryCities: Object.freeze(['Karachi', 'Lahore', 'Islamabad']),
  categories: Object.freeze([
    Object.freeze({
      name: "Women's",
      subCategories: Object.freeze([
        ...['Bridal', 'Walima', 'Mehndi', 'Party Wear', 'Lehenga', 'Sharara/Gharara', 'Formal', 'Designer']
          .map((name) => Object.freeze({
            name,
            sizeSystem: 'alpha',
            measurements: measurementFields(WOMEN_FIELDS, name === 'Bridal' ? ['bust', 'waist', 'length'] : []),
          })),
      ]),
    }),
    Object.freeze({
      name: "Men's",
      subCategories: Object.freeze([
        ...['Sherwani', 'Prince Coat', 'Waistcoat', 'Three-Piece Suit'].map((name) => Object.freeze({
          name,
          sizeSystem: 'alpha',
          measurements: measurementFields(
            MEN_FIELDS,
            ['Sherwani', 'Three-Piece Suit'].includes(name) ? ['chest', 'waist', 'length'] : []
          ),
        })),
        Object.freeze({
          name: 'Kurta Shalwar',
          sizeSystem: 'alpha',
          measurements: measurementFields(['chest', 'waist', 'length', 'sleeve length', 'shalwar length']),
        }),
        Object.freeze({
          name: 'Designer',
          sizeSystem: 'alpha',
          measurements: measurementFields(['chest', 'waist', 'length', 'sleeve length', 'shalwar length']),
        }),
      ]),
    }),
    Object.freeze({
      name: "Kids'",
      subCategories: Object.freeze([
        ...['Boys Sherwani', 'Boys Suit', 'Girls Party Frock', 'Girls Lehenga', 'Girls Formal']
          .map((name) => Object.freeze({
            name,
            sizeSystem: 'kids',
            measurements: measurementFields(['chest', 'waist', 'length']),
          })),
      ]),
    }),
  ]),
});

function seedId(key) {
  const bytes = createHash('sha256').update(`placer-catalog-seed-v1:${key}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function counter(counts, table) {
  if (!counts[table]) counts[table] = { created: 0, alreadyPresent: 0 };
  return counts[table];
}

async function insertOrFind(client, counts, table, insertSql, insertValues, findSql, findValues) {
  const { rows } = await client.query(insertSql, insertValues);
  const count = counter(counts, table);
  if (rows[0]) {
    count.created += 1;
    return rows[0].id;
  }
  const { rows: existingRows } = await client.query(findSql, findValues);
  if (!existingRows[0]) throw new Error(`Could not resolve an existing ${table} seed row.`);
  count.alreadyPresent += 1;
  return existingRows[0].id;
}

async function seedCatalog(pool, seedData = CATALOG_SEED_DATA) {
  const client = await pool.connect();
  const counts = {};
  let transactionStarted = false;
  try {
    await client.query('BEGIN');
    transactionStarted = true;

    for (const setting of seedData.platformSettings) {
      await insertOrFind(
        client, counts, 'platform_settings',
        `INSERT INTO platform_settings (key, value) VALUES ($1, $2)
         ON CONFLICT DO NOTHING RETURNING key AS id`,
        [setting.key, setting.value],
        'SELECT key AS id FROM platform_settings WHERE key = $1',
        [setting.key]
      );
    }

    const cityIds = new Map();
    for (const name of seedData.cities) {
      const cityId = seedId(`city:${name}`);
      cityIds.set(name, await insertOrFind(
        client, counts, 'cities',
        `INSERT INTO cities (id, name, is_active) VALUES ($1, $2, TRUE)
         ON CONFLICT DO NOTHING RETURNING id`,
        [cityId, name],
        `SELECT id FROM cities WHERE id = $1 OR name = $2
         ORDER BY (id = $1) DESC LIMIT 1`,
        [cityId, name]
      ));
    }

    for (const name of seedData.supportedDeliveryCities) {
      const cityId = cityIds.get(name);
      if (!cityId) throw new Error(`Supported delivery city ${name} is missing from the city seed list.`);
      await insertOrFind(
        client, counts, 'supported_delivery_cities',
        `INSERT INTO supported_delivery_cities (city_id, active) VALUES ($1, TRUE)
         ON CONFLICT DO NOTHING RETURNING city_id AS id`,
        [cityId],
        'SELECT city_id AS id FROM supported_delivery_cities WHERE city_id = $1',
        [cityId]
      );
    }

    for (const category of seedData.categories) {
      const categoryId = seedId(`category:${category.name}`);
      const resolvedCategoryId = await insertOrFind(
        client, counts, 'main_categories',
        `INSERT INTO main_categories (id, name) VALUES ($1, $2)
         ON CONFLICT DO NOTHING RETURNING id`,
        [categoryId, category.name],
        `SELECT id FROM main_categories WHERE id = $1 OR name = $2
         ORDER BY (id = $1) DESC LIMIT 1`,
        [categoryId, category.name]
      );

      for (const subCategory of category.subCategories) {
        const subCategoryId = seedId(`sub-category:${category.name}:${subCategory.name}`);
        const resolvedSubCategoryId = await insertOrFind(
          client, counts, 'sub_categories',
          `INSERT INTO sub_categories (id, main_category_id, name, size_system)
           VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING id`,
          [subCategoryId, resolvedCategoryId, subCategory.name, subCategory.sizeSystem],
          `SELECT id FROM sub_categories
           WHERE id = $1 OR (main_category_id = $2 AND name = $3)
           ORDER BY (id = $1) DESC LIMIT 1`,
          [subCategoryId, resolvedCategoryId, subCategory.name]
        );

        for (const definition of subCategory.measurements) {
          const definitionId = seedId(
            `measurement:${category.name}:${subCategory.name}:${definition.fieldName}`
          );
          await insertOrFind(
            client, counts, 'measurement_field_defs',
            `INSERT INTO measurement_field_defs
               (id, sub_category_id, field_name, unit, display_order, required, is_active)
             VALUES ($1, $2, $3, $4, $5, $6, TRUE)
             ON CONFLICT DO NOTHING RETURNING id`,
            [
              definitionId, resolvedSubCategoryId, definition.fieldName, definition.unit,
              definition.displayOrder, definition.required,
            ],
            `SELECT id FROM measurement_field_defs
             WHERE id = $1 OR (sub_category_id = $2 AND field_name = $3)
             ORDER BY (id = $1) DESC LIMIT 1`,
            [definitionId, resolvedSubCategoryId, definition.fieldName]
          );
        }
      }
    }

    await client.query('COMMIT');
    transactionStarted = false;
    return counts;
  } catch (error) {
    if (transactionStarted) await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

function redactUrl(message, databaseUrl) {
  const safeMessage = String(message);
  return databaseUrl
    ? safeMessage.split(databaseUrl).join('[redacted connection string]')
      .replace(/postgres(?:ql)?:\/\/\S+/gi, '[redacted connection string]')
    : safeMessage;
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is required to seed catalog data.');
  const pool = new Pool({ connectionString: databaseUrl, ssl: sslOptionFor(process.env) });
  try {
    const counts = await seedCatalog(pool);
    for (const [table, count] of Object.entries(counts)) {
      console.log(`${table}: ${count.created} created, ${count.alreadyPresent} already present`);
    }
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(`Catalog seed failed: ${redactUrl(error.message, process.env.DATABASE_URL)}`);
    process.exitCode = 1;
  });
}

module.exports = { CATALOG_SEED_DATA, seedCatalog, seedId };
