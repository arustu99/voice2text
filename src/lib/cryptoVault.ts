import type { VaultPayload } from '../types/book';

const DB_NAME = 'foliovoice_encrypted_vault_db';
const DB_VERSION = 2;
const STORE_NAME = 'vaults';
const KEY_STORE_NAME = 'device_keys';
const PRIMARY_KEY = 'primary_vault';
const PBKDF2_ITERATIONS = 310000;

export interface EncryptedVaultRecord {
  version: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  saltBase64: string;
  cipher: 'AES-256-GCM';
  ivBase64: string;
  ciphertextBase64: string;
  updatedAt: number;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function openVaultDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
      if (!db.objectStoreNames.contains(KEY_STORE_NAME)) {
        db.createObjectStore(KEY_STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Unable to open encrypted local database.'));
  });
}

async function readRecordFromDB(recordKey = PRIMARY_KEY): Promise<EncryptedVaultRecord | null> {
  const db = await openVaultDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(recordKey);
    req.onsuccess = () => resolve((req.result as EncryptedVaultRecord | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error('Failed to read encrypted vault.'));
    tx.oncomplete = () => db.close();
  });
}

async function writeRecordToDB(record: EncryptedVaultRecord, recordKey = PRIMARY_KEY): Promise<void> {
  const db = await openVaultDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(record, recordKey);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('Failed to persist encrypted vault.'));
    tx.oncomplete = () => db.close();
  });
}

export async function deleteVaultCompletely(): Promise<void> {
  const db = await openVaultDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(PRIMARY_KEY);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('Failed to delete vault.'));
    tx.oncomplete = () => db.close();
  });
}

async function deriveAesKey(passphrase: string, salt: Uint8Array<ArrayBuffer>, iterations = PBKDF2_ITERATIONS): Promise<CryptoKey> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );

  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt,
      iterations,
      hash: 'SHA-256',
    },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptPayload(key: CryptoKey, saltBase64: string, payload: VaultPayload): Promise<EncryptedVaultRecord> {
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(iv);
  const encoded = new TextEncoder().encode(JSON.stringify(payload));
  const encryptedBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    encoded
  );

  return {
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: PBKDF2_ITERATIONS,
    saltBase64,
    cipher: 'AES-256-GCM',
    ivBase64: bytesToBase64(iv),
    ciphertextBase64: bytesToBase64(new Uint8Array(encryptedBuffer)),
    updatedAt: payload.updatedAt,
  };
}

async function decryptRecord(key: CryptoKey, record: EncryptedVaultRecord): Promise<VaultPayload> {
  const iv = base64ToBytes(record.ivBase64);
  const ciphertext = base64ToBytes(record.ciphertextBase64);
  try {
    const decryptedBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext
    );
    const jsonText = new TextDecoder().decode(decryptedBuffer);
    return JSON.parse(jsonText) as VaultPayload;
  } catch {
    throw new Error('INVALID_PASSPHRASE');
  }
}

export async function getVaultStatus(): Promise<{ exists: boolean; updatedAt?: number; byteSize?: number }> {
  const record = await readRecordFromDB();
  if (!record) {
    return { exists: false };
  }
  const byteSize = new Blob([JSON.stringify(record)]).size;
  return {
    exists: true,
    updatedAt: record.updatedAt,
    byteSize,
  };
}

export async function createEncryptedVault(
  passphrase: string,
  initialPayload: VaultPayload
): Promise<{ key: CryptoKey; saltBase64: string }> {
  const salt = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(salt);
  const saltBase64 = bytesToBase64(salt);
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);
  const record = await encryptPayload(key, saltBase64, initialPayload);
  await writeRecordToDB(record);
  return { key, saltBase64 };
}

export async function unlockEncryptedVault(
  passphrase: string
): Promise<{ key: CryptoKey; saltBase64: string; payload: VaultPayload }> {
  const record = await readRecordFromDB();
  if (!record) {
    throw new Error('VAULT_NOT_FOUND');
  }
  const salt = base64ToBytes(record.saltBase64);
  const key = await deriveAesKey(passphrase, salt, record.iterations || PBKDF2_ITERATIONS);
  const payload = await decryptRecord(key, record);
  return {
    key,
    saltBase64: record.saltBase64,
    payload,
  };
}

export async function saveEncryptedVault(
  key: CryptoKey,
  saltBase64: string,
  payload: VaultPayload
): Promise<void> {
  const record = await encryptPayload(key, saltBase64, payload);
  await writeRecordToDB(record);
}

export async function rekeyEncryptedVault(
  newPassphrase: string,
  payload: VaultPayload
): Promise<{ key: CryptoKey; saltBase64: string }> {
  return createEncryptedVault(newPassphrase, payload);
}

export async function exportEncryptedVaultRecord(): Promise<string> {
  const record = await readRecordFromDB();
  if (!record) {
    throw new Error('No encrypted vault found on this device.');
  }
  return JSON.stringify(record, null, 2);
}

export async function importEncryptedVaultRecord(
  rawJson: string,
  passphrase: string
): Promise<{ key: CryptoKey; saltBase64: string; payload: VaultPayload }> {
  let parsed: EncryptedVaultRecord;
  try {
    parsed = JSON.parse(rawJson) as EncryptedVaultRecord;
  } catch {
    throw new Error('Invalid backup file format.');
  }
  if (
    parsed?.version !== 1 ||
    typeof parsed.saltBase64 !== 'string' ||
    typeof parsed.ivBase64 !== 'string' ||
    typeof parsed.ciphertextBase64 !== 'string'
  ) {
    throw new Error('Backup file is missing required encryption metadata.');
  }

  const salt = base64ToBytes(parsed.saltBase64);
  const key = await deriveAesKey(passphrase, salt, parsed.iterations || PBKDF2_ITERATIONS);
  const payload = await decryptRecord(key, parsed);
  await writeRecordToDB(parsed);
  return { key, saltBase64: parsed.saltBase64, payload };
}

async function getOrCreateDeviceAccountKey(uid: string): Promise<CryptoKey> {
  const db = await openVaultDB();
  const existingKey = await new Promise<CryptoKey | null>((resolve, reject) => {
    const tx = db.transaction(KEY_STORE_NAME, 'readonly');
    const req = tx.objectStore(KEY_STORE_NAME).get(uid);
    req.onsuccess = () => resolve((req.result as CryptoKey | undefined) ?? null);
    req.onerror = () => reject(req.error ?? new Error('Failed to read local device key.'));
    tx.oncomplete = () => db.close();
  });

  if (existingKey) return existingKey;

  const newKey = await crypto.subtle.generateKey(
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );

  const dbWrite = await openVaultDB();
  await new Promise<void>((resolve, reject) => {
    const tx = dbWrite.transaction(KEY_STORE_NAME, 'readwrite');
    const req = tx.objectStore(KEY_STORE_NAME).put(newKey, uid);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('Failed to store local device key.'));
    tx.oncomplete = () => dbWrite.close();
  });

  return newKey;
}

export async function saveAccountEncryptedCache(uid: string, payload: VaultPayload): Promise<number> {
  const key = await getOrCreateDeviceAccountKey(uid);
  const record = await encryptPayload(key, 'device-bound', payload);
  await writeRecordToDB(record, `account_${uid}`);
  return new Blob([JSON.stringify(record)]).size;
}

export async function loadAccountEncryptedCache(uid: string): Promise<VaultPayload | null> {
  const record = await readRecordFromDB(`account_${uid}`);
  if (!record) return null;
  try {
    const key = await getOrCreateDeviceAccountKey(uid);
    return await decryptRecord(key, record);
  } catch {
    return null;
  }
}

export async function getAccountCacheByteSize(uid: string): Promise<number> {
  const record = await readRecordFromDB(`account_${uid}`);
  if (!record) return 0;
  return new Blob([JSON.stringify(record)]).size;
}

export async function createEncryptedBackupJson(
  passphrase: string,
  payload: VaultPayload
): Promise<string> {
  const salt = new Uint8Array(new ArrayBuffer(16));
  crypto.getRandomValues(salt);
  const saltBase64 = bytesToBase64(salt);
  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS);
  const record = await encryptPayload(key, saltBase64, payload);
  return JSON.stringify(record, null, 2);
}
