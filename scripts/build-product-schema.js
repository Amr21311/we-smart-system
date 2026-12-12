/* WE Sales Hub — AI CORE 4.0 Phase د: product-schema artifact emitter.
   Generates, from data/merged-v4.json (never mutated):
   - data/product-schema.json          internal typed schema (raw preserved)
   - vercel-site/api/_product-schema.json  server copy (byte-identical)
   - vercel-site/api/_product-schema-slim.json  Wave 3 typed projection
     (no raw clones; the artifact the server runtime actually reads —
     see scripts/product-schema.js slimProjection)
   Called additively from scripts/build-kb-metadata.js writeKbFiles()
   (existing kb-metadata outputs are byte-stable — proven by hash in the
   Phase د report) and runnable standalone:
     node scripts/build-product-schema.js */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const { buildSchema, slimProjection } = require('./product-schema');

function writeProductSchemaFiles() {
  const srcPath = path.join(ROOT, 'data/merged-v4.json');
  const rawText = fs.readFileSync(srcPath, 'utf8');
  const sha256 = crypto.createHash('sha256').update(rawText).digest('hex');
  const K = JSON.parse(rawText);
  require('./official-overlay').applyOfficialOverlay(K);
  const schema = buildSchema(K, { sourceSha256: sha256 });
  const json = JSON.stringify(schema, null, 1);
  fs.writeFileSync(path.join(ROOT, 'data/product-schema.json'), json, 'utf8');
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_product-schema.json'), json, 'utf8');
  const slimJson = JSON.stringify(slimProjection(schema));
  fs.writeFileSync(path.join(ROOT, 'vercel-site/api/_product-schema-slim.json'), slimJson, 'utf8');
  schema._slimBytes = Buffer.byteLength(slimJson, 'utf8');
  schema._slimGzip = zlib.gzipSync(Buffer.from(slimJson, 'utf8'), { level: 9 }).length;
  schema._fullBytes = Buffer.byteLength(json, 'utf8');
  schema._fullGzip = zlib.gzipSync(Buffer.from(json, 'utf8'), { level: 9 }).length;
  return schema;
}

if (require.main === module) {
  const schema = writeProductSchemaFiles();
  const c = schema.coverage;
  console.log('product-schema: ' + c.products + ' products (' + c.packages + ' packages + ' + c.devices + ' devices), ' + c.systems + ' systems, ' + c.code_rows + ' code rows, ' + c.procedures + ' procedures, ' + c.fees + ' fees');
  console.log('capacity headline ' + c.capacity_headline_nonnull + '/' + c.products + ', speed ' + c.speed_mbps_nonnull + ' (mobile ' + c.speed_mobile_nonnull + '/' + c.speed_mobile_total + '), price incl ' + c.price_incl_field_nonnull + ' / without incl-effective ' + c.price_without_incl_effective);
  console.log('billing explicit ' + c.billing_explicit + ', uncertain ' + c.billing_uncertain + ', grandfather ' + c.grandfather_products + ' (with successor ' + c.grandfather_with_successor + ')');
  console.log('aliases: ' + c.alias_entries + ' entries / ' + c.alias_index_keys + ' index keys; synonyms ' + c.synonyms_keys + ' keys / ' + c.synonyms_aliases + ' aliases');
  console.log('artifacts: full ' + schema._fullBytes + ' bytes (' + schema._fullGzip + ' gzip); slim server projection ' + schema._slimBytes + ' bytes (' + schema._slimGzip + ' gzip)');
  console.log('source sha256: ' + schema.source.sha256);
}

module.exports = { writeProductSchemaFiles: writeProductSchemaFiles };
