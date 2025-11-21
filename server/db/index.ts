import { neon } from '@neondatabase/serverless';
import { drizzle } from 'drizzle-orm/neon-http';
import { migrate } from 'drizzle-orm/neon-http/migrator';
import { env } from '../config/env';
import { logger } from '../utils/logger';

// Initialize Neon client lazily. In test environments or when DATABASE_URL
// is not provided we expose a placeholder `db` object so tests can stub
// methods without attempting an actual network connection.
let dbImpl: any = {};

// Only initialize real Neon client when a DATABASE_URL is provided and
// we're not running tests. Tests may set DATABASE_URL to a sentinel value
// (e.g. `memory://`) or leave it empty; in those cases skip initialization
// to avoid network calls or noisy errors during test runs.
if (env.DATABASE_URL && env.NODE_ENV !== 'test' && !env.DATABASE_URL.startsWith('memory://')) {
  try {
    const sql = neon(env.DATABASE_URL);
    dbImpl = drizzle(sql);
  } catch (err) {
    logger.error('Failed to initialize database client:', err);
    dbImpl = {};
  }
} else {
  if (env.NODE_ENV === 'test') {
    logger.info('Test environment detected; skipping Neon client initialization');
  } else if (!env.DATABASE_URL) {
    logger.info('No DATABASE_URL provided; skipping DB initialization');
  } else if (env.DATABASE_URL.startsWith('memory://')) {
    logger.info('In-memory DATABASE_URL detected; skipping Neon initialization');
  }
}

export const db = dbImpl;

// Run migrations
export async function runMigrations() {
  try {
    logger.info('Running database migrations...');
    if (!db) throw new Error('Database not initialized');
    await migrate(db, { migrationsFolder: './drizzle' });
    logger.info('Migrations completed successfully');
  } catch (error) {
    logger.error('Migration failed:', error);
    throw error;
  }
}

// Initialize database connection and run migrations
export async function initDatabase() {
  try {
    // Test connection
    if (!env.DATABASE_URL || env.NODE_ENV === 'test' || env.DATABASE_URL.startsWith('memory://')) {
      logger.info('Skipping DB initialization for test/no-DB mode');
      return db;
    }

    const sql = neon(env.DATABASE_URL);
    await sql`SELECT NOW()`;
    logger.info('Database connection established');

    // Run migrations if not in production
    if (env.NODE_ENV !== 'production') {
      await runMigrations();
    }

    return db;
  } catch (error) {
    logger.error('Database initialization failed:', error);
    throw error;
  }
}
