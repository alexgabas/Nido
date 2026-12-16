import { fromCents, roundCents, toCents } from './finance';
import { MAX_LENGTHS, type Transaction } from '../types/nido';

const TAG_MATCH_REGEX = /(?:^|\s)#([a-zA-Z0-9áéíóúÁÉÍÓÚñÑüÜ_-]{2,28})/g;
const TAG_STRIP_REGEX = /(?:^|\s)#[a-zA-Z0-9áéíóúÁÉÍÓÚñÑüÜ_-]{2,28}(?=\s|$)/g;

export interface TagExpenseSummary {
  tag: string;
  total: number;
  count: number;
  latestDate: string;
}

export function normalizeTagSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^#+/, '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[\s/]+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 28);

  return cleaned.length >= 2 ? cleaned : '';
}

export function extractTagsFromNotes(notes?: string | null): string[] {
  if (!notes) return [];
  const result: string[] = [];
  const seen = new Set<string>();
  TAG_MATCH_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = TAG_MATCH_REGEX.exec(notes)) !== null) {
    const slug = normalizeTagSlug(match[1] ?? '');
    if (slug && !seen.has(slug)) {
      seen.add(slug);
      result.push(slug);
    }
  }
  return result;
}

export function stripTagsFromNotes(notes?: string | null): string {
  if (!notes) return '';
  return notes.replace(TAG_STRIP_REGEX, ' ').replace(/\s+/g, ' ').trim();
}

export function composeNotesWithTags(plainNotes: string, tags: readonly string[]): string {
  const base = stripTagsFromNotes(plainNotes);
  const cleanTags: string[] = [];
  const seen = new Set<string>();
  for (const raw of tags) {
    const slug = normalizeTagSlug(raw);
    if (slug && !seen.has(slug)) {
      seen.add(slug);
      cleanTags.push(`#${slug}`);
    }
  }
  const tagSuffix = cleanTags.join(' ');
  if (!tagSuffix) return base.slice(0, MAX_LENGTHS.notes);
  if (!base) return tagSuffix.slice(0, MAX_LENGTHS.notes);

  const maxBaseLen = Math.max(0, MAX_LENGTHS.notes - tagSuffix.length - 1);
  if (maxBaseLen === 0) {
    return tagSuffix.slice(0, MAX_LENGTHS.notes);
  }
  const trimmedBase = base.slice(0, maxBaseLen).trimEnd();
  return trimmedBase ? `${trimmedBase} ${tagSuffix}` : tagSuffix.slice(0, MAX_LENGTHS.notes);
}

export function collectHouseholdTags(transactions: readonly Transaction[]): string[] {
  const counts = new Map<string, number>();
  for (const tx of transactions) {
    if (tx.isSettlement) continue;
    for (const tag of extractTagsFromNotes(tx.notes)) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es'))
    .map(([tag]) => tag);
}

export function summarizeExpensesByTag(transactions: readonly Transaction[]): TagExpenseSummary[] {
  const map = new Map<string, { cents: number; count: number; latestDate: string }>();
  for (const tx of transactions) {
    if (tx.isPrivate || tx.isSettlement) continue;
    const tags = extractTagsFromNotes(tx.notes);
    if (tags.length === 0) continue;
    const cents = Math.max(0, toCents(roundCents(Number(tx.amount) || 0)));
    for (const tag of tags) {
      const current = map.get(tag);
      if (current) {
        current.cents += cents;
        current.count += 1;
        if (tx.date > current.latestDate) current.latestDate = tx.date;
      } else {
        map.set(tag, { cents, count: 1, latestDate: tx.date });
      }
    }
  }

  return Array.from(map.entries())
    .map(([tag, info]) => ({
      tag,
      total: fromCents(info.cents),
      count: info.count,
      latestDate: info.latestDate,
    }))
    .sort((a, b) => b.total - a.total || b.count - a.count || a.tag.localeCompare(b.tag, 'es'));
}
