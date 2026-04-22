/**
 * db.js — AWS DocumentDB connection (MongoDB-compatible)
 *
 * Reads DOCUMENTDB_URI from .env.
 * Automatically uses TLS + the global-bundle.pem CA cert if the file exists
 * (i.e. in production against real DocumentDB).
 * Falls back to plain connection when the cert is missing (local dev with
 * a plain MongoDB / DocumentDB local emulator).
 */

import { MongoClient } from 'mongodb'
import { existsSync, readFileSync } from 'fs'
import { resolve, dirname } from 'path'
import { fileURLToPath } from 'url'

const __dirname = dirname(fileURLToPath(import.meta.url))
const CA_PATH    = resolve(__dirname, '../../server/global-bundle.pem')

let _client = null
let _db     = null

export async function getDb() {
  if (_db) return _db

  let uri = process.env.DOCUMENTDB_URI
  if (!uri) throw new Error('DOCUMENTDB_URI is not set — add it to server/.env')

  const opts = {
    serverSelectionTimeoutMS: 10000,
    connectTimeoutMS: 10000,
  }

  const isDocumentDB = uri.includes('.docdb.amazonaws.com')
  const isAtlas      = uri.includes('mongodb+srv') || uri.includes('.mongodb.net')

  if (isDocumentDB && existsSync(CA_PATH)) {
    // DocumentDB: replace relative tlsCAFile with absolute path
    uri = uri.replace(/tlsCAFile=[^&]*/, `tlsCAFile=${encodeURIComponent(CA_PATH)}`)
    opts.tls       = true
    opts.tlsCAFile = CA_PATH
    console.log('[db] Connecting to DocumentDB (TLS)')
  } else if (isAtlas) {
    // MongoDB Atlas: TLS is built-in, no custom CA needed
    console.log('[db] Connecting to MongoDB Atlas')
  } else {
    // Local MongoDB
    console.log('[db] Connecting to local MongoDB')
  }

  _client = new MongoClient(uri, opts)
  await _client.connect()
  _db = _client.db(process.env.DOCUMENTDB_DB || 'agent_builder')
  console.log(`[db] Connected — database: ${_db.databaseName}`)
  return _db
}

/** Graceful shutdown */
export async function closeDb() {
  if (_client) {
    await _client.close()
    _client = null
    _db     = null
  }
}

/** Convenience: get a named collection */
export async function col(name) {
  const db = await getDb()
  return db.collection(name)
}
