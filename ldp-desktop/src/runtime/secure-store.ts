const KEY_NAME = 'ldp-mft-suite-key-v2';
const STATE_NAME = 'ldp-mft-suite-state-v2';
const LEGACY_NAME = 'ldp-mft-suite-state-v1';

function b64(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const b of arr) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob(text);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function getKey(): Promise<CryptoKey> {
  const existing = localStorage.getItem(KEY_NAME);
  if (existing) {
    return crypto.subtle.importKey('raw', fromB64(existing), 'AES-GCM', false, ['encrypt', 'decrypt']);
  }
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const raw = await crypto.subtle.exportKey('raw', key);
  localStorage.setItem(KEY_NAME, b64(raw));
  return key;
}

export async function saveSecureState(state: unknown): Promise<void> {
  const key = await getKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const plain = new TextEncoder().encode(JSON.stringify(state));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain);
  localStorage.setItem(STATE_NAME, JSON.stringify({ v: 2, iv: b64(iv), ct: b64(cipher) }));
  localStorage.removeItem(LEGACY_NAME);
}

export async function loadSecureState<T>(): Promise<T | null> {
  try {
    const packed = localStorage.getItem(STATE_NAME);
    if (packed) {
      const parsed = JSON.parse(packed) as { iv: string; ct: string };
      const key = await getKey();
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(parsed.iv) }, key, fromB64(parsed.ct));
      return JSON.parse(new TextDecoder().decode(plain)) as T;
    }
    const legacy = localStorage.getItem(LEGACY_NAME);
    if (legacy) return JSON.parse(legacy) as T;
  } catch {
    return null;
  }
  return null;
}

export function clearSecureState(): void {
  localStorage.removeItem(STATE_NAME);
  localStorage.removeItem(LEGACY_NAME);
  localStorage.removeItem(KEY_NAME);
}
