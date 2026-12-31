import crypto from 'node:crypto';
import fs from 'node:fs';
import { DATA_DIR, SECRETS_PATH } from '../db/client';

export interface SecretEntry {
  id: string;
  label: string;
  value: string;
  active: boolean;
}

export interface SecretEntryPublic {
  id: string;
  label: string;
  active: boolean;
}

export type SecretsStore = Record<string, SecretEntry[]>;

function normalizeStore(raw: any): SecretsStore {
  const out: SecretsStore = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [slot, val] of Object.entries(raw)) {
    if (Array.isArray(val)) {
      out[slot] = val
        .filter((e: any) => e && typeof e.value === 'string' && e.value.trim())
        .map((e: any, idx: number) => ({
          id: typeof e.id === 'string' && e.id ? e.id : crypto.randomUUID(),
          label: typeof e.label === 'string' && e.label.trim() ? e.label.trim() : `Key ${idx + 1}`,
          value: e.value.trim(),
          active: Boolean(e.active),
        }));
    } else if (typeof val === 'string' && val.trim()) {
      out[slot] = [{ id: crypto.randomUUID(), label: 'Default', value: val.trim(), active: true }];
    }
  }
  return out;
}

function readStore(): SecretsStore {
  if (!fs.existsSync(SECRETS_PATH)) return {};
  try {
    return normalizeStore(JSON.parse(fs.readFileSync(SECRETS_PATH, 'utf8')));
  } catch {
    return {};
  }
}

function writeStore(store: SecretsStore): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(SECRETS_PATH, JSON.stringify(store, null, 2), 'utf8');
}

export function getSecret(slotOrRef: string): string {
  if (!slotOrRef) return '';
  const sepIdx = slotOrRef.indexOf('::');
  if (sepIdx > 0) {
    const slot = slotOrRef.slice(0, sepIdx);
    const id = slotOrRef.slice(sepIdx + 2);
    const store = readStore();
    const match = (store[slot] ?? []).find((e) => e.id === id && e.value);
    if (match) return match.value;
    return getSecret(slot);
  }
  const envVal = process.env[slotOrRef]?.trim();
  if (envVal) return envVal;
  const store = readStore();
  const entries = store[slotOrRef] ?? [];
  const active = entries.find((e) => e.active && e.value);
  if (active) return active.value;
  return entries.at(-1)?.value ?? '';
}

export function addSecretEntry(slot: string, label: string, value: string, makeActive = true): SecretEntryPublic {
  const store = readStore();
  const entries = store[slot] ?? [];
  if (makeActive) {
    for (const e of entries) e.active = false;
  }
  const entry: SecretEntry = {
    id: crypto.randomUUID(),
    label: label.trim() || new Date().toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
    value: value.trim(),
    active: makeActive || entries.length === 0,
  };
  entries.push(entry);
  store[slot] = entries;
  writeStore(store);
  return { id: entry.id, label: entry.label, active: entry.active };
}

export function setSecret(slotOrRef: string, value: string, label = 'Default'): void {
  const trimmed = value.trim();
  if (!trimmed) return;
  const slot = slotOrRef.includes('::') ? slotOrRef.slice(0, slotOrRef.indexOf('::')) : slotOrRef;
  addSecretEntry(slot, label, trimmed, true);
}

export function activateSecretEntry(slot: string, id: string): boolean {
  const store = readStore();
  const entries = store[slot];
  if (!entries) return false;
  let found = false;
  for (const e of entries) {
    e.active = e.id === id;
    if (e.active) found = true;
  }
  if (found) writeStore(store);
  return found;
}

export function deleteSecretEntry(slot: string, id: string): boolean {
  const store = readStore();
  const entries = store[slot];
  if (!entries) return false;
  const next = entries.filter((e) => e.id !== id);
  if (next.length === entries.length) return false;
  if (next.length > 0 && !next.some((e) => e.active)) {
    next[next.length - 1].active = true;
  }
  store[slot] = next;
  writeStore(store);
  return true;
}

export function listSecretSlots(): Record<string, SecretEntryPublic[]> {
  const store = readStore();
  const result: Record<string, SecretEntryPublic[]> = {};
  for (const [slot, entries] of Object.entries(store)) {
    result[slot] = entries.map(({ id, label, active }) => ({ id, label, active }));
  }
  return result;
}

export function listSecretStatuses(): Record<string, boolean> {
  const store = readStore();
  const result: Record<string, boolean> = {};
  for (const [slot, entries] of Object.entries(store)) {
    result[slot] = entries.length > 0;
  }
  return result;
}

export function importSillyTavernSecrets(stSecretsPath: string): { slots: number; keys: number } {
  if (!fs.existsSync(stSecretsPath)) return { slots: 0, keys: 0 };
  const incoming = normalizeStore(JSON.parse(fs.readFileSync(stSecretsPath, 'utf8')));
  const store = readStore();
  let slots = 0;
  let keys = 0;

  for (const [slot, entries] of Object.entries(incoming)) {
    if (entries.length === 0) continue;
    slots++;
    const current = store[slot] ?? [];
    const existingIds = new Set(current.map((e) => e.id));
    const existingVals = new Set(current.map((e) => e.value));
    for (const e of entries) {
      if (existingIds.has(e.id) || existingVals.has(e.value)) continue;
      if (e.active) {
        for (const c of current) c.active = false;
      }
      current.push(e);
      keys++;
    }
    if (current.length > 0 && !current.some((c) => c.active)) {
      current[current.length - 1].active = true;
    }
    store[slot] = current;
  }

  writeStore(store);
  return { slots, keys };
}
