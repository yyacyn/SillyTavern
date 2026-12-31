import fs from 'node:fs';
import { DATA_DIR, SECRETS_PATH } from '../db/client';

export type SecretsMap = Record<string, string>;

function readAll(): SecretsMap {
  if (!fs.existsSync(SECRETS_PATH)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(SECRETS_PATH, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as SecretsMap;
    }
  } catch {
    // ignore corrupted file
  }
  return {};
}

function writeAll(map: SecretsMap): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SECRETS_PATH, JSON.stringify(map, null, 2), 'utf8');
}

export function getSecret(key: string): string {
  const envVal = process.env[key]?.trim();
  if (envVal) return envVal;
  const map = readAll();
  return (map[key] ?? '').trim();
}

export function setSecret(key: string, value: string): void {
  const map = readAll();
  const trimmed = value.trim();
  if (!trimmed) {
    delete map[key];
  } else {
    map[key] = trimmed;
  }
  writeAll(map);
}

export function listSecretStatuses(): Record<string, boolean> {
  const map = readAll();
  const result: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(map)) {
    result[k] = typeof v === 'string' && v.trim().length > 0;
  }
  return result;
}
