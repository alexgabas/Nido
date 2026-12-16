import { roundCents } from './finance';
import {
  buildShoppingCatalogId,
  findPendingDuplicateMatch,
  inferShoppingSection,
  normalizeShoppingSection,
  normalizeShoppingSourceType,
  normalizeShoppingText,
  normalizeShoppingUnit,
  resolveEffectiveShoppingSection,
} from './shoppingCatalog';
import type { ShoppingTemplateApplyMode } from './shoppingTemplates';
import {
  MAX_LENGTHS,
  type ShoppingItem,
  type ShoppingSection,
  type ShoppingSourceType,
} from '../types/nido';

export const MAX_PASTED_SHOPPING_ROWS = 120;

export interface ParsedPastedShoppingItem {
  rowId: string;
  text: string;
  qty: number;
  unit: string;
  needsReview: boolean;
  reviewReason?: string;
  hadCheckedMarker: boolean;
}

export interface ParsePastedShoppingListResult {
  items: ParsedPastedShoppingItem[];
  hadCheckedMarkers: boolean;
  truncatedCount: number;
}

export interface PastedShoppingDraftRow {
  rowId: string;
  text: string;
  qty: number;
  unit: string;
  included: boolean;
  committed?: boolean;
  needsReview?: boolean;
  reviewReason?: string;
  catalogId?: string;
  brand?: string;
  format?: string;
  section?: ShoppingSection;
  sourceType?: ShoppingSourceType;
}

export type PastedRowPlanStatus =
  | 'committed'
  | 'excluded'
  | 'invalid'
  | 'create'
  | 'sum_existing'
  | 'already_in_list'
  | 'create_separate_unit';

export interface PastedRowPlanDetail {
  rowId: string;
  status: PastedRowPlanStatus;
  existingQty?: number;
  existingUnit?: string;
  nextQty?: number;
}

export interface ShoppingBulkCreateOp {
  opId: string;
  rowIds: string[];
  text: string;
  qty: number;
  unit?: string;
  catalogId?: string;
  brand?: string;
  format?: string;
  section?: ShoppingSection;
  sourceType?: ShoppingSourceType;
}

export interface ShoppingBulkUpdateOp {
  opId: string;
  rowIds: string[];
  id: string;
  text: string;
  qty: number;
  unit?: string;
  done: false;
  catalogId?: string;
  brand?: string;
  format?: string;
  section?: ShoppingSection;
  sourceType?: ShoppingSourceType;
}

export interface ShoppingBulkCatalogRememberOp {
  catalogKey: string;
  text: string;
  defaultUnit?: string;
  catalogId?: string;
  brand?: string;
  format?: string;
  section?: ShoppingSection;
  sourceType?: ShoppingSourceType;
}

export interface PastedShoppingImportPlan {
  rowPlans: Record<string, PastedRowPlanDetail>;
  toCreate: ShoppingBulkCreateOp[];
  toUpdate: ShoppingBulkUpdateOp[];
  catalogToRemember: ShoppingBulkCatalogRememberOp[];
  toAddCount: number;
  toUpdateCount: number;
  alreadyInListCount: number;
  alreadyInListIncompatibleUnitCount: number;
  separateUnitCount: number;
  committedCount: number;
  pendingActionCount: number;
}

const UNIT_MAP: Record<string, string> = {
  ud: 'ud',
  uds: 'ud',
  u: 'ud',
  unidad: 'ud',
  unidades: 'ud',
  kg: 'kg',
  kgs: 'kg',
  kilo: 'kg',
  kilos: 'kg',
  kilogramo: 'kg',
  kilogramos: 'kg',
  g: 'g',
  gr: 'g',
  grs: 'g',
  gramo: 'g',
  gramos: 'g',
  l: 'L',
  lt: 'L',
  lts: 'L',
  litro: 'L',
  litros: 'L',
  ml: 'ml',
  mililitro: 'ml',
  mililitros: 'ml',
  paq: 'paq',
  paquete: 'paq',
  paquetes: 'paq',
  pack: 'paq',
  packs: 'paq',
  caja: 'caja',
  cajas: 'caja',
  botella: 'botella',
  botellas: 'botella',
  lata: 'lata',
  latas: 'lata',
  docena: 'docena',
  docenas: 'docena',
};

const UNIT_PATTERN_SOURCE =
  '(?:kilogramos?|kilos?|kgs?|kg|gramos?|grs?|gr|g|mililitros?|ml|litros?|lts?|lt|l|unidades|unidad|uds?|u|paquetes?|paq|packs?|cajas?|botellas?|latas?|docenas?)';

// Palabras de envase habituales que no tienen unidad equivalente directa en SHOPPING_UNITS:
// se marcan para revisión en lugar de inventar una unidad.
const AMBIGUOUS_CONTAINER_RE =
  /^(\d+(?:[.,]\d+)?)\s*(bolsas?|botes?|bricks?|briks?|tarrinas?|bandejas?|sobres?|tubos?|rollos?|barras?|mallas?|racimos?|manojos?|tabletas?|tarros?|garrafas?|sacos?|blisters?|blísteres?)\s+(?:de\s+)?(.+)$/i;

// Prefijos numéricos que forman parte del nombre del producto, no de la cantidad.
const LEADING_NUMBER_PRODUCT_RE =
  /^(?:0%|100%|3\s+en\s+1|4\s+quesos|5\s+semillas|8\s+cereales|12\s+cereales|7\s*up|5\s+jotas)\b/i;

// Modificadores que tras una coma describen al mismo producto en vez de iniciar otro producto.
const TRAILING_MODIFIER_AFTER_COMMA_RE =
  /^(?:sin\s+|con\s+|bajo\s+en\s+|0%|cero\s+|integral(?:es)?\b|desnatad[oa]s?\b|semidesnatad[oa]s?\b|enter[oa]s?\b|fresc[oa]s?\b|congelad[oa]s?\b|natural(?:es)?\b|light\b|bio\b|eco\b|extra\b|hacendado\b|deliplus\b|bosque\s+verde\b|\d+\s*[x×]\s*\d+)/i;

const CHECKED_MARKER_RE =
  /^(?:(?:\[\s*[xX✓✔]\s*\])|(?:[☑☒✅✔✓●⬛◼■]|☑️|✔️))\s*/u;

const UNCHECKED_MARKER_RE =
  /^(?:(?:\[\s*\])|(?:[☐○⬜◻□]))\s*/u;

const BULLET_PREFIX_RE = /^(?:[-–—•·*▪▫◦‣>]+)\s+/u;
const NUMBERED_PREFIX_RE = /^(?:\(?\d{1,3}\)?[.):-]\s+|\d{1,3}\.-?\s+)/;

const FRACTION_RE = /(?:^|\s)\d+\s*\/\s*\d+(?:\s|$)/;
const RANGE_RE = /(?:^|\s)\d+(?:[.,]\d+)?\s*(?:-|a|o)\s*\d+(?:[.,]\d+)?\s+/i;
const VAGUE_QTY_RE =
  /^(?:un\s+par\s+de|una\s+media\s+docena\s+de|media\s+docena\s+de|medio\s+(?:kilo|kg|litro|l)\s+de|un\s+cuarto\s+de|varios|varias|algunos|algunas|algo\s+de|un\s+poco\s+de)\s+/i;

function parseNumberEs(raw: string): number | null {
  const num = Number(raw.replace(',', '.'));
  if (!Number.isFinite(num) || num <= 0) return null;
  return num;
}

function mapRawUnit(rawUnit: string): string {
  const norm = normalizeShoppingText(rawUnit);
  return UNIT_MAP[norm] ?? '';
}

function stripLeadingListMarkers(line: string): { cleaned: string; hadCheckedMarker: boolean } {
  let current = line.trim();
  let hadCheckedMarker = false;

  for (let pass = 0; pass < 4; pass++) {
    const before = current;

    // Viñetas simples antes de casillas (ej. "- [x] leche")
    if (BULLET_PREFIX_RE.test(current)) {
      current = current.replace(BULLET_PREFIX_RE, '').trim();
    }

    if (CHECKED_MARKER_RE.test(current)) {
      hadCheckedMarker = true;
      current = current.replace(CHECKED_MARKER_RE, '').trim();
    } else if (UNCHECKED_MARKER_RE.test(current)) {
      current = current.replace(UNCHECKED_MARKER_RE, '').trim();
    }

    if (NUMBERED_PREFIX_RE.test(current)) {
      current = current.replace(NUMBERED_PREFIX_RE, '').trim();
    }

    if (current === before) break;
  }

  return { cleaned: current, hadCheckedMarker };
}

/**
 * Divide una línea por comas/punto y coma solo cuando el separador es inequívoco:
 * - Nunca divide comas decimales («1,5 kg»).
 * - Nunca divide si la parte posterior es un modificador del mismo producto («Leche, sin lactosa»).
 * - Nunca divide por «y» («jamón y queso»).
 */
function splitLineByUnambiguousCommas(line: string): string[] {
  const rawParts: string[] = [];
  let buf = '';

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === ';') {
      rawParts.push(buf);
      buf = '';
      continue;
    }
    if (ch === ',') {
      const prev = i > 0 ? line[i - 1] : '';
      const next = i + 1 < line.length ? line[i + 1] : '';
      const isDecimalComma = /\d/.test(prev) && /\d/.test(next);
      if (isDecimalComma) {
        buf += ch;
      } else {
        rawParts.push(buf);
        buf = '';
      }
      continue;
    }
    buf += ch;
  }
  rawParts.push(buf);

  const merged: string[] = [];
  for (const part of rawParts) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    if (merged.length > 0 && TRAILING_MODIFIER_AFTER_COMMA_RE.test(trimmed)) {
      merged[merged.length - 1] = `${merged[merged.length - 1]}, ${trimmed}`;
    } else {
      merged.push(trimmed);
    }
  }
  return merged;
}

function cleanProductName(raw: string): string {
  return raw
    .replace(/^de\s+/i, '')
    .replace(/^[-–—:·•]+\s*/, '')
    .replace(/\s*[-–—:,;]+$/, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_LENGTHS.shoppingText);
}

const TRAILING_MULT_RE = /^(.+?)\s*(?:\(\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*\)|[x×]\s*(\d+(?:[.,]\d+)?))$/i;
const LEADING_MULT_RE = /^(?:[x×]\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*[x×])\s+(.+)$/i;
const LEADING_QTY_UNIT_RE = new RegExp(
  `^(\\d+(?:[.,]\\d+)?)\\s*(${UNIT_PATTERN_SOURCE})(?:\\.|\\b)\\s*(?:de\\s+)?(.+)$`,
  'i'
);
const TRAILING_QTY_UNIT_RE = new RegExp(
  `^(.+?)\\s+(\\d+(?:[.,]\\d+)?)\\s*(${UNIT_PATTERN_SOURCE})\\.?$`,
  'i'
);
const LEADING_BARE_QTY_RE = /^(\d+(?:[.,]\d+)?)\s+(.+)$/;

function parseSingleFragment(
  fragment: string,
  rowId: string,
  hadCheckedMarker: boolean
): ParsedPastedShoppingItem | null {
  const cleaned = fragment.replace(/\s+/g, ' ').trim();
  if (!cleaned) return null;

  // Descartar líneas meramente decorativas o sin letras/números
  if (!/[a-zA-Z0-9\u00C0-\u024F]/.test(cleaned)) return null;

  // 1) Casos genuinamente ambiguos -> conservar íntegros para revisión humana
  if (FRACTION_RE.test(cleaned)) {
    return {
      rowId,
      text: cleaned.slice(0, MAX_LENGTHS.shoppingText),
      qty: 1,
      unit: '',
      needsReview: true,
      reviewReason: 'Contiene una fracción; ajusta la cantidad y la unidad si lo necesitas.',
      hadCheckedMarker,
    };
  }
  if (RANGE_RE.test(cleaned)) {
    return {
      rowId,
      text: cleaned.slice(0, MAX_LENGTHS.shoppingText),
      qty: 1,
      unit: '',
      needsReview: true,
      reviewReason: 'Contiene un rango de cantidades; elige la cantidad final.',
      hadCheckedMarker,
    };
  }
  if (VAGUE_QTY_RE.test(cleaned)) {
    return {
      rowId,
      text: cleaned.slice(0, MAX_LENGTHS.shoppingText),
      qty: 1,
      unit: '',
      needsReview: true,
      reviewReason: 'Cantidad aproximada; revísala antes de añadir.',
      hadCheckedMarker,
    };
  }

  // Envases sin unidad exacta en SHOPPING_UNITS («2 bolsas de hielo», «3 bricks de leche»)
  const containerMatch = cleaned.match(AMBIGUOUS_CONTAINER_RE);
  if (containerMatch) {
    return {
      rowId,
      text: cleaned.slice(0, MAX_LENGTHS.shoppingText),
      qty: 1,
      unit: '',
      needsReview: true,
      reviewReason: 'Envase o formato ambiguo; revisa cantidad y nombre.',
      hadCheckedMarker,
    };
  }

  // 2) Multiplicador al final: «leche x6», «leche x 6», «leche (x6)»
  const trailingMult = cleaned.match(TRAILING_MULT_RE);
  if (trailingMult) {
    const rawNum = trailingMult[2] || trailingMult[3] || '';
    const num = parseNumberEs(rawNum);
    const name = cleanProductName(trailingMult[1]);
    if (name && num !== null) {
      if (num > 999) {
        return {
          rowId,
          text: cleaned.slice(0, MAX_LENGTHS.shoppingText),
          qty: 1,
          unit: '',
          needsReview: true,
          reviewReason: 'Cantidad superior a 999; revísala.',
          hadCheckedMarker,
        };
      }
      return {
        rowId,
        text: name,
        qty: roundCents(num),
        unit: '',
        needsReview: false,
        hadCheckedMarker,
      };
    }
  }

  // 3) Multiplicador al principio: «x6 leche», «6x leche»
  const leadingMult = cleaned.match(LEADING_MULT_RE);
  if (leadingMult) {
    const rawNum = leadingMult[1] || leadingMult[2] || '';
    const num = parseNumberEs(rawNum);
    const name = cleanProductName(leadingMult[3]);
    if (name && num !== null && num <= 999) {
      return {
        rowId,
        text: name,
        qty: roundCents(num),
        unit: '',
        needsReview: false,
        hadCheckedMarker,
      };
    }
  }

  // 4) Cantidad + unidad al principio: «1,5 kg de patatas», «2 paquetes de arroz», «500g pasta»
  const leadingQtyUnit = cleaned.match(LEADING_QTY_UNIT_RE);
  if (leadingQtyUnit) {
    const num = parseNumberEs(leadingQtyUnit[1]);
    const mappedUnit = mapRawUnit(leadingQtyUnit[2]);
    const name = cleanProductName(leadingQtyUnit[3]);
    if (name && mappedUnit && num !== null) {
      if (num > 999) {
        return {
          rowId,
          text: cleaned.slice(0, MAX_LENGTHS.shoppingText),
          qty: 1,
          unit: '',
          needsReview: true,
          reviewReason: 'Cantidad superior a 999; revísala.',
          hadCheckedMarker,
        };
      }
      return {
        rowId,
        text: name,
        qty: roundCents(num),
        unit: mappedUnit,
        needsReview: false,
        hadCheckedMarker,
      };
    }
  }

  // 5) Cantidad + unidad al final: «patatas 1,5 kg», «arroz 2 paquetes»
  const trailingQtyUnit = cleaned.match(TRAILING_QTY_UNIT_RE);
  if (trailingQtyUnit) {
    const name = cleanProductName(trailingQtyUnit[1]);
    const num = parseNumberEs(trailingQtyUnit[2]);
    const mappedUnit = mapRawUnit(trailingQtyUnit[3]);
    if (name && mappedUnit && num !== null && num <= 999) {
      return {
        rowId,
        text: name,
        qty: roundCents(num),
        unit: mappedUnit,
        needsReview: false,
        hadCheckedMarker,
      };
    }
  }

  // 6) Cantidad suelta al principio: «12 huevos», «3 aguacates»
  //    Protegemos nombres propios que empiezan por número («4 quesos», «0% grasa», «100% integral»)
  if (!LEADING_NUMBER_PRODUCT_RE.test(cleaned)) {
    const leadingBareQty = cleaned.match(LEADING_BARE_QTY_RE);
    if (leadingBareQty) {
      const num = parseNumberEs(leadingBareQty[1]);
      const rest = leadingBareQty[2].trim();
      const name = cleanProductName(rest);
      // Evitar convertir en cantidad un «2 de abril» o similar si empieza por preposición
      if (name && !/^(?:de|en|por|para|con|sin)\b/i.test(rest) && num !== null) {
        if (num > 999) {
          return {
            rowId,
            text: cleaned.slice(0, MAX_LENGTHS.shoppingText),
            qty: 1,
            unit: '',
            needsReview: true,
            reviewReason: 'Cantidad superior a 999; revísala.',
            hadCheckedMarker,
          };
        }
        return {
          rowId,
          text: name,
          qty: roundCents(num),
          unit: '',
          needsReview: false,
          hadCheckedMarker,
        };
      }
    }
  }

  // 7) Producto simple sin cantidad explícita («detergente», «jamón y queso»)
  return {
    rowId,
    text: cleaned.slice(0, MAX_LENGTHS.shoppingText),
    qty: 1,
    unit: '',
    needsReview: false,
    hadCheckedMarker,
  };
}

/**
 * Interpreta localmente una lista pegada desde Notas del iPhone, Google Keep o texto plano.
 * Nunca marca artículos como comprados ni inventa unidades, marcas o formatos.
 */
export function parsePastedShoppingList(rawText: string): ParsePastedShoppingListResult {
  const lines = String(rawText ?? '').split(/\r?\n/);
  const items: ParsedPastedShoppingItem[] = [];
  let hadCheckedMarkers = false;
  let truncatedCount = 0;
  let seq = 0;

  for (const rawLine of lines) {
    const { cleaned, hadCheckedMarker } = stripLeadingListMarkers(rawLine);
    if (hadCheckedMarker) hadCheckedMarkers = true;
    if (!cleaned) continue;

    const fragments = splitLineByUnambiguousCommas(cleaned);
    for (const frag of fragments) {
      if (items.length >= MAX_PASTED_SHOPPING_ROWS) {
        truncatedCount += 1;
        continue;
      }
      seq += 1;
      const parsed = parseSingleFragment(frag, `paste_${seq}`, hadCheckedMarker);
      if (parsed) {
        items.push(parsed);
      }
    }
  }

  return {
    items,
    hadCheckedMarkers,
    truncatedCount,
  };
}

/**
 * Planifica de forma pura y determinista la inserción masiva de filas revisadas,
 * reutilizando exactamente los criterios de «Mis listas»:
 * - Por defecto ('missing_only'): añade solo los que faltan (no duplica pendientes ni mezcla unidades).
 * - Elección expresa ('sum_quantities'): suma solo con variante/formato y unidad compatibles;
 *   si la unidad es distinta, lo añade aparte.
 * - Respeta filas ya confirmadas (`committed: true`) para permitir reintentos tras fallo parcial
 *   sin repetir nunca filas ya guardadas.
 */
export function planPastedShoppingImport(params: {
  rows: readonly PastedShoppingDraftRow[];
  livePendingItems: readonly ShoppingItem[];
  mode?: ShoppingTemplateApplyMode;
  sectionOverrides?: ReadonlyMap<string, ShoppingSection>;
}): PastedShoppingImportPlan {
  const mode: ShoppingTemplateApplyMode = params.mode ?? 'missing_only';
  const workingPending: ShoppingItem[] = params.livePendingItems
    .filter((i) => !i.done)
    .map((i) => ({ ...i }));

  const rowPlans: Record<string, PastedRowPlanDetail> = {};
  const toCreate: ShoppingBulkCreateOp[] = [];
  const updatesById = new Map<string, ShoppingBulkUpdateOp>();
  const catalogByKey = new Map<string, ShoppingBulkCatalogRememberOp>();

  let alreadyInListCount = 0;
  let alreadyInListIncompatibleUnitCount = 0;
  let separateUnitCount = 0;
  let committedCount = 0;
  let virtualIdx = 0;

  const rememberForCatalog = (item: {
    text: string;
    unit?: string;
    catalogId?: string;
    brand?: string;
    format?: string;
    section?: ShoppingSection;
    sourceType?: ShoppingSourceType;
  }) => {
    const cleanText = item.text.trim().slice(0, MAX_LENGTHS.shoppingText);
    if (!cleanText) return;
    const cleanCatalogId = String(item.catalogId ?? '').trim().slice(0, MAX_LENGTHS.shoppingCatalogId);
    const cleanBrand = String(item.brand ?? '').trim().slice(0, MAX_LENGTHS.shoppingBrand);
    const cleanFormat = String(item.format ?? '').trim().slice(0, MAX_LENGTHS.shoppingFormat);
    const cleanUnit = normalizeShoppingUnit(item.unit);
    const cleanSection = normalizeShoppingSection(item.section);
    const cleanSourceType =
      normalizeShoppingSourceType(item.sourceType) ?? (cleanCatalogId ? 'mercadona' : 'custom');

    const catalogKey = buildShoppingCatalogId(cleanText, {
      catalogId: cleanCatalogId,
      brand: cleanBrand,
      format: cleanFormat,
    });
    if (!catalogByKey.has(catalogKey)) {
      catalogByKey.set(catalogKey, {
        catalogKey,
        text: cleanText,
        ...(cleanUnit ? { defaultUnit: cleanUnit } : {}),
        ...(cleanCatalogId ? { catalogId: cleanCatalogId } : {}),
        ...(cleanBrand ? { brand: cleanBrand } : {}),
        ...(cleanFormat ? { format: cleanFormat } : {}),
        ...(cleanSection ? { section: cleanSection } : {}),
        sourceType: cleanSourceType,
      });
    }
  };

  for (const row of params.rows) {
    if (row.committed) {
      committedCount += 1;
      rowPlans[row.rowId] = { rowId: row.rowId, status: 'committed' };
      continue;
    }

    if (!row.included) {
      rowPlans[row.rowId] = { rowId: row.rowId, status: 'excluded' };
      continue;
    }

    const cleanText = String(row.text ?? '').trim().slice(0, MAX_LENGTHS.shoppingText);
    const rawQty = Number(row.qty);
    if (!cleanText || !Number.isFinite(rawQty) || rawQty <= 0 || rawQty > 999) {
      rowPlans[row.rowId] = { rowId: row.rowId, status: 'invalid' };
      continue;
    }

    const qty = roundCents(Math.max(0.01, Math.min(999, rawQty)));
    const unit = normalizeShoppingUnit(row.unit);
    const catalogId = String(row.catalogId ?? '').trim().slice(0, MAX_LENGTHS.shoppingCatalogId);
    const brand = String(row.brand ?? '').trim().slice(0, MAX_LENGTHS.shoppingBrand);
    const format = String(row.format ?? '').trim().slice(0, MAX_LENGTHS.shoppingFormat);
    const sourceType: ShoppingSourceType =
      normalizeShoppingSourceType(row.sourceType) ?? (catalogId ? 'mercadona' : 'custom');
    const effectiveSection = resolveEffectiveShoppingSection(
      {
        text: cleanText,
        catalogId: catalogId || undefined,
        brand: brand || undefined,
        format: format || undefined,
        section: normalizeShoppingSection(row.section) ?? inferShoppingSection(cleanText),
      },
      params.sectionOverrides
    );

    const match = findPendingDuplicateMatch(cleanText, unit, workingPending, {
      format: format || undefined,
    });

    if (mode === 'missing_only') {
      if (match.exactSameUnitMatch) {
        alreadyInListCount += 1;
        rowPlans[row.rowId] = {
          rowId: row.rowId,
          status: 'already_in_list',
          existingQty: match.exactSameUnitMatch.qty,
          existingUnit: match.exactSameUnitMatch.unit || '',
        };
        continue;
      }
      if (match.differentUnitMatch) {
        alreadyInListCount += 1;
        alreadyInListIncompatibleUnitCount += 1;
        rowPlans[row.rowId] = {
          rowId: row.rowId,
          status: 'already_in_list',
          existingQty: match.differentUnitMatch.qty,
          existingUnit: match.differentUnitMatch.unit || '',
        };
        continue;
      }

      const op: ShoppingBulkCreateOp = {
        opId: row.rowId,
        rowIds: [row.rowId],
        text: cleanText,
        qty,
        ...(unit ? { unit } : {}),
        ...(catalogId ? { catalogId } : {}),
        ...(brand ? { brand } : {}),
        ...(format ? { format } : {}),
        section: effectiveSection,
        sourceType,
      };
      toCreate.push(op);
      rememberForCatalog(op);
      virtualIdx += 1;
      workingPending.push({
        id: `__virtual_${virtualIdx}`,
        text: op.text,
        qty: op.qty,
        ...(op.unit ? { unit: op.unit } : {}),
        done: false,
        ...(op.catalogId ? { catalogId: op.catalogId } : {}),
        ...(op.brand ? { brand: op.brand } : {}),
        ...(op.format ? { format: op.format } : {}),
        section: op.section,
        sourceType: op.sourceType,
        addedBy: '',
        createdAt: '',
        updatedAt: '',
      });
      rowPlans[row.rowId] = { rowId: row.rowId, status: 'create', nextQty: qty };
      continue;
    }

    // mode === 'sum_quantities'
    if (match.exactSameUnitMatch) {
      const existing = match.exactSameUnitMatch;
      const nextQty = roundCents(Math.min(999, existing.qty + qty));
      const prevQty = existing.qty;
      existing.qty = nextQty;

      if (existing.id.startsWith('__virtual_')) {
        const createdTarget = toCreate.find(
          (c) =>
            normalizeShoppingText(c.text) === normalizeShoppingText(existing.text) &&
            normalizeShoppingText(normalizeShoppingUnit(c.unit)) ===
              normalizeShoppingText(normalizeShoppingUnit(existing.unit)) &&
            normalizeShoppingText(c.format || '') === normalizeShoppingText(existing.format || '')
        );
        if (createdTarget) {
          createdTarget.qty = nextQty;
          createdTarget.rowIds.push(row.rowId);
        }
        rowPlans[row.rowId] = {
          rowId: row.rowId,
          status: 'sum_existing',
          existingQty: prevQty,
          existingUnit: existing.unit || '',
          nextQty,
        };
      } else {
        const prevUpd = updatesById.get(existing.id);
        const mergedRowIds = prevUpd ? [...prevUpd.rowIds, row.rowId] : [row.rowId];
        const updOp: ShoppingBulkUpdateOp = {
          opId: prevUpd ? prevUpd.opId : `upd_${existing.id}`,
          rowIds: mergedRowIds,
          id: existing.id,
          text: existing.text,
          qty: nextQty,
          ...(existing.unit ? { unit: existing.unit } : {}),
          done: false,
          ...(existing.catalogId ? { catalogId: existing.catalogId } : {}),
          ...(existing.brand ? { brand: existing.brand } : {}),
          ...(existing.format ? { format: existing.format } : {}),
          section: resolveEffectiveShoppingSection(existing, params.sectionOverrides),
          ...(existing.sourceType ? { sourceType: existing.sourceType } : {}),
        };
        updatesById.set(existing.id, updOp);
        rememberForCatalog({
          text: existing.text,
          unit: existing.unit || unit,
          catalogId: existing.catalogId || catalogId || undefined,
          brand: existing.brand || brand || undefined,
          format: existing.format || format || undefined,
          section: updOp.section,
          sourceType: existing.sourceType ?? sourceType,
        });
        rowPlans[row.rowId] = {
          rowId: row.rowId,
          status: 'sum_existing',
          existingQty: prevQty,
          existingUnit: existing.unit || '',
          nextQty,
        };
      }
      continue;
    }

    const isSeparateUnit = Boolean(match.differentUnitMatch);
    if (isSeparateUnit) {
      separateUnitCount += 1;
    }

    const op: ShoppingBulkCreateOp = {
      opId: row.rowId,
      rowIds: [row.rowId],
      text: cleanText,
      qty,
      ...(unit ? { unit } : {}),
      ...(catalogId ? { catalogId } : {}),
      ...(brand ? { brand } : {}),
      ...(format ? { format } : {}),
      section: effectiveSection,
      sourceType,
    };
    toCreate.push(op);
    rememberForCatalog(op);
    virtualIdx += 1;
    workingPending.push({
      id: `__virtual_${virtualIdx}`,
      text: op.text,
      qty: op.qty,
      ...(op.unit ? { unit: op.unit } : {}),
      done: false,
      ...(op.catalogId ? { catalogId: op.catalogId } : {}),
      ...(op.brand ? { brand: op.brand } : {}),
      ...(op.format ? { format: op.format } : {}),
      section: op.section,
      sourceType: op.sourceType,
      addedBy: '',
      createdAt: '',
      updatedAt: '',
    });
    rowPlans[row.rowId] = {
      rowId: row.rowId,
      status: isSeparateUnit ? 'create_separate_unit' : 'create',
      existingQty: match.differentUnitMatch?.qty,
      existingUnit: match.differentUnitMatch?.unit || '',
      nextQty: qty,
    };
  }

  const toUpdate = Array.from(updatesById.values());
  const toAddCount = toCreate.length;
  const toUpdateCount = toUpdate.length;

  return {
    rowPlans,
    toCreate,
    toUpdate,
    catalogToRemember: Array.from(catalogByKey.values()),
    toAddCount,
    toUpdateCount,
    alreadyInListCount,
    alreadyInListIncompatibleUnitCount,
    separateUnitCount,
    committedCount,
    pendingActionCount: toAddCount + toUpdateCount,
  };
}
