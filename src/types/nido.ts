export type SplitMode = 'income' | 'preset' | 'custom';
export type UiMode = 'sencillo' | 'avanzado';
export type MemberRole = 'member_a' | 'member_b';
export type ThemeMode = 'light' | 'dark';
export type NavTab = 'inicio' | 'mensual' | 'compra' | 'ahorros' | 'mudanza' | 'ajustes' | 'ayuda';

export const MAX_LENGTHS = {
  householdName: 80,
  displayName: 80,
  concept: 120,
  notes: 500,
  checklistText: 240,
  itemName: 120,
  productUrl: 500,
  articleNumber: 40,
  goalName: 80,
  movementNote: 240,
  activitySummary: 240,
  shoppingText: 120,
  shoppingUnit: 20,
  shoppingCatalogId: 48,
  shoppingBrand: 60,
  shoppingFormat: 40,
  shoppingSection: 48,
  csvKeywordString: 300,
  categoryName: 40,
  categoryIcon: 32,
  checkoutId: 48,
  shoppingTemplateName: 80,
  shoppingOverrideKey: 64,
  accountMovementId: 48,
} as const;

export interface HouseholdSettings {
  splitMode: SplitMode;
  presetA: number;
  presetB: number;
  incomeA: number;
  incomeB: number;
  currency: 'EUR';
}

export type MemberIncomeMode = 'rapida' | 'detallada';
export type OtherIncomeFrequency = 'mensual' | 'trimestral' | 'semestral' | 'anual' | 'puntual';
export type OtherIncomeKind = 'recurrente' | 'puntual_o_incierto';

export interface ExtraPaycheckItem {
  id: string;
  label: string;
  amount: number; // neto € (>= 0)
  expectedMonth?: number | null; // 1..12 opcional
}

export interface OtherIncomeItem {
  id: string;
  concept: string;
  amount: number; // neto € por cobro (>= 0)
  frequency: OtherIncomeFrequency;
  kind: OtherIncomeKind;
  includeInAnnualEstimate: boolean;
}

export interface MemberIncomeProfile {
  mode: MemberIncomeMode;
  quickMonthlyNet: number; // neto mensual en modo rápido (>= 0)
  ordinaryPayAmount: number; // neto de una paga ordinaria (>= 0)
  ordinaryPayCount: number; // número de pagas ordinarias al año (0..24, habitual 12)
  extraPaychecks: ExtraPaycheckItem[];
  otherIncomes: OtherIncomeItem[];
}

export interface HouseholdIncomeConfig {
  memberA: MemberIncomeProfile;
  memberB: MemberIncomeProfile;
  updatedBy: string;
  updatedAt: string;
}

export interface HabitualSavingsPlan {
  monthlyAmount: number; // >= 0, importe mensual elegido manualmente
  priorityGoalIds: string[]; // orden de prioridad de metas (llenado por orden)
  updatedBy: string;
  updatedAt: string;
}

export type ExpenseSplitRuleType = 'equal' | 'income';
export type RecurringSplitRule = 'category' | 'equal' | 'income';

export interface HouseholdExpenseSplitRules {
  defaultRule: ExpenseSplitRuleType;
  byCategory: Record<string, ExpenseSplitRuleType>;
  updatedBy: string;
  updatedAt: string;
}

export const SYSTEM_EXPENSE_CATEGORIES = [
  'alquiler',
  'luz',
  'agua',
  'gas',
  'internet',
  'movil',
  'suscripciones',
  'seguros',
  'comunidad',
  'supermercado',
  'transporte',
  'ocio',
  'otros',
] as const;

export type SystemExpenseCategory = (typeof SYSTEM_EXPENSE_CATEGORIES)[number];
export type ExpenseCategory = string;
export type TransactionCategory = ExpenseCategory | 'liquidacion';

export type CsvCategoryKeywords = Partial<Record<SystemExpenseCategory, string>> &
  Record<string, string | undefined>;
export type CategoryColorMap = Partial<Record<SystemExpenseCategory, string>> &
  Record<string, string | undefined>;

export interface CustomCategory {
  id: string; // cat_<slug>
  name: string;
  color: string; // #RRGGBB
  icon: string; // icon key from allowlist
  order: number;
  archived: boolean;
  csvKeywords: string;
  createdAt: string;
  updatedAt: string;
}

export interface CategoryBudgetLimit {
  id: string; // `${monthKey}__${categoryId}`
  monthKey: string; // YYYY-MM
  categoryId: string; // cat_...
  limit: number;
  updatedAt: string;
}

export interface MemberCategoryPreferences {
  uid: string;
  selectorVersion: number;
  visibleCategoryIds: string[];
  updatedAt: string;
}

export interface CommonAccountManualBalance {
  amount: number; // >= 0
  referenceDate: string; // YYYY-MM-DD (hora local)
  updatedBy: string; // member uid
  updatedAt: string; // ISO string
}

export type AccountSameDayPolicy = 'included_in_opening' | 'count_after_opening';

export interface AccountOpeningBalance {
  amount: number; // >= 0
  referenceDate: string; // YYYY-MM-DD (hora local)
  sameDayPolicy: AccountSameDayPolicy;
  configuredBy: string; // member uid
  configuredAt: string; // ISO string
}

export type AccountMovementAccount = 'cuenta_comun' | 'ahorro';
export type AccountMovementKind = 'aportacion' | 'retirada';
export type AccountMovementOrigin = 'member' | 'other';

export interface AccountMovement {
  id: string; // amv_<ts>_<rand>
  account: AccountMovementAccount;
  kind: AccountMovementKind;
  amount: number; // > 0
  date: string; // YYYY-MM-DD
  monthKey: string; // YYYY-MM derivado de date
  /** Origen explícito: 'member' (por defecto en registros previos) u 'other' (ingresos de terceros). */
  contributorOrigin?: AccountMovementOrigin;
  contributorUid: string; // uid del miembro que realiza la aportación/retirada, o '' cuando contributorOrigin === 'other'
  recordedByUid: string; // miembro autenticado que lo registra
  note: string; // <= 240
  createdAt: string;
  /** Miembro del hogar que realizó la última corrección (sin sobrescribir recordedByUid ni createdAt). */
  updatedByUid?: string;
  updatedAt?: string;
  /** Solo en memoria desde metadatos locales de Firestore; nunca se persiste ni exporta. */
  pendingSync?: boolean;
}

export interface Household {
  id: string;
  name: string;
  memberUids: string[];
  inviteCode: string;
  settings: HouseholdSettings;
  incomeConfig?: HouseholdIncomeConfig | null;
  expenseSplitRules?: HouseholdExpenseSplitRules | null;
  habitualSavingsPlan?: HabitualSavingsPlan | null;
  csvKeywords?: CsvCategoryKeywords;
  categoryColors?: CategoryColorMap;
  commonAccountPlannedCategories?: string[];
  commonAccountManualBalance?: CommonAccountManualBalance | null;
  commonAccountOpeningBalance?: AccountOpeningBalance | null;
  savingsAccountOpeningBalance?: AccountOpeningBalance | null;
  mudanzaCompleted?: boolean;
  mudanzaCompletedAt?: string | null;
  mudanzaCompletedBy?: string | null;
  seedPending?: boolean;
  recurringSeedVersion?: number;
  createdAt: string;
  updatedAt: string;
}

export interface HouseholdMember {
  uid: string;
  displayName: string;
  photoURL: string;
  role: MemberRole;
  uiMode: UiMode;
  joinedAt: string;
  updatedAt: string;
}

export type ActivityAction =
  | 'create'
  | 'update'
  | 'delete'
  | 'close_month'
  | 'reopen_month'
  | 'join'
  | 'import';

export interface ActivityEntry {
  id: string;
  uid: string;
  actorName: string;
  action: ActivityAction;
  entity: string;
  entityId: string;
  summary: string;
  timestamp: string;
}

export const SYSTEM_INITIAL_COST_CATEGORIES = [
  'alquiler',
  'fianza',
  'garantia_adicional',
  'suministros',
  'cerrajeria',
  'mudanza',
  'mobiliario',
  'otros',
] as const;

export type SystemInitialCostCategory = (typeof SYSTEM_INITIAL_COST_CATEGORIES)[number];
export type InitialCostCategory = SystemInitialCostCategory | string;

export type InitialCostStatus = 'pendiente' | 'pagado';

export const COMMON_ACCOUNT_ID = 'cuenta_comun' as const;

export interface InitialCost {
  id: string;
  concept: string;
  category: InitialCostCategory;
  amount: number;
  paidBy: string; // uid | 'cuenta_comun'
  status: InitialCostStatus;
  dueDate: string; // '' or YYYY-MM-DD
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChecklistItem {
  id: string;
  text: string;
  done: boolean;
  doneBy: string;
  doneAt: string;
  group: string;
  order: number;
  createdAt: string;
  updatedAt: string;
}

export type FurnitureRoom =
  | 'salon'
  | 'dormitorio'
  | 'cocina'
  | 'baño'
  | 'entrada'
  | 'terraza'
  | 'otros';

export type FurniturePriority = 'imprescindible' | 'pronto' | 'algun_dia';
export type FurnitureStatus = 'ya_lo_tenemos' | 'pendiente' | 'en_carrito' | 'comprado';

export interface FurnitureItem {
  id: string;
  name: string;
  room: FurnitureRoom;
  priority: FurniturePriority;
  status: FurnitureStatus;
  store: string;
  productUrl: string;
  articleNumber: string;
  unitPrice: number;
  qty: number;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type RecurrenceFrequency = 'mensual' | 'bimestral' | 'trimestral' | 'anual';

export interface RecurringExpense {
  id: string;
  concept: string;
  category: ExpenseCategory;
  amount: number;
  frequency: RecurrenceFrequency;
  dayOfMonth: number;
  startMonth?: string; // '' or 'YYYY-MM'
  skippedMonths?: string[]; // Meses 'YYYY-MM' donde esta plantilla no se produjo (sin desactivarla)
  renewalDate?: string; // '' o 'YYYY-MM-DD' opcional (fin de permanencia / renovación contrato)
  splitRule?: RecurringSplitRule | null;
  splitOverride: number | null;
  paidByDefault: string; // uid | 'cuenta_comun'
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export type SplitPresetChoice =
  | 'segun_reparto'
  | 'a_medias'
  | 'solo_yo'
  | 'solo_pareja'
  | 'personalizado';

export interface Transaction {
  id: string;
  monthKey: string; // YYYY-MM
  concept: string;
  category: TransactionCategory;
  amount: number;
  date: string; // YYYY-MM-DD
  paidBy: string; // uid | 'cuenta_comun'
  recurringId: string | null;
  splitPctA: number;
  isSettlement: boolean;
  settlementTo: string;
  isPrivate: boolean;
  createdBy: string; // creator uid
  notes: string;
  /** Solo presente como `false` en recibos programados generados pendientes de confirmar su cargo bancario. `true` o ausente = cargado. */
  chargeConfirmed?: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface MonthlyBudget {
  monthKey: string;
  limits: Partial<Record<SystemExpenseCategory, number>> & Record<string, number | undefined>;
  updatedAt: string;
}

export interface MonthClosure {
  monthKey: string;
  totalSpent: number;
  paidA: number;
  paidB: number;
  paidComun: number;
  shareA: number;
  shareB: number;
  balanceA: number;
  settlementText: string;
  closedBy: string;
  closedAt: string;
}

export type GoalType =
  | 'navidad'
  | 'viajes'
  | 'cumpleaños'
  | 'ahorro_comun'
  | 'emergencia'
  | 'custom';

export interface SavingsGoal {
  id: string;
  name: string;
  icon: string;
  color: string;
  targetAmount: number;
  targetDate: string; // '' or YYYY-MM-DD
  type: GoalType;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GoalMovement {
  id: string;
  goalId: string;
  amount: number; // + deposit / - withdrawal
  by: string; // uid
  date: string; // YYYY-MM-DD
  note: string;
  createdAt: string;
}

export interface SavingsPlanAllocation {
  goalId: string;
  plannedAmount: number; // >= 0
  priority: number; // 0-based order (0..99)
  goalNameSnapshot?: string;
}

export type SavingsPlanAdjustmentKind = 'ajuste' | 'extra';

export interface MonthlySavingsPlan {
  monthKey: string; // YYYY-MM
  targetAmount: number; // >= 0, manual amount reserved for the month
  allocations: SavingsPlanAllocation[];
  adjustmentKind?: SavingsPlanAdjustmentKind;
  extraAmount?: number; // >= 0, explicit extra added on top of base plan
  updatedBy: string; // uid
  updatedAt: string; // ISO string
}

export const SHOPPING_SECTIONS = [
  'Fruta y verdura',
  'Carne, charcutería y huevos',
  'Pescado y marisco',
  'Lácteos, quesos y bebidas vegetales',
  'Panadería y bollería',
  'Despensa, arroz, pasta y conservas',
  'Desayuno, café y dulces',
  'Congelados',
  'Platos preparados y refrigerados',
  'Bebidas',
  'Limpieza y hogar',
  'Cuidado personal e higiene',
  'Bebé y mascotas',
  'Otros de supermercado',
  'Sin clasificar',
] as const;

export type ShoppingSection = (typeof SHOPPING_SECTIONS)[number];
export type ShoppingSourceType = 'mercadona' | 'custom' | 'generic';

export interface ShoppingItem {
  id: string;
  text: string;
  qty: number;
  unit?: string;
  done: boolean;
  catalogId?: string;
  brand?: string;
  format?: string;
  section?: ShoppingSection;
  sourceType?: ShoppingSourceType;
  addedBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ShoppingCatalogItem {
  id: string; // prod_<hash_slug>
  text: string;
  defaultUnit: string;
  usageCount: number;
  lastUsedAt: string;
  favorite?: boolean;
  catalogId?: string;
  brand?: string;
  format?: string;
  section?: ShoppingSection;
  sourceType?: ShoppingSourceType;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface PendingShoppingCheckout {
  id: string; // chk_<ts>_<rand>
  expenseId: string; // tx_chk_<ts>_<rand>
  monthKey: string; // YYYY-MM
  amount: number; // 0 when isPrivate
  concept: string; // 'Compra privada' when isPrivate
  pendingItemIds: string[]; // remaining shopping item IDs to clean up
  totalItemCount: number;
  isPrivate: boolean;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ShoppingTemplateItem {
  text: string;
  qty: number;
  unit?: string;
  catalogId?: string;
  brand?: string;
  format?: string;
  section?: ShoppingSection;
  sourceType?: ShoppingSourceType;
}

export interface ShoppingListTemplate {
  id: string;
  name: string;
  items: ShoppingTemplateItem[];
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface ShoppingSectionOverride {
  id: string;
  productKey: string;
  section: ShoppingSection;
  updatedBy: string;
  updatedAt: string;
}

export interface ExpensePrefill {
  amount?: string;
  concept?: string;
  category?: ExpenseCategory;
  notes?: string;
  date?: string;
  recurringId?: string | null;
  paidBy?: string;
  splitPctA?: number;
}

export interface NidoBackupV1 {
  schemaVersion: 1;
  app: 'nido';
  exportedAt: string;
  householdName: string;
  settings: HouseholdSettings;
  incomeConfig?: HouseholdIncomeConfig | null;
  expenseSplitRules?: HouseholdExpenseSplitRules | null;
  habitualSavingsPlan?: HabitualSavingsPlan | null;
  mudanzaCompleted?: boolean;
  mudanzaCompletedAt?: string | null;
  mudanzaCompletedBy?: string | null;
  csvKeywords?: CsvCategoryKeywords;
  categoryColors?: CategoryColorMap;
  commonAccountPlannedCategories?: string[];
  commonAccountManualBalance?: CommonAccountManualBalance | null;
  commonAccountOpeningBalance?: AccountOpeningBalance | null;
  savingsAccountOpeningBalance?: AccountOpeningBalance | null;
  customCategories?: Omit<CustomCategory, 'createdAt' | 'updatedAt'>[];
  categoryBudgets?: Omit<CategoryBudgetLimit, 'updatedAt'>[];
  initialCosts: Omit<InitialCost, 'createdAt' | 'updatedAt'>[];
  checklist: Omit<ChecklistItem, 'createdAt' | 'updatedAt'>[];
  items: Omit<FurnitureItem, 'createdAt' | 'updatedAt'>[];
  recurring: Omit<RecurringExpense, 'createdAt' | 'updatedAt'>[];
  transactions: Omit<Transaction, 'createdAt' | 'updatedAt'>[];
  budgets: Omit<MonthlyBudget, 'updatedAt'>[];
  monthClosures: Omit<MonthClosure, 'closedAt'>[];
  goals: Omit<SavingsGoal, 'createdAt' | 'updatedAt'>[];
  goalMovements: Omit<GoalMovement, 'createdAt'>[];
  accountMovements?: Omit<AccountMovement, 'createdAt' | 'updatedAt' | 'pendingSync'>[];
  savingsPlans?: Omit<MonthlySavingsPlan, 'updatedAt'>[];
  shopping?: Omit<ShoppingItem, 'createdAt' | 'updatedAt'>[];
  shoppingCatalog?: Omit<ShoppingCatalogItem, 'createdAt' | 'updatedAt'>[];
  shoppingTemplates?: Omit<ShoppingListTemplate, 'createdAt' | 'updatedAt'>[];
  shoppingSectionOverrides?: Omit<ShoppingSectionOverride, 'updatedAt'>[];
}
