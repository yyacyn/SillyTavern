import fs from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';

export const REPO_ROOT = path.resolve(import.meta.dir, '../../../..');
export const DATA_DIR = path.join(REPO_ROOT, 'data');
export const ASSETS_DIR = path.join(DATA_DIR, 'assets');
export const SECRETS_PATH = path.join(DATA_DIR, 'secrets.json');
export const DB_PATH = path.join(DATA_DIR, 'studio.db');

fs.mkdirSync(ASSETS_DIR, { recursive: true });

if (!process.env.DATABASE_URL) {
  process.env.DATABASE_URL = `file:${DB_PATH}`;
}

export const prisma = new PrismaClient();
