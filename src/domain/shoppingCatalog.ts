import {
  MAX_LENGTHS,
  SHOPPING_SECTIONS,
  type ShoppingCatalogItem,
  type ShoppingItem,
  type ShoppingSection,
  type ShoppingSectionOverride,
  type ShoppingSourceType,
} from '../types/nido';

export { SHOPPING_SECTIONS };

export const SHOPPING_UNITS = [
  { value: '', label: 'Sin unidad' },
  { value: 'ud', label: 'ud' },
  { value: 'kg', label: 'kg' },
  { value: 'g', label: 'g' },
  { value: 'L', label: 'L' },
  { value: 'ml', label: 'ml' },
  { value: 'paq', label: 'paq' },
  { value: 'caja', label: 'caja' },
  { value: 'botella', label: 'botella' },
  { value: 'lata', label: 'lata' },
  { value: 'docena', label: 'docena' },
] as const;

export interface StaticMercadonaCatalogEntry {
  id: string;
  name: string;
  brand?: string;
  variant?: string;
  format?: string;
  section: ShoppingSection;
  defaultUnit?: string;
  sourceRef: string;
  source: string;
  addedAt: string;
  excludedFromSuggestions?: boolean;
}

export interface PreindexedMercadonaEntry extends StaticMercadonaCatalogEntry {
  normName: string;
  normBrand: string;
  normVariant: string;
  normFormat: string;
  searchNormName: string;
  searchNormBrand: string;
  searchText: string;
  searchWords: string[];
  nameWords: string[];
}

export interface GenericStapleEntry {
  id: string;
  name: string;
  defaultUnit: string;
  section: ShoppingSection;
}

export interface ShoppingSuggestion {
  key: string;
  text: string;
  defaultUnit: string;
  source: 'hogar' | 'mercadona' | 'generico';
  sourceType: ShoppingSourceType;
  catalogId?: string;
  brand?: string;
  variant?: string;
  format?: string;
  section: ShoppingSection;
  defaultSection?: ShoppingSection;
  productKey?: string;
  hasSectionOverride?: boolean;
  favorite?: boolean;
  usageCount?: number;
  lastUsedAt?: string;
}

export interface PaginatedShoppingSuggestions {
  items: ShoppingSuggestion[];
  totalCount: number;
  hasMore: boolean;
}

const SECTION_SET = new Set<string>(SHOPPING_SECTIONS);
const SOURCE_TYPE_SET = new Set<string>(['mercadona', 'custom', 'generic']);

export function normalizeShoppingText(value: string): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const FORMAT_UNIT_ALIAS_MAP: Record<string, string> = {
  l: 'l',
  lt: 'l',
  lts: 'l',
  litro: 'l',
  litros: 'l',
  ml: 'ml',
  cl: 'cl',
  kg: 'kg',
  kgs: 'kg',
  kilo: 'kg',
  kilos: 'kg',
  g: 'g',
  gr: 'g',
  grs: 'g',
  gramo: 'g',
  gramos: 'g',
  ud: 'ud',
  uds: 'ud',
  unidad: 'ud',
  unidades: 'ud',
};

function canonicalNumericString(rawNum: string): string {
  const num = Number(rawNum);
  if (!Number.isFinite(num)) return rawNum;
  return String(num);
}

/**
 * Normalización orientada a búsqueda (no altera IDs ni deduplicación exacta):
 * - Ignora mayúsculas, tildes y puntuación menor.
 * - Conserva decimales («1,5» -> «1.5») y porcentajes («0%»).
 * - Aplica equivalencias sencillas de formato («1 L» <-> «1l», «500 g» <-> «500g»,
 *   «1,5 litros» <-> «1.5l», «6 x 1 L» -> «6x1l 1l»).
 */
export function normalizeShoppingSearchText(value: string): string {
  const base = normalizeShoppingText(value)
    // Conservar coma decimal entre dígitos
    .replace(/(\d),(\d)/g, '$1.$2')
    // Separar signos de puntuación menores
    .replace(/[^a-z0-9.%]+/g, ' ')
    // Eliminar puntos sueltos que no sean decimales
    .replace(/(^|\s)\.+|\.+(\s|$)/g, ' ')
    .replace(/\.{2,}/g, ' ')
    // Compactar «6 x 1 L» / «6x33 cl» conservando también el formato unitario «1l» / «33cl»
    .replace(
      /\b(\d+)\s*[x]\s*(\d+(?:\.\d+)?)\s*(litros?|lts?|l|ml|cl|kilos?|kgs?|kg|gramos?|grs?|gr|g|unidades|unidad|uds?|ud)\b/g,
      (_m, count: string, qty: string, unit: string) => {
        const mapped = FORMAT_UNIT_ALIAS_MAP[unit] || unit;
        const cleanQty = canonicalNumericString(qty);
        return `${count}x${cleanQty}${mapped} ${cleanQty}${mapped}`;
      }
    )
    // Unificar «1 L», «1l», «1,5 litros», «500 g», «250 ml», «12 ud»
    .replace(
      /\b(\d+(?:\.\d+)?)\s*(litros?|lts?|l|ml|cl|kilos?|kgs?|kg|gramos?|grs?|gr|g|unidades|unidad|uds?|ud)\b/g,
      (_m, qty: string, unit: string) => {
        const mapped = FORMAT_UNIT_ALIAS_MAP[unit] || unit;
        return `${canonicalNumericString(qty)}${mapped}`;
      }
    )
    .replace(/\s+/g, ' ')
    .trim();

  return base;
}

export function tokenizeShoppingSearch(value: string): string[] {
  const norm = normalizeShoppingSearchText(value);
  return norm ? norm.split(' ').filter(Boolean) : [];
}

export function isCustomHouseholdCatalogItem(item: Pick<ShoppingCatalogItem, 'catalogId' | 'sourceType'>): boolean {
  const src = normalizeShoppingSourceType(item.sourceType);
  if (src === 'custom') return true;
  if (src === 'mercadona' || src === 'generic') return false;
  return !String(item.catalogId ?? '').trim();
}

export function normalizeShoppingUnit(unit?: string | null): string {
  return String(unit ?? '')
    .trim()
    .slice(0, MAX_LENGTHS.shoppingUnit);
}

export function normalizeShoppingSection(section?: string | null): ShoppingSection | undefined {
  const clean = String(section ?? '').trim();
  return SECTION_SET.has(clean) ? (clean as ShoppingSection) : undefined;
}

export function normalizeShoppingSourceType(
  sourceType?: string | null
): ShoppingSourceType | undefined {
  const clean = String(sourceType ?? '').trim();
  return SOURCE_TYPE_SET.has(clean) ? (clean as ShoppingSourceType) : undefined;
}

export function formatShoppingQtyUnit(qty: number, unit?: string): string {
  const num = Number.isFinite(qty) && qty > 0 ? qty : 1;
  const formattedQty = Number.isInteger(num)
    ? String(num)
    : num.toLocaleString('es-ES', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  const cleanUnit = normalizeShoppingUnit(unit);
  return cleanUnit ? `${formattedQty} ${cleanUnit}` : formattedQty;
}

export function buildShoppingCatalogId(
  text: string,
  options?: { catalogId?: string; brand?: string; format?: string }
): string {
  const normText = normalizeShoppingText(text);
  const normCatalogId = normalizeShoppingText(options?.catalogId || '');
  const normBrand = normalizeShoppingText(options?.brand || '');
  const normFormat = normalizeShoppingText(options?.format || '');
  const key = normCatalogId
    ? `${normText}|${normCatalogId}`
    : normBrand || normFormat
      ? `${normText}|${normBrand}|${normFormat}`
      : normText;

  const slug = normText
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 28);
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const suffix = (hash >>> 0).toString(36);
  return `prod_${slug || 'item'}_${suffix}`.slice(0, 48);
}

export function resolveShoppingProductKey(item: {
  catalogId?: string;
  text: string;
  brand?: string;
  format?: string;
}): string {
  const rawCatalogId = String(item.catalogId ?? '').trim();
  if (rawCatalogId && /^[a-zA-Z0-9_-]{2,64}$/.test(rawCatalogId)) {
    return rawCatalogId;
  }
  return buildShoppingCatalogId(item.text, {
    brand: item.brand,
    format: item.format,
  });
}

export function buildSectionOverridesMap(
  overrides: readonly ShoppingSectionOverride[] = []
): Map<string, ShoppingSection> {
  const map = new Map<string, ShoppingSection>();
  for (const ov of overrides) {
    const key = String(ov.productKey || ov.id || '').trim();
    const sec = normalizeShoppingSection(ov.section);
    if (key && sec) {
      map.set(key, sec);
    }
  }
  return map;
}

export function resolveEffectiveShoppingSection(
  item: {
    text: string;
    catalogId?: string;
    brand?: string;
    format?: string;
    section?: ShoppingSection | string;
  },
  overridesMap?: ReadonlyMap<string, ShoppingSection>
): ShoppingSection {
  if (overridesMap && overridesMap.size > 0) {
    const key = resolveShoppingProductKey(item);
    const override = overridesMap.get(key);
    if (override) return override;
  }
  return normalizeShoppingSection(item.section) ?? inferShoppingSection(item.text);
}

export function inferShoppingSection(text: string): ShoppingSection {
  const norm = normalizeShoppingText(text);
  if (!norm) return 'Sin clasificar';

  if (/\b(pienso|mascota|mascotas|perro|perros|gato|gatos|arena para gato|panal|panales|bebe|potito|potitos|papilla|papillas|chupete|biberon)\b/.test(norm)) {
    return 'Bebé y mascotas';
  }
  if (/\b(papel higienico|papel cocina|papel de cocina|servilleta|servilletas|bolsa basura|bolsas de basura|detergente|suavizante|lavavajillas|lejia|fregasuelos|limpiacristales|estropajo|bayeta|papel aluminio|papel de aluminio|film transparente|ambientador|quitagrasas|antical|desatascador|insecticida|limpiador)\b/.test(norm)) {
    return 'Limpieza y hogar';
  }
  if (/\b(gel de ducha|gel bano|champu|acondicionador|mascarilla capilar|desodorante|pasta de dientes|dentifrico|cepillo dental|cepillo de dientes|colutorio|compresa|compresas|tampon|tampones|protector solar|crema hidratante|crema facial|crema corporal|toallita|toallitas|algodon|afeitar|hilo dental|colonia|perfume|maquillaje|jabon de manos|esponja)\b/.test(norm)) {
    return 'Cuidado personal e higiene';
  }
  if (/\b(congelad[oa]s?|ultracongelad[oa]s?|helado|helados|polo|polos|sorbete|tarrina helado|edamame|gyoza|gyozas|hielo|cubitos de hielo|croquetas congeladas)\b/.test(norm)) {
    return 'Congelados';
  }
  if (/\b(gazpacho|salmorejo|hummus|guacamole|ensaladilla|tortilla de patata|tortilla espanola|pizza fresca|lasana|canelones|plato preparado|empanadilla|empanada|sushi|poke|wrap|sandwich|bocadillo|tabule|crema refrigerada)\b/.test(norm)) {
    return 'Platos preparados y refrigerados';
  }
  if (/\b(leche|yogur|yogurt|kefir|queso|quesos|mozzarella|burrata|ricotta|mascarpone|parmesano|cheddar|gouda|emmental|brie|camembert|manchego|roquefort|entrepinares|mantequilla|margarina|nata|requeson|cuajada|flan|natillas|arroz con leche|petit suisse|bebida de avena|bebida de soja|bebida de almendra|bebida vegetal)\b/.test(norm)) {
    return 'Lácteos, quesos y bebidas vegetales';
  }
  if (/\b(huevo|huevos|clara de huevo|claras de huevo|yema|pollo|pavo|cerdo|ternera|vacuno|cordero|conejo|jamon|lomo|lacon|beicon|bacon|panceta|hamburguesa|salchicha|salchichas|carne|chorizo|fuet|salchichon|mortadela|salami|pate|foie|morcilla|butifarra|espinazo|carcasa|alitas|muslo|pechuga|solomillo|chuleta|costilla|entrecot|secreto|presa iberica)\b/.test(norm) &&
      !/\b(caldo|patatas? fritas?|chips|sabor jamon|aroma|vegano|vegetal)\b/.test(norm)) {
    return 'Carne, charcutería y huevos';
  }
  if (/\b(salmon|merluza|bacalao|lubina|dorada|emperador|pez espada|rape|lenguado|rodaballo|trucha|boqueron|boquerones|sardina|sardinas|caballa|jurel|bonito|atun fresco|langostino|langostinos|gamba|gambas|gambon|mejillon|mejillones|almeja|almejas|berberecho|pulpo|sepia|calamar|calamares|chipiron|chipirones|pescado|marisco|surimi|gulas|anguriñas|cangrejo)\b/.test(norm) &&
      !/\b(lata|conserva|en aceite|al natural|escabeche|tomate)\b/.test(norm)) {
    return 'Pescado y marisco';
  }
  if (/\b(pan|barra de pan|pan de molde|pan integral|pan rustico|baguette|chapata|croissant|magdalena|magdalenas|brioche|hojaldre|masa de pizza|picos|regañas|biscote|biscotes|tostada|tostadas|rosquilla|ensaimada|napolitana|sobao|sobaos|bizcocho|palmera|donut|berlina|muffin|tortita|tortitas|tortilla de trigo|fajita|fajitas)\b/.test(norm) &&
      !/\b(panal|panales|panceta|pantalon)\b/.test(norm)) {
    return 'Panadería y bollería';
  }
  if (/\b(platano|platanos|banana|manzana|manzanas|naranja|naranjas|mandarina|mandarinas|clementina|limon|limones|lima|pera|peras|fresa|fresas|freson|frambuesa|arandano|arandanos|mora|moras|cereza|cerezas|uva|uvas|melon|sandia|pina|mango|papaya|kiwi|aguacate|aguacates|melocoton|nectarina|albaricoque|ciruela|higo|granada|caqui|chirimoya|tomate|tomates|patata|patatas|boniato|cebolla|cebollas|cebolleta|puerro|ajo|ajos|zanahoria|zanahorias|calabacin|calabaza|berenjena|pimiento|pimientos|pepino|lechuga|escarola|canonigos|rucula|espinaca|espinacas|acelga|champinon|champinones|seta|setas|brocoli|coliflor|repollo|col|lombarda|judia verde|guisante fresco|esparrago|alcachofa|apio|rabano|remolacha|jengibre|fruta|verdura|ensalada bolsa)\b/.test(norm) &&
      !/\b(frito|triturado|zumo|nectar|mermelada|confitura|galleta|galletas|yogur|helado|caramelo|chicle|infusion|te|refresco|sabor|aroma|aderezo|salsa|vinagre|aceite|patatas fritas|chips|snack|compota|conserva|almibar|deshidratad[oa]|lata)\b/.test(norm)) {
    return 'Fruta y verdura';
  }
  if (/\b(agua|agua mineral|refresco|cola|coca cola|pepsi|fanta|sprite|tonica|gaseosa|casera|cerveza|clara|vino|cava|champan|vermut|sidra|sangria|tinto de verano|ginebra|ron|vodka|whisky|licor|kombucha|horchata|zumo|nectar|batido|bebida energetica|isotonica|aquarius|nestea|fuze tea|te frio)\b/.test(norm)) {
    return 'Bebidas';
  }
  if (/\b(cafe|descafeinado|capsulas cafe|cacao|colacao|nesquik|infusion|infusiones|manzanilla|tila|poleo|te|te verde|te negro|te rojo|chai|matcha|cereales|avena|copos de avena|muesli|granola|galleta|galletas|mermelada|confitura|miel|crema de cacahuete|crema de cacao|nocilla|nutella|azucar|edulcorante|sacarina|stevia|chocolate|bombones|turron|caramelo|caramelos|chicle|gominola|golosina|barrita)\b/.test(norm)) {
    return 'Desayuno, café y dulces';
  }
  if (/\b(arroz|pasta|espagueti|espaguetis|macarron|macarrones|tallarin|tallarines|fideo|fideos|fusilli|penne|cuscus|quinoa|garbanzo|garbanzos|lenteja|lentejas|alubia|alubias|judias|atun en lata|atun claro|sardinilla|sardinillas|caballa lata|mejillon escabeche|conserva|conservas|tomate frito|tomate triturado|maiz dulce|aceituna|aceitunas|pepinillo|encurtido|aceite|aceite de oliva|aceite girasol|vinagre|sal|pimienta|especia|especias|oregano|comino|pimenton|curry|harina|levadura|pan rallado|caldo|sopa|crema de verduras|mayonesa|ketchup|mostaza|salsa|soja|aderezo|nuez|nueces|almendra|almendras|avellana|pistacho|anacardo|cacahuete|pipas|frutos secos|patatas fritas|chips|nachos|palomitas|snack|maiz frito)\b/.test(norm)) {
    return 'Despensa, arroz, pasta y conservas';
  }
  return 'Sin clasificar';
}

export function groupShoppingItemsBySection(
  items: ShoppingItem[],
  sectionOverrides?: ReadonlyMap<string, ShoppingSection>
): Array<{ section: ShoppingSection; items: ShoppingItem[] }> {
  const buckets = new Map<ShoppingSection, ShoppingItem[]>();
  for (const sec of SHOPPING_SECTIONS) {
    buckets.set(sec, []);
  }
  for (const item of items) {
    const sec = resolveEffectiveShoppingSection(item, sectionOverrides);
    buckets.get(sec)!.push(item);
  }
  return SHOPPING_SECTIONS.map((section) => ({
    section,
    items: buckets.get(section) ?? [],
  })).filter((g) => g.items.length > 0);
}

/**
 * Básicos genéricos a granel o sin marca (nunca se etiquetan como "Mercadona").
 * Sirven tanto de apoyo cuando el usuario busca genéricos ("Plátanos", "Barra de pan")
 * como de respaldo si todavía no se ha descargado el catálogo de Mercadona offline.
 */
export const GENERIC_STAPLES_CATALOG: readonly GenericStapleEntry[] = [
  { id: 'gen_platanos', name: 'Plátanos', defaultUnit: 'kg', section: 'Fruta y verdura' },
  { id: 'gen_manzanas', name: 'Manzanas', defaultUnit: 'kg', section: 'Fruta y verdura' },
  { id: 'gen_naranjas', name: 'Naranjas', defaultUnit: 'kg', section: 'Fruta y verdura' },
  { id: 'gen_mandarinas', name: 'Mandarinas', defaultUnit: 'kg', section: 'Fruta y verdura' },
  { id: 'gen_limones', name: 'Limones', defaultUnit: 'kg', section: 'Fruta y verdura' },
  { id: 'gen_peras', name: 'Peras', defaultUnit: 'kg', section: 'Fruta y verdura' },
  { id: 'gen_fresas', name: 'Fresas', defaultUnit: 'caja', section: 'Fruta y verdura' },
  { id: 'gen_aguacates', name: 'Aguacates', defaultUnit: 'ud', section: 'Fruta y verdura' },
  { id: 'gen_tomates', name: 'Tomates', defaultUnit: 'kg', section: 'Fruta y verdura' },
  { id: 'gen_tomates_cherry', name: 'Tomates cherry', defaultUnit: 'caja', section: 'Fruta y verdura' },
  { id: 'gen_patatas', name: 'Patatas', defaultUnit: 'kg', section: 'Fruta y verdura' },
  { id: 'gen_cebollas', name: 'Cebollas', defaultUnit: 'kg', section: 'Fruta y verdura' },
  { id: 'gen_ajos', name: 'Ajos', defaultUnit: 'paq', section: 'Fruta y verdura' },
  { id: 'gen_zanahorias', name: 'Zanahorias', defaultUnit: 'kg', section: 'Fruta y verdura' },
  { id: 'gen_calabacin', name: 'Calabacín', defaultUnit: 'kg', section: 'Fruta y verdura' },
  { id: 'gen_berenjena', name: 'Berenjena', defaultUnit: 'ud', section: 'Fruta y verdura' },
  { id: 'gen_pimiento_rojo', name: 'Pimiento rojo', defaultUnit: 'ud', section: 'Fruta y verdura' },
  { id: 'gen_pimiento_verde', name: 'Pimiento verde', defaultUnit: 'ud', section: 'Fruta y verdura' },
  { id: 'gen_pepino', name: 'Pepino', defaultUnit: 'ud', section: 'Fruta y verdura' },
  { id: 'gen_lechuga', name: 'Lechuga iceberg', defaultUnit: 'ud', section: 'Fruta y verdura' },
  { id: 'gen_espinacas', name: 'Espinacas frescas', defaultUnit: 'paq', section: 'Fruta y verdura' },
  { id: 'gen_champinones', name: 'Champiñones', defaultUnit: 'caja', section: 'Fruta y verdura' },
  { id: 'gen_pechuga_pollo', name: 'Pechuga de pollo', defaultUnit: 'kg', section: 'Carne, charcutería y huevos' },
  { id: 'gen_contramuslos_pollo', name: 'Contramuslos de pollo', defaultUnit: 'kg', section: 'Carne, charcutería y huevos' },
  { id: 'gen_carne_picada', name: 'Carne picada mixta', defaultUnit: 'paq', section: 'Carne, charcutería y huevos' },
  { id: 'gen_filetes_ternera', name: 'Filetes de ternera', defaultUnit: 'kg', section: 'Carne, charcutería y huevos' },
  { id: 'gen_salmon_fresco', name: 'Salmón fresco', defaultUnit: 'paq', section: 'Pescado y marisco' },
  { id: 'gen_merluza_fresca', name: 'Filetes de merluza', defaultUnit: 'paq', section: 'Pescado y marisco' },
  { id: 'gen_huevos_l', name: 'Huevos L', defaultUnit: 'docena', section: 'Carne, charcutería y huevos' },
  { id: 'gen_barra_pan', name: 'Barra de pan', defaultUnit: 'ud', section: 'Panadería y bollería' },
  { id: 'gen_pan_rustico', name: 'Pan rústico', defaultUnit: 'ud', section: 'Panadería y bollería' },
  { id: 'gen_hielo', name: 'Hielo en cubitos', defaultUnit: 'paq', section: 'Congelados' },
];

export function preindexMercadonaCatalog(
  entries: readonly StaticMercadonaCatalogEntry[]
): PreindexedMercadonaEntry[] {
  return entries.map((entry) => {
    const normName = normalizeShoppingText(entry.name);
    const normBrand = normalizeShoppingText(entry.brand || '');
    const normVariant = normalizeShoppingText(entry.variant || '');
    const normFormat = normalizeShoppingText(entry.format || '');
    const searchNormName = normalizeShoppingSearchText(entry.name);
    const searchNormBrand = normalizeShoppingSearchText(entry.brand || '');
    const searchNormVariant = normalizeShoppingSearchText(entry.variant || '');
    const searchNormFormat = normalizeShoppingSearchText(entry.format || '');
    const searchText = [searchNormName, searchNormBrand, searchNormVariant, searchNormFormat]
      .filter(Boolean)
      .join(' ');
    const nameWords = searchNormName ? searchNormName.split(' ').filter(Boolean) : [];
    const searchWords = searchText ? searchText.split(' ').filter(Boolean) : [];
    return {
      ...entry,
      normName,
      normBrand,
      normVariant,
      normFormat,
      searchNormName,
      searchNormBrand,
      searchText,
      searchWords,
      nameWords,
    };
  });
}

function isPreindexed(
  entry: StaticMercadonaCatalogEntry | PreindexedMercadonaEntry
): entry is PreindexedMercadonaEntry {
  return (
    'searchText' in entry &&
    'searchNormName' in entry &&
    Array.isArray(entry.searchWords)
  );
}

const POLARITY_ATTR_PATTERNS: ReadonlyArray<{ key: string; re: RegExp }> = [
  { key: 'azucar', re: /^azucar/ },
  { key: 'lactosa', re: /^lactos/ },
  { key: 'gluten', re: /^gluten/ },
  { key: 'sal', re: /^sal$/ },
  { key: 'hueso', re: /^hueso/ },
  { key: 'alcohol', re: /^alcohol/ },
  { key: 'cafeina', re: /^cafein/ },
  { key: 'gas', re: /^gas$/ },
  { key: 'grasa', re: /^grasa/ },
];

function matchPolarityAttr(word: string): string | null {
  for (const attr of POLARITY_ATTR_PATTERNS) {
    if (attr.re.test(word)) return attr.key;
  }
  return null;
}

interface PolarityProfile {
  sin: Set<string>;
  con: Set<string>;
}

function extractPolarityProfile(words: readonly string[]): PolarityProfile {
  const sin = new Set<string>();
  const con = new Set<string>();
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === 'sin' || w === '0%' || w === 'cero') {
      const next = words[i + 1];
      const next2 = words[i + 2];
      const attr1 = next ? matchPolarityAttr(next) : null;
      if (attr1) {
        sin.add(attr1);
      } else if (next === 'de' && next2) {
        const attr2 = matchPolarityAttr(next2);
        if (attr2) sin.add(attr2);
      }
    } else if (w === 'con') {
      const next = words[i + 1];
      const attr1 = next ? matchPolarityAttr(next) : null;
      if (attr1) {
        con.add(attr1);
      }
    } else if (w === 'azucarado' || w === 'azucarada' || w === 'azucarados' || w === 'azucaradas') {
      con.add('azucar');
    }
  }
  return { sin, con };
}

function hasPolarityConflict(
  queryProfile: PolarityProfile,
  candidateWords: readonly string[]
): boolean {
  if (queryProfile.sin.size === 0 && queryProfile.con.size === 0) return false;
  const candProfile = extractPolarityProfile(candidateWords);
  for (const attr of queryProfile.sin) {
    if (candProfile.con.has(attr) && !candProfile.sin.has(attr)) {
      return true;
    }
  }
  for (const attr of queryProfile.con) {
    if (candProfile.sin.has(attr) && !candProfile.con.has(attr)) {
      return true;
    }
  }
  return false;
}

/**
 * Distancia Damerau-Levenshtein acotada (con salida rápida si excede maxDist).
 * Tolera transposición de letras contiguas («leceh» -> «leche», «lacotsa» -> «lactosa»).
 */
function boundedDamerauLevenshtein(a: string, b: string, maxDist: number): number {
  const m = a.length;
  const n = b.length;
  if (Math.abs(m - n) > maxDist) return maxDist + 1;
  if (a === b) return 0;

  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    let rowMin = maxDist + 1;
    const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ai === b.charCodeAt(j - 1) ? 0 : 1;
      let val = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
      if (
        i > 1 &&
        j > 1 &&
        ai === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === b.charCodeAt(j - 1)
      ) {
        val = Math.min(val, dp[i - 2][j - 2] + 1);
      }
      dp[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDist) return maxDist + 1;
  }

  return dp[m][n];
}

function isFuzzyEligibleToken(tok: string): boolean {
  return tok.length >= 4 && /^[a-z]+$/.test(tok);
}

function tokenMatchesWordStrict(
  tok: string,
  word: string,
  multiTokenQuery: boolean
): 'exact' | 'prefix' | 'substring' | null {
  if (word === tok) return 'exact';
  // Palabras de polaridad («sin», «con») en consultas multipalabra deben coincidir exactamente
  if (multiTokenQuery && (tok === 'sin' || tok === 'con')) {
    return null;
  }
  if (word.startsWith(tok)) return 'prefix';
  // Evitar coincidencias ruidosas en medio de palabra con términos cortos como «té» o «sal»
  if (tok.length >= 4 && word.includes(tok)) return 'substring';
  return null;
}

function matchTokensStrict(
  searchNormQuery: string,
  tokens: readonly string[],
  queryProfile: PolarityProfile,
  searchNormName: string,
  nameWords: readonly string[],
  searchWords: readonly string[],
  searchNormBrand = ''
): { tier: number; relevanceBonus: number } | null {
  if (tokens.length === 0) return { tier: 0, relevanceBonus: 0 };
  if (hasPolarityConflict(queryProfile, searchWords)) return null;

  const multi = tokens.length > 1;
  let allExactInName = true;
  let allPrefixInName = true;
  let allPrefixInSearch = true;
  let exactWordMatches = 0;

  for (const tok of tokens) {
    let bestInName: 'exact' | 'prefix' | 'substring' | null = null;
    for (const w of nameWords) {
      const m = tokenMatchesWordStrict(tok, w, multi);
      if (m === 'exact') {
        bestInName = 'exact';
        break;
      }
      if (m === 'prefix' && bestInName !== 'prefix') {
        bestInName = 'prefix';
      } else if (m === 'substring' && bestInName === null) {
        bestInName = 'substring';
      }
    }

    let bestInSearch = bestInName;
    if (bestInSearch !== 'exact') {
      for (const w of searchWords) {
        const m = tokenMatchesWordStrict(tok, w, multi);
        if (m === 'exact') {
          bestInSearch = 'exact';
          break;
        }
        if (m === 'prefix' && bestInSearch !== 'prefix') {
          bestInSearch = 'prefix';
        } else if (m === 'substring' && bestInSearch === null) {
          bestInSearch = 'substring';
        }
      }
    }

    if (bestInSearch === null) return null;
    if (bestInSearch === 'exact') exactWordMatches += 1;
    if (bestInName !== 'exact') allExactInName = false;
    if (bestInName !== 'exact' && bestInName !== 'prefix') allPrefixInName = false;
    if (bestInSearch !== 'exact' && bestInSearch !== 'prefix') allPrefixInSearch = false;
  }

  // Bono suave por precisión (nombres más concisos y mayor proporción de palabras exactas)
  const extraWordsPenalty = Math.max(0, nameWords.length - tokens.length) * 2;
  const relevanceBonus = exactWordMatches * 10 - Math.min(24, extraWordsPenalty);

  // Tier 0: Coincidencia exacta en nombre, nombre+marca, o mismo conjunto exacto de palabras
  if (
    searchNormName === searchNormQuery ||
    (searchNormBrand && `${searchNormName} ${searchNormBrand}` === searchNormQuery) ||
    (allExactInName && nameWords.length === tokens.length)
  ) {
    return { tier: 0, relevanceBonus: relevanceBonus + 20 };
  }
  // Tier 1: Prefijo exacto del nombre
  if (searchNormName.startsWith(searchNormQuery)) {
    return { tier: 1, relevanceBonus: relevanceBonus + 12 };
  }
  // Tier 2: Todas las palabras coinciden exactamente en el nombre (en cualquier orden)
  if (allExactInName) {
    return { tier: 2, relevanceBonus: relevanceBonus + 8 };
  }
  // Tier 3: Todas las palabras coinciden por prefijo en el nombre (en cualquier orden)
  if (allPrefixInName) {
    return { tier: 3, relevanceBonus: relevanceBonus + 4 };
  }
  // Tier 4: Todas las palabras coinciden exactas o por prefijo en nombre + marca + variante + formato
  if (allPrefixInSearch) {
    return { tier: 4, relevanceBonus };
  }
  // Tier 5: Coincidencia parcial por subcadena (solo en términos >= 4 caracteres)
  return { tier: 5, relevanceBonus: relevanceBonus - 6 };
}

function matchTokensFuzzy(
  tokens: readonly string[],
  queryProfile: PolarityProfile,
  nameWords: readonly string[],
  searchWords: readonly string[]
): { tier: number; relevanceBonus: number } | null {
  if (tokens.length === 0) return null;
  if (hasPolarityConflict(queryProfile, searchWords)) return null;

  const multi = tokens.length > 1;
  let totalEdits = 0;
  let usedFuzzy = false;
  let matchedInNameCount = 0;
  const maxTotalEdits = Math.min(2, tokens.length);

  for (const tok of tokens) {
    // Primero comprobar coincidencia exacta o por prefijo (coste 0)
    let matchedStrict = false;
    let matchedStrictInName = false;
    for (const w of nameWords) {
      const m = tokenMatchesWordStrict(tok, w, multi);
      if (m === 'exact' || m === 'prefix') {
        matchedStrict = true;
        matchedStrictInName = true;
        break;
      }
    }
    if (!matchedStrict) {
      for (const w of searchWords) {
        const m = tokenMatchesWordStrict(tok, w, multi);
        if (m === 'exact' || m === 'prefix') {
          matchedStrict = true;
          break;
        }
      }
    }
    if (matchedStrict) {
      if (matchedStrictInName) matchedInNameCount += 1;
      continue;
    }

    // No tolerar erratas en palabras cortas (< 4 letras) ni tokens numéricos/formato
    if (!isFuzzyEligibleToken(tok)) return null;

    const maxDist = tok.length >= 8 ? 2 : 1;
    let bestDist = maxDist + 1;
    let bestInName = false;

    for (let i = 0; i < searchWords.length; i++) {
      const rawWord = searchWords[i];
      if (!/^[a-z]+$/.test(rawWord)) continue;
      if (rawWord.length < 4) continue;

      const variants =
        rawWord.length >= 5 && rawWord.endsWith('s')
          ? [rawWord, rawWord.slice(0, -1)]
          : [rawWord];

      for (const w of variants) {
        if (Math.abs(w.length - tok.length) > maxDist) continue;
        const sameStart = w[0] === tok[0];
        const transposedStart = w.length >= 2 && w[0] === tok[1] && w[1] === tok[0];
        if (tok.length <= 5 && !sameStart && !transposedStart) continue;
        if (maxDist === 2 && !sameStart && !transposedStart) continue;

        const dist = boundedDamerauLevenshtein(tok, w, maxDist);
        if (dist <= maxDist && dist < bestDist) {
          bestDist = dist;
          bestInName = i < nameWords.length;
        }
      }
      if (bestDist === 1 && bestInName) break;
    }

    if (bestDist > maxDist) return null;
    totalEdits += bestDist;
    if (totalEdits > maxTotalEdits) return null;
    usedFuzzy = true;
    if (bestInName) matchedInNameCount += 1;
  }

  if (!usedFuzzy) return null;
  return {
    tier: 6,
    relevanceBonus: matchedInNameCount * 8 - totalEdits * 16,
  };
}

interface SearchCandidateRow {
  suggestion: ShoppingSuggestion;
  searchNormName: string;
  searchNormBrand: string;
  nameWords: string[];
  searchWords: string[];
  baseBoost: number;
  baseTierWhenEmptyQuery: number;
}

export function searchShoppingSuggestionsPaginated(
  query: string,
  householdCatalog: ShoppingCatalogItem[],
  mercadonaCatalog: readonly (StaticMercadonaCatalogEntry | PreindexedMercadonaEntry)[] = [],
  options?: {
    limit?: number;
    offset?: number;
    section?: ShoppingSection | 'todas';
    sectionOverrides?: ReadonlyMap<string, ShoppingSection>;
  }
): PaginatedShoppingSuggestions {
  const limit = Math.max(1, options?.limit ?? 12);
  const offset = Math.max(0, options?.offset ?? 0);
  const searchNormQuery = normalizeShoppingSearchText(query);
  const activeSection =
    options?.section && options.section !== 'todas'
      ? normalizeShoppingSection(options.section)
      : undefined;
  const overrides = options?.sectionOverrides;

  if (!searchNormQuery && !activeSection) {
    const sortedQuick = [...householdCatalog].sort(
      (a, b) =>
        Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) ||
        b.usageCount - a.usageCount ||
        b.lastUsedAt.localeCompare(a.lastUsedAt)
    );
    const sliced = sortedQuick.slice(offset, offset + limit).map((item) => {
      const srcType: ShoppingSourceType =
        normalizeShoppingSourceType(item.sourceType) ??
        (item.catalogId ? 'mercadona' : 'custom');
      const productKey = resolveShoppingProductKey(item);
      const defaultSection = normalizeShoppingSection(item.section) ?? inferShoppingSection(item.text);
      const overrideSec = overrides?.get(productKey);
      return {
        key: `hogar:${item.id}`,
        text: item.text,
        defaultUnit: item.defaultUnit || '',
        source: 'hogar' as const,
        sourceType: srcType,
        ...(item.catalogId ? { catalogId: item.catalogId } : {}),
        ...(item.brand ? { brand: item.brand } : {}),
        ...(item.format ? { format: item.format } : {}),
        section: overrideSec ?? defaultSection,
        defaultSection,
        productKey,
        hasSectionOverride: Boolean(overrideSec),
        favorite: Boolean(item.favorite),
        usageCount: item.usageCount,
        lastUsedAt: item.lastUsedAt,
      };
    });
    return {
      items: sliced,
      totalCount: sortedQuick.length,
      hasMore: offset + sliced.length < sortedQuick.length,
    };
  }

  const tokens = searchNormQuery ? searchNormQuery.split(' ').filter(Boolean) : [];
  const queryProfile = extractPolarityProfile(tokens);
  const canTryFuzzy = tokens.length > 0 && tokens.some(isFuzzyEligibleToken);

  const seenCatalogIds = new Set<string>();
  const seenSignatures = new Set<string>();
  const scored: Array<{ suggestion: ShoppingSuggestion; tier: number; boost: number }> = [];
  const fuzzyPool: Array<SearchCandidateRow & { sig: string }> = [];

  const recordMatch = (
    candidate: SearchCandidateRow & { sig: string },
    tier: number,
    relevanceBonus: number
  ) => {
    if (candidate.suggestion.catalogId && seenCatalogIds.has(candidate.suggestion.catalogId)) {
      return;
    }
    if (seenSignatures.has(candidate.sig)) return;
    if (candidate.suggestion.catalogId) seenCatalogIds.add(candidate.suggestion.catalogId);
    seenSignatures.add(candidate.sig);
    scored.push({
      suggestion: candidate.suggestion,
      tier,
      boost: candidate.baseBoost + relevanceBonus,
    });
  };

  const addScoredOrPool = (candidate: SearchCandidateRow & { sig: string }) => {
    if (!searchNormQuery) {
      recordMatch(candidate, candidate.baseTierWhenEmptyQuery, 0);
      return;
    }
    const strict = matchTokensStrict(
      searchNormQuery,
      tokens,
      queryProfile,
      candidate.searchNormName,
      candidate.nameWords,
      candidate.searchWords,
      candidate.searchNormBrand
    );
    if (strict) {
      recordMatch(candidate, strict.tier, strict.relevanceBonus);
      return;
    }
    if (canTryFuzzy) {
      fuzzyPool.push(candidate);
    }
  };

  // 1) Productos del hogar (favoritos y habituales)
  for (const item of householdCatalog) {
    const productKey = resolveShoppingProductKey(item);
    const defaultSection = normalizeShoppingSection(item.section) ?? inferShoppingSection(item.text);
    const overrideSec = overrides?.get(productKey);
    const itemSection = overrideSec ?? defaultSection;
    if (activeSection && itemSection !== activeSection) continue;

    const normName = normalizeShoppingText(item.text);
    const normBrand = normalizeShoppingText(item.brand || '');
    const normFormat = normalizeShoppingText(item.format || '');
    const sig = `${normName}|${normBrand}|${normFormat}`;

    const searchNormName = normalizeShoppingSearchText(item.text);
    const searchNormBrand = normalizeShoppingSearchText(item.brand || '');
    const searchNormFormat = normalizeShoppingSearchText(item.format || '');
    const searchText = [searchNormName, searchNormBrand, searchNormFormat].filter(Boolean).join(' ');
    const nameWords = searchNormName ? searchNormName.split(' ').filter(Boolean) : [];
    const searchWords = searchText ? searchText.split(' ').filter(Boolean) : [];

    const sourceType: ShoppingSourceType =
      normalizeShoppingSourceType(item.sourceType) ??
      (item.catalogId ? 'mercadona' : 'custom');

    const suggestion: ShoppingSuggestion = {
      key: `hogar:${item.id}`,
      text: item.text,
      defaultUnit: item.defaultUnit || '',
      source: 'hogar',
      sourceType,
      ...(item.catalogId ? { catalogId: item.catalogId } : {}),
      ...(item.brand ? { brand: item.brand } : {}),
      ...(item.format ? { format: item.format } : {}),
      section: itemSection,
      defaultSection,
      productKey,
      hasSectionOverride: Boolean(overrideSec),
      favorite: Boolean(item.favorite),
      usageCount: item.usageCount,
      lastUsedAt: item.lastUsedAt,
    };

    const baseBoost =
      (item.favorite ? 240 : 0) +
      Math.min(140, (Number(item.usageCount) || 1) * 8) +
      40;

    addScoredOrPool({
      sig,
      suggestion,
      searchNormName,
      searchNormBrand,
      nameWords,
      searchWords,
      baseBoost,
      baseTierWhenEmptyQuery: 0,
    });
  }

  // 2) Catálogo externo de Mercadona (ODbL)
  for (let i = 0; i < mercadonaCatalog.length; i++) {
    const raw = mercadonaCatalog[i];
    if (raw.excludedFromSuggestions) continue;
    if (seenCatalogIds.has(raw.id)) continue;

    const defaultSection = normalizeShoppingSection(raw.section) ?? inferShoppingSection(raw.name);
    const overrideSec = overrides?.get(raw.id);
    const entrySection = overrideSec ?? defaultSection;
    if (activeSection && entrySection !== activeSection) continue;

    const entry = isPreindexed(raw) ? raw : preindexMercadonaCatalog([raw])[0];
    const sig = `${entry.normName}|${entry.normBrand}|${entry.normFormat}`;
    if (seenSignatures.has(sig)) continue;

    const suggestion: ShoppingSuggestion = {
      key: `mc:${entry.id}`,
      text: entry.name,
      defaultUnit: entry.defaultUnit || '',
      source: 'mercadona',
      sourceType: 'mercadona',
      catalogId: entry.id,
      ...(entry.brand ? { brand: entry.brand } : {}),
      ...(entry.variant ? { variant: entry.variant } : {}),
      ...(entry.format ? { format: entry.format } : {}),
      section: entrySection,
      defaultSection,
      productKey: entry.id,
      hasSectionOverride: Boolean(overrideSec),
    };

    addScoredOrPool({
      sig,
      suggestion,
      searchNormName: entry.searchNormName,
      searchNormBrand: entry.searchNormBrand,
      nameWords: entry.nameWords,
      searchWords: entry.searchWords,
      baseBoost:
        entry.brand === 'Hacendado' || entry.brand === 'Deliplus' || entry.brand === 'Bosque Verde'
          ? 12
          : 8,
      baseTierWhenEmptyQuery: 1,
    });
  }

  // 3) Básicos genéricos (sin etiqueta Mercadona)
  for (const gen of GENERIC_STAPLES_CATALOG) {
    const overrideSec = overrides?.get(gen.id);
    const genSection = overrideSec ?? gen.section;
    if (activeSection && genSection !== activeSection) continue;

    const normName = normalizeShoppingText(gen.name);
    const sig = `${normName}||`;
    if (seenSignatures.has(sig)) continue;

    const searchNormName = normalizeShoppingSearchText(gen.name);
    const nameWords = searchNormName ? searchNormName.split(' ').filter(Boolean) : [];

    addScoredOrPool({
      sig,
      suggestion: {
        key: `gen:${gen.id}`,
        text: gen.name,
        defaultUnit: gen.defaultUnit,
        source: 'generico',
        sourceType: 'generic',
        catalogId: gen.id,
        section: genSection,
        defaultSection: gen.section,
        productKey: gen.id,
        hasSectionOverride: Boolean(overrideSec),
      },
      searchNormName,
      searchNormBrand: '',
      nameWords,
      searchWords: nameWords,
      baseBoost: 4,
      baseTierWhenEmptyQuery: 1,
    });
  }

  // 4) Respaldo tolerante a erratas leves solo cuando hay pocas o ninguna coincidencia clara
  if (canTryFuzzy && scored.length < 3 && fuzzyPool.length > 0) {
    for (const candidate of fuzzyPool) {
      if (candidate.suggestion.catalogId && seenCatalogIds.has(candidate.suggestion.catalogId)) {
        continue;
      }
      if (seenSignatures.has(candidate.sig)) continue;
      const fuzzy = matchTokensFuzzy(
        tokens,
        queryProfile,
        candidate.nameWords,
        candidate.searchWords
      );
      if (!fuzzy) continue;
      recordMatch(candidate, fuzzy.tier, fuzzy.relevanceBonus);
    }
  }

  scored.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier - b.tier;
    if (b.boost !== a.boost) return b.boost - a.boost;
    return a.suggestion.text.localeCompare(b.suggestion.text, 'es');
  });

  const end = offset + limit;
  const items = scored.slice(offset, end).map((s) => s.suggestion);
  return {
    items,
    totalCount: scored.length,
    hasMore: end < scored.length,
  };
}

export function searchShoppingSuggestions(
  query: string,
  householdCatalog: ShoppingCatalogItem[],
  mercadonaCatalog: readonly (StaticMercadonaCatalogEntry | PreindexedMercadonaEntry)[] = [],
  limit = 12,
  section?: ShoppingSection | 'todas',
  sectionOverrides?: ReadonlyMap<string, ShoppingSection>
): ShoppingSuggestion[] {
  return searchShoppingSuggestionsPaginated(query, householdCatalog, mercadonaCatalog, {
    limit,
    offset: 0,
    section,
    sectionOverrides,
  }).items;
}

export interface PendingDuplicateCheck {
  exactSameUnitMatch: ShoppingItem | null;
  differentUnitMatch: ShoppingItem | null;
}

/**
 * Detecta duplicados pendientes respetando variantes, formato y unidades:
 * - "Leche" vs "Leche desnatada" NO coinciden (son variantes distintas).
 * - "Tomates (kg)" vs "Tomates (ud)" -> differentUnitMatch (no fusionar automáticamente).
 * - "Leche entera (L)" vs "Leche entera (L)" -> exactSameUnitMatch (ofrecer sumar o añadir aparte).
 */
export function findPendingDuplicateMatch(
  text: string,
  unit: string | undefined,
  pendingItems: ShoppingItem[],
  options?: { format?: string }
): PendingDuplicateCheck {
  const normTarget = normalizeShoppingText(text);
  const normUnit = normalizeShoppingText(normalizeShoppingUnit(unit));
  const normFormat = normalizeShoppingText(options?.format || '');
  if (!normTarget) {
    return { exactSameUnitMatch: null, differentUnitMatch: null };
  }

  const sameTextPending = pendingItems.filter((item) => {
    if (item.done) return false;
    if (normalizeShoppingText(item.text) !== normTarget) return false;
    if (normFormat && item.format && normalizeShoppingText(item.format) !== normFormat) {
      return false;
    }
    return true;
  });

  if (sameTextPending.length === 0) {
    return { exactSameUnitMatch: null, differentUnitMatch: null };
  }

  const exactSameUnitMatch =
    sameTextPending.find(
      (item) => normalizeShoppingText(normalizeShoppingUnit(item.unit)) === normUnit
    ) ?? null;

  const differentUnitMatch = exactSameUnitMatch ? null : sameTextPending[0] ?? null;

  return { exactSameUnitMatch, differentUnitMatch };
}
