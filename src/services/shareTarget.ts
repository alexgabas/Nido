export const SHARE_TARGET_CACHE_NAME = 'nido-share-target-v1';
export const SHARE_TARGET_PAYLOAD_KEY = '/_shared_payload';
const SHARE_TARGET_MAX_AGE_MS = 10 * 60 * 1000;

export interface SharedCsvPayload {
  kind: 'csv';
  fileName: string;
  csvText: string;
  createdAt: number;
}

export interface SharedTextPayload {
  kind: 'text';
  text: string;
  createdAt: number;
}

export type SharedTargetPayload = SharedCsvPayload | SharedTextPayload;

export async function consumePendingShareTargetPayload(): Promise<SharedTargetPayload | null> {
  if (typeof window === 'undefined' || !('caches' in window)) return null;
  try {
    const cache = await window.caches.open(SHARE_TARGET_CACHE_NAME);
    const response = await cache.match(SHARE_TARGET_PAYLOAD_KEY);
    if (!response) return null;
    await cache.delete(SHARE_TARGET_PAYLOAD_KEY);

    const parsed = (await response.json()) as Partial<SharedTargetPayload> | null;
    if (!parsed || typeof parsed !== 'object') return null;

    if (
      typeof parsed.createdAt === 'number' &&
      Date.now() - parsed.createdAt > SHARE_TARGET_MAX_AGE_MS
    ) {
      return null;
    }

    if (
      parsed.kind === 'csv' &&
      typeof parsed.csvText === 'string' &&
      parsed.csvText.trim().length > 0
    ) {
      return {
        kind: 'csv',
        fileName:
          typeof parsed.fileName === 'string' && parsed.fileName.trim()
            ? parsed.fileName.trim()
            : 'extracto.csv',
        csvText: parsed.csvText,
        createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now(),
      };
    }

    if (
      parsed.kind === 'text' &&
      typeof parsed.text === 'string' &&
      parsed.text.trim().length > 0
    ) {
      return {
        kind: 'text',
        text: parsed.text.trim(),
        createdAt: typeof parsed.createdAt === 'number' ? parsed.createdAt : Date.now(),
      };
    }

    return null;
  } catch {
    return null;
  }
}

export function cleanShareTargetQueryParams(): void {
  if (typeof window === 'undefined') return;
  try {
    const url = new URL(window.location.href);
    let changed = false;
    for (const key of ['share_target', 'title', 'text', 'url']) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    }
    if (changed) {
      const cleanUrl = `${url.pathname}${url.search}${url.hash}`;
      window.history.replaceState(null, '', cleanUrl || '/');
    }
  } catch {
    // Ignore history errors
  }
}
