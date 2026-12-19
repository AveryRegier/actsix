#!/usr/bin/env node

import { db, sengo } from '../src/util/sengoClient.js';

const collectionName = 'event_calendar';
const bucketName = process.env.S3_BUCKET || 'deacon-care-system';
const indexDefinitions = [
  { serviceDate: 1 },
  { eventType: 1, serviceDate: 1 }
];

function indexName(keys) {
  return Object.entries(keys)
    .map(([field, order]) => `${field}_${order}`)
    .join('_');
}

function parseArgs(argv) {
  return {
    apply: argv.includes('--apply'),
    confirmBucket: argv.find((arg, index) => arg === '--confirm-bucket' && argv[index + 1])
      ? argv[argv.indexOf('--confirm-bucket') + 1]
      : null
  };
}

function findMatchingIndex(indexes, keys) {
  const expected = indexName(keys);
  return indexes.find(index => index.name === expected);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const collection = db.collection(collectionName);
  const indexes = await collection.listIndexes();

  if (options.apply && options.confirmBucket !== bucketName) {
    throw new Error(`Write operation requires --confirm-bucket ${bucketName}; current target is ${bucketName}.`);
  }

  for (const keys of indexDefinitions) {
    const name = indexName(keys);
    const existing = findMatchingIndex(indexes, keys);
    if (existing) {
      if (JSON.stringify(existing.key) !== JSON.stringify(keys)) {
        throw new Error(`Index ${name} has unexpected keys.`);
      }
      console.log(`Index ${name} already exists.`);
      continue;
    }

    if (!options.apply) {
      console.log(`Dry run: would create ${name}.`);
      continue;
    }

    await collection.createIndex(keys);
    const created = findMatchingIndex(await collection.listIndexes(), keys);
    if (!created || JSON.stringify(created.key) !== JSON.stringify(keys)) {
      throw new Error(`Index ${name} could not be verified.`);
    }
    console.log(`Created ${name}.`);
  }

  console.log(options.apply
    ? 'Restart or redeploy all app processes so they load the index metadata.'
    : `Re-run with --apply --confirm-bucket ${bucketName} to create missing indexes.`);
}

try {
  await main();
} finally {
  await sengo.close();
}
