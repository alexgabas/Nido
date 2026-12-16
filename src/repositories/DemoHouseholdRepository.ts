import {
  clampDateForMonth,
  clampSplitPct,
  getCurrentMonthKeyLocal,
  getTodayLocalISO,
  normalizeSplitPair,
  roundCents,
  shiftMonthKey,
} from '../domain/finance';
import { isValidHexColor, sanitizeCategoryColors } from '../domain/categoryPalette';
import {
  isValidLocalDateISO,
  sanitizeCommonAccountManualBalance,
  sanitizePlannedCommonCategories,
} from '../domain/monthlyPlanning';
import {
  generateAccountMovementId,
  isValidAccountMovementId,
  sanitizeAccountOpeningBalance,
  sanitizeAccountSameDayPolicy,
} from '../domain/accountBalances';
import {
  buildCategoryBudgetDocId,
  canSafelyDeleteCustomCategory,
  CATEGORY_SELECTOR_PREFS_VERSION,
  generateCustomCategoryId,
  isCustomCategoryId,
  isSystemExpenseCategory,
  isValidCategoryIcon,
  isValidSelectorCategoryId,
  MAX_VISIBLE_SELECTOR_CATEGORIES,
  resolveInitialVisibleCategoriesPlan,
} from '../domain/categories';
import {
  buildShoppingCatalogId,
  normalizeShoppingSection,
  normalizeShoppingSourceType,
  normalizeShoppingText,
  normalizeShoppingUnit,
} from '../domain/shoppingCatalog';
import {
  generateShoppingTemplateId,
  sanitizeShoppingTemplateItems,
  type ApplyShoppingTemplatePlan,
} from '../domain/shoppingTemplates';
import {
  buildDeterministicRecurringTxId,
  isRecurringDueInMonth,
  isValidMonthKey,
  sanitizeSkippedMonths,
} from '../domain/recurrence';
import {
  sanitizeHabitualSavingsPlan,
  sanitizeSavingsPlanAllocations,
} from '../domain/savingsPlan';
import { sanitizeHouseholdIncomeConfig } from '../domain/incomeProfile';
import {
  sanitizeHouseholdExpenseSplitRules,
  sanitizeRecurringSplitRule,
} from '../domain/expenseSplitRules';
import {
  DEFAULT_CHECKLIST_CATALUNYA,
  DEFAULT_FURNITURE_ITEMS,
  DEFAULT_GOALS,
  DEFAULT_INITIAL_COSTS,
  findMatchingRecurringForPreset,
  RECURRING_CATALOG_PRESETS,
  RECURRING_CATALOG_SEED_VERSION,
  type RecurringCatalogPreset,
} from '../domain/presets';
import {
  buildCheckoutExpenseId,
  isShoppingItemSafeForCrossDeviceCleanup,
  isShoppingItemUnchangedForCheckout,
  isValidShoppingCheckoutId,
  MAX_CHECKOUT_BATCH_ITEMS,
  MAX_CHECKOUT_PENDING_ITEMS,
  sortSnapshotsDeterministically,
  type ShoppingCheckoutBatchCleanupResult,
  type ShoppingCheckoutItemSnapshot,
  type ShoppingCheckoutPhase1Input,
  type ShoppingCheckoutPhase1Result,
} from '../domain/shoppingCheckout';
import { COMMON_ACCOUNT_ID, MAX_LENGTHS } from '../types/nido';
import type {
  AccountMovement,
  AccountMovementAccount,
  AccountMovementKind,
  AccountMovementOrigin,
  AccountSameDayPolicy,
  ActivityAction,
  ActivityEntry,
  CategoryBudgetLimit,
  CategoryColorMap,
  ChecklistItem,
  CsvCategoryKeywords,
  CustomCategory,
  FurnitureItem,
  FurnitureStatus,
  GoalMovement,
  Household,
  HouseholdIncomeConfig,
  HouseholdMember,
  HouseholdSettings,
  InitialCost,
  MemberCategoryPreferences,
  MonthClosure,
  MonthlyBudget,
  MonthlySavingsPlan,
  NidoBackupV1,
  PendingShoppingCheckout,
  RecurringExpense,
  SavingsGoal,
  SavingsPlanAdjustmentKind,
  SavingsPlanAllocation,
  ShoppingCatalogItem,
  ShoppingItem,
  ShoppingListTemplate,
  ShoppingSection,
  ShoppingSectionOverride,
  ShoppingSourceType,
  ShoppingTemplateItem,
  Transaction,
  UiMode,
} from '../types/nido';
import type {
  BankCsvImportItem,
  HouseholdRepository,
  ShoppingBulkImportCommitInput,
  ShoppingBulkImportCommitResult,
  Unsubscribe,
  UserProfileInput,
} from './HouseholdRepository';

interface DemoState {
  household: Household;
  members: HouseholdMember[];
  activity: ActivityEntry[];
  initialCosts: InitialCost[];
  checklist: ChecklistItem[];
  items: FurnitureItem[];
  recurring: RecurringExpense[];
  transactions: Transaction[];
  budgets: Record<string, MonthlyBudget>;
  categoryBudgets: CategoryBudgetLimit[];
  customCategories: CustomCategory[];
  monthClosures: MonthClosure[];
  goals: SavingsGoal[];
  goalMovements: GoalMovement[];
  accountMovements: AccountMovement[];
  savingsPlans: Record<string, MonthlySavingsPlan>;
  shopping: ShoppingItem[];
  shoppingCatalog: ShoppingCatalogItem[];
  pendingShoppingCheckouts: PendingShoppingCheckout[];
  memberPreferences: Record<string, MemberCategoryPreferences>;
  shoppingTemplates: ShoppingListTemplate[];
  shoppingSectionOverrides: ShoppingSectionOverride[];
}

const STORAGE_KEY = 'nido_demo_state_v1';

function buildInitialDemoState(): DemoState {
  const now = new Date();
  const todayISO = getTodayLocalISO(now);
  const currentMonth = getCurrentMonthKeyLocal(now);
  const prevMonth = shiftMonthKey(currentMonth, -1);
  const prevMonth2 = shiftMonthKey(currentMonth, -2);
  const ts = now.toISOString();

  const uidA = 'demo_alex';
  const uidB = 'demo_marta';
  const hid = 'demo_hogar_santsadurni';

  const initialCosts: InitialCost[] = [
    { id: 'ic_1', concept: 'Primer mes de alquiler', category: 'alquiler', amount: 850, paidBy: COMMON_ACCOUNT_ID, status: 'pagado', dueDate: `${currentMonth}-01`, notes: 'Transferencia al firmar llaves', createdAt: ts, updatedAt: ts },
    { id: 'ic_2', concept: 'Fianza legal (1 mensualidad)', category: 'fianza', amount: 850, paidBy: uidA, status: 'pagado', dueDate: `${currentMonth}-01`, notes: 'Depositar en INCASÒL', createdAt: ts, updatedAt: ts },
    { id: 'ic_3', concept: 'Garantía adicional (1 mes)', category: 'garantia_adicional', amount: 850, paidBy: uidB, status: 'pagado', dueDate: `${currentMonth}-01`, notes: 'Devuelta al finalizar contrato', createdAt: ts, updatedAt: ts },
    { id: 'ic_4', concept: 'Alta / cambio titular luz', category: 'suministros', amount: 45, paidBy: uidA, status: 'pendiente', dueDate: `${currentMonth}-22`, notes: '', createdAt: ts, updatedAt: ts },
    { id: 'ic_5', concept: 'Alta / cambio titular agua', category: 'suministros', amount: 35, paidBy: COMMON_ACCOUNT_ID, status: 'pendiente', dueDate: `${currentMonth}-22`, notes: '', createdAt: ts, updatedAt: ts },
    { id: 'ic_6', concept: 'Cambio de bombín', category: 'cerrajeria', amount: 110, paidBy: uidB, status: 'pagado', dueDate: `${currentMonth}-03`, notes: 'Bombín antibumping', createdAt: ts, updatedAt: ts },
    { id: 'ic_7', concept: 'Seguro de hogar (anual)', category: 'otros', amount: 168, paidBy: COMMON_ACCOUNT_ID, status: 'pendiente', dueDate: `${currentMonth}-25`, notes: '', createdAt: ts, updatedAt: ts },
    { id: 'ic_8', concept: 'Furgoneta mudanza', category: 'mudanza', amount: 95, paidBy: uidA, status: 'pendiente', dueDate: `${currentMonth}-20`, notes: '', createdAt: ts, updatedAt: ts },
  ];

  const checklist: ChecklistItem[] = DEFAULT_CHECKLIST_CATALUNYA.map((item, idx) => ({
    id: `cl_${idx + 1}`,
    text: item.text,
    done: idx === 0 || idx === 3,
    doneBy: idx === 0 ? uidA : idx === 3 ? uidB : '',
    doneAt: idx === 0 || idx === 3 ? todayISO : '',
    group: item.group,
    order: item.order,
    createdAt: ts,
    updatedAt: ts,
  }));

  const items: FurnitureItem[] = DEFAULT_FURNITURE_ITEMS.map((item, idx) => {
    const prices = [599, 249, 45, 89, 429, 349, 40, 35, 29, 45, 69, 39, 25, 85, 29, 12, 22, 139];
    const statuses: FurnitureStatus[] = [
      'en_carrito',
      'pendiente',
      'en_carrito',
      'pendiente',
      'comprado',
      'pendiente',
      'comprado',
      'pendiente',
      'pendiente',
      'ya_lo_tenemos',
      'en_carrito',
      'pendiente',
      'ya_lo_tenemos',
      'ya_lo_tenemos',
      'pendiente',
      'comprado',
      'pendiente',
      'ya_lo_tenemos',
    ];
    return {
      id: `fur_${idx + 1}`,
      name: item.name,
      room: item.room,
      priority: item.priority,
      status: statuses[idx] ?? 'pendiente',
      store: item.store,
      productUrl: idx === 0 ? 'https://www.ikea.com/es/es/search/?q=Sof%C3%A1' : '',
      articleNumber: idx === 0 ? '304.914.52' : '',
      unitPrice: prices[idx] ?? 0,
      qty: item.qty,
      notes: '',
      createdAt: ts,
      updatedAt: ts,
    };
  });

  const recurring: RecurringExpense[] = [
    { id: 'rec_rent', concept: 'Alquiler piso', category: 'alquiler', amount: 850, frequency: 'mensual', dayOfMonth: 1, splitOverride: null, paidByDefault: 'cuenta_comun', active: true, createdAt: ts, updatedAt: ts },
    { id: 'rec_fiber', concept: 'Fibra y móviles', category: 'internet', amount: 48, frequency: 'mensual', dayOfMonth: 5, splitOverride: null, paidByDefault: uidA, active: true, createdAt: ts, updatedAt: ts },
    { id: 'rec_light', concept: 'Electricidad', category: 'luz', amount: 68, frequency: 'mensual', dayOfMonth: 12, splitOverride: null, paidByDefault: 'cuenta_comun', active: true, createdAt: ts, updatedAt: ts },
    { id: 'rec_water', concept: 'Agua (bimestral)', category: 'agua', amount: 52, frequency: 'bimestral', dayOfMonth: 24, startMonth: currentMonth, splitOverride: null, paidByDefault: uidB, active: true, createdAt: ts, updatedAt: ts },
    { id: 'rec_ins', concept: 'Seguro de hogar', category: 'seguros', amount: 168, frequency: 'anual', dayOfMonth: 28, startMonth: currentMonth, splitOverride: null, paidByDefault: 'cuenta_comun', active: true, createdAt: ts, updatedAt: ts },
  ];

  const transactions: Transaction[] = [
    { id: 'tx_1', monthKey: currentMonth, concept: 'Alquiler piso', category: 'alquiler', amount: 850, date: clampDateForMonth(currentMonth, 1), paidBy: 'cuenta_comun', recurringId: 'rec_rent', splitPctA: 55, isSettlement: false, settlementTo: '', isPrivate: false, createdBy: uidA, notes: '', createdAt: ts, updatedAt: ts },
    { id: 'tx_2', monthKey: currentMonth, concept: 'Fibra y móviles', category: 'internet', amount: 48, date: clampDateForMonth(currentMonth, 5), paidBy: uidA, recurringId: 'rec_fiber', splitPctA: 55, isSettlement: false, settlementTo: '', isPrivate: false, createdBy: uidA, notes: '', createdAt: ts, updatedAt: ts },
    { id: 'tx_3', monthKey: currentMonth, concept: 'Compra semanal Bonpreu', category: 'supermercado', amount: 142.6, date: clampDateForMonth(currentMonth, 8), paidBy: uidA, recurringId: null, splitPctA: 55, isSettlement: false, settlementTo: '', isPrivate: false, createdBy: uidA, notes: '', createdAt: ts, updatedAt: ts },
    { id: 'tx_4', monthKey: currentMonth, concept: 'Frutería y mercado', category: 'supermercado', amount: 64.2, date: clampDateForMonth(currentMonth, 14), paidBy: uidB, recurringId: null, splitPctA: 55, isSettlement: false, settlementTo: '', isPrivate: false, createdBy: uidB, notes: '', createdAt: ts, updatedAt: ts },
    { id: 'tx_5', monthKey: currentMonth, concept: 'Cena cava Sant Sadurní', category: 'ocio', amount: 56, date: clampDateForMonth(currentMonth, 16), paidBy: uidA, recurringId: null, splitPctA: 55, isSettlement: false, settlementTo: '', isPrivate: false, createdBy: uidA, notes: '', createdAt: ts, updatedAt: ts },
    { id: 'tx_p1', monthKey: prevMonth, concept: 'Alquiler piso', category: 'alquiler', amount: 850, date: clampDateForMonth(prevMonth, 1), paidBy: 'cuenta_comun', recurringId: 'rec_rent', splitPctA: 55, isSettlement: false, settlementTo: '', isPrivate: false, createdBy: uidA, notes: '', createdAt: ts, updatedAt: ts },
    { id: 'tx_p2', monthKey: prevMonth, concept: 'Compra mensual', category: 'supermercado', amount: 310, date: clampDateForMonth(prevMonth, 10), paidBy: uidB, recurringId: null, splitPctA: 55, isSettlement: false, settlementTo: '', isPrivate: false, createdBy: uidB, notes: '', createdAt: ts, updatedAt: ts },
    { id: 'tx_p3', monthKey: prevMonth2, concept: 'Alquiler piso', category: 'alquiler', amount: 850, date: clampDateForMonth(prevMonth2, 1), paidBy: 'cuenta_comun', recurringId: 'rec_rent', splitPctA: 55, isSettlement: false, settlementTo: '', isPrivate: false, createdBy: uidA, notes: '', createdAt: ts, updatedAt: ts },
    { id: 'tx_p4', monthKey: prevMonth2, concept: 'Supermercado', category: 'supermercado', amount: 265, date: clampDateForMonth(prevMonth2, 11), paidBy: uidA, recurringId: null, splitPctA: 55, isSettlement: false, settlementTo: '', isPrivate: false, createdBy: uidA, notes: '', createdAt: ts, updatedAt: ts },
  ];

  const goals: SavingsGoal[] = DEFAULT_GOALS.map((g, idx) => ({
    id: `goal_${idx + 1}`,
    name: g.name,
    icon: g.icon,
    color: g.color,
    targetAmount: idx === 0 ? 3000 : g.targetAmount,
    targetDate: idx === 2 ? shiftMonthKey(currentMonth, 6) + '-15' : '',
    type: g.type,
    archived: false,
    createdAt: ts,
    updatedAt: ts,
  }));

  const goalMovements: GoalMovement[] = [
    { id: 'gm_1', goalId: 'goal_1', amount: 1100, by: uidA, date: `${prevMonth}-05`, note: 'Aportación inicial colchón', createdAt: ts },
    { id: 'gm_2', goalId: 'goal_1', amount: 900, by: uidB, date: `${prevMonth}-05`, note: 'Aportación inicial colchón', createdAt: ts },
    { id: 'gm_3', goalId: 'goal_2', amount: 450, by: uidA, date: `${currentMonth}-02`, note: 'Ahorro mensual', createdAt: ts },
    { id: 'gm_4', goalId: 'goal_3', amount: 320, by: uidB, date: `${currentMonth}-04`, note: 'Escapada primavera', createdAt: ts },
  ];

  return {
    household: {
      id: hid,
      name: 'Piso Sant Sadurní',
      memberUids: [uidA, uidB],
      inviteCode: 'SNT26A',
      settings: {
        splitMode: 'income',
        presetA: 55,
        presetB: 45,
        incomeA: 2200,
        incomeB: 1800,
        currency: 'EUR',
      },
      seedPending: false,
      recurringSeedVersion: RECURRING_CATALOG_SEED_VERSION,
      createdAt: ts,
      updatedAt: ts,
    },
    members: [
      { uid: uidA, displayName: 'Alex', photoURL: '', role: 'member_a', uiMode: 'sencillo', joinedAt: ts, updatedAt: ts },
      { uid: uidB, displayName: 'Marta', photoURL: '', role: 'member_b', uiMode: 'sencillo', joinedAt: ts, updatedAt: ts },
    ],
    activity: [
      { id: 'act_1', uid: uidA, actorName: 'Alex', action: 'create', entity: 'gasto', entityId: 'tx_5', summary: 'Añadió gasto "Cena cava Sant Sadurní" (56 €)', timestamp: ts },
      { id: 'act_2', uid: uidB, actorName: 'Marta', action: 'update', entity: 'checklist', entityId: 'cl_4', summary: 'Completó "Leer contadores de luz, agua y gas"', timestamp: ts },
    ],
    initialCosts,
    checklist,
    items,
    recurring,
    transactions,
    budgets: {
      [currentMonth]: {
        monthKey: currentMonth,
        limits: {
          alquiler: 850,
          supermercado: 350,
          ocio: 120,
          internet: 50,
          luz: 80,
        },
        updatedAt: ts,
      },
    },
    categoryBudgets: [],
    customCategories: [],
    monthClosures: [],
    goals,
    goalMovements,
    accountMovements: [],
    savingsPlans: {},
    shopping: [
      { id: 'shop_1', text: 'Leche semidesnatada', qty: 6, unit: 'L', done: false, addedBy: uidA, createdAt: ts, updatedAt: ts },
      { id: 'shop_2', text: 'Aceite de oliva virgen extra', qty: 1, unit: 'botella', done: true, addedBy: uidB, createdAt: ts, updatedAt: ts },
      { id: 'shop_3', text: 'Papel higiénico', qty: 2, unit: 'paq', done: false, addedBy: uidA, createdAt: ts, updatedAt: ts },
    ],
    shoppingCatalog: [],
    pendingShoppingCheckouts: [],
    memberPreferences: {},
    shoppingTemplates: [],
    shoppingSectionOverrides: [],
  };
}

export class DemoHouseholdRepository implements HouseholdRepository {
  private state: DemoState;
  private listeners = new Set<() => void>();

  constructor() {
    let loaded: DemoState | null = null;
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        loaded = JSON.parse(raw) as DemoState;
        if (loaded && Array.isArray(loaded.initialCosts)) {
          loaded.initialCosts = loaded.initialCosts.map((ic) => ({
            ...ic,
            paidBy: ic.paidBy === 'comun' ? COMMON_ACCOUNT_ID : ic.paidBy,
          }));
        }
        if (loaded && Array.isArray(loaded.transactions)) {
          loaded.transactions = loaded.transactions.map((tx) => ({
            ...tx,
            paidBy: tx.paidBy === 'comun' ? COMMON_ACCOUNT_ID : tx.paidBy,
            isPrivate: Boolean(tx.isPrivate),
            createdBy:
              typeof tx.createdBy === 'string' && tx.createdBy
                ? tx.createdBy
                : tx.paidBy === 'demo_marta'
                  ? 'demo_marta'
                  : 'demo_alex',
          }));
        }
        if (loaded && !Array.isArray(loaded.shopping)) {
          loaded.shopping = [];
        }
        if (loaded && !Array.isArray(loaded.customCategories)) {
          loaded.customCategories = [];
        }
        if (loaded && !Array.isArray(loaded.categoryBudgets)) {
          loaded.categoryBudgets = [];
        }
        if (loaded && !Array.isArray(loaded.shoppingCatalog)) {
          loaded.shoppingCatalog = [];
        }
        if (loaded && !Array.isArray(loaded.pendingShoppingCheckouts)) {
          loaded.pendingShoppingCheckouts = [];
        }
        if (loaded && (!loaded.memberPreferences || typeof loaded.memberPreferences !== 'object')) {
          loaded.memberPreferences = {};
        }
        if (loaded && !Array.isArray(loaded.shoppingTemplates)) {
          loaded.shoppingTemplates = [];
        }
        if (loaded && !Array.isArray(loaded.shoppingSectionOverrides)) {
          loaded.shoppingSectionOverrides = [];
        }
        if (loaded && (!loaded.savingsPlans || typeof loaded.savingsPlans !== 'object')) {
          loaded.savingsPlans = {};
        }
        if (loaded && !Array.isArray(loaded.accountMovements)) {
          loaded.accountMovements = [];
        }
      }
    } catch {
      loaded = null;
    }
    this.state = loaded ?? buildInitialDemoState();
  }

  private assertMonthNotClosed(monthKey: string): void {
    if (this.state.monthClosures.some((c) => c.monthKey === monthKey)) {
      throw new Error(
        `El mes ${monthKey} está cerrado. Reábrelo en Avanzado si necesitas modificarlo.`
      );
    }
  }

  private emit() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // ignore storage quota errors
    }
    for (const fn of this.listeners) fn();
  }

  private logActivity(
    actor: UserProfileInput,
    action: ActivityAction,
    entity: string,
    entityId: string,
    summary: string
  ) {
    this.state.activity = [
      {
        id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        uid: actor.uid,
        actorName: actor.displayName || 'Alex',
        action,
        entity,
        entityId,
        summary,
        timestamp: new Date().toISOString(),
      },
      ...this.state.activity,
    ].slice(0, 100);
  }

  private subscribe(fn: () => void): Unsubscribe {
    fn();
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  }

  async getUserHouseholdId(): Promise<string | null> {
    return this.state.household.id;
  }

  async createHousehold(user: UserProfileInput, name: string): Promise<string> {
    const now = new Date().toISOString();
    const hid = `demo_hogar_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const code = Math.random().toString(36).substring(2, 8).toUpperCase();
    const cleanName = name.trim() || 'Mi hogar';

    this.state = {
      household: {
        id: hid,
        name: cleanName,
        memberUids: [user.uid],
        inviteCode: code,
        settings: {
          splitMode: 'preset',
          presetA: 50,
          presetB: 50,
          incomeA: 0,
          incomeB: 0,
          currency: 'EUR',
        },
        seedPending: true,
        recurringSeedVersion: 0,
        createdAt: now,
        updatedAt: now,
      },
      members: [
        {
          uid: user.uid,
          displayName: user.displayName || 'Usuario',
          photoURL: user.photoURL || '',
          role: 'member_a',
          uiMode: 'sencillo',
          joinedAt: now,
          updatedAt: now,
        },
      ],
      activity: [
        {
          id: `act_${Date.now()}`,
          uid: user.uid,
          actorName: user.displayName || 'Usuario',
          action: 'create',
          entity: 'hogar',
          entityId: hid,
          summary: `Creó el hogar "${cleanName}"`,
          timestamp: now,
        },
      ],
      initialCosts: [],
      checklist: [],
      items: [],
      recurring: [],
      transactions: [],
      budgets: {},
      categoryBudgets: [],
      customCategories: [],
      monthClosures: [],
      goals: [],
      goalMovements: [],
      accountMovements: [],
      savingsPlans: {},
      shopping: [],
      shoppingCatalog: [],
      pendingShoppingCheckouts: [],
      memberPreferences: {},
      shoppingTemplates: [],
      shoppingSectionOverrides: [],
    };
    this.emit();

    await this.seedDefaultLists(hid, user, false);
    return hid;
  }

  async joinHouseholdByCode(): Promise<string> {
    return this.state.household.id;
  }

  hasPendingDefaultSeed(): boolean {
    return Boolean(this.state.household.seedPending);
  }

  async seedDefaultLists(
    _hid: string,
    actor: UserProfileInput,
    logActivityEntry = true
  ): Promise<number> {
    const now = new Date().toISOString();
    let count = 0;

    const icConcepts = new Set(this.state.initialCosts.map((c) => c.concept.trim().toLowerCase()));
    DEFAULT_INITIAL_COSTS.forEach((ic, idx) => {
      const id = `seed_ic_${idx}`;
      if (!this.state.initialCosts.some((c) => c.id === id) && !icConcepts.has(ic.concept.trim().toLowerCase())) {
        this.state.initialCosts.push({
          id,
          concept: ic.concept,
          category: ic.category,
          amount: ic.amount,
          paidBy: COMMON_ACCOUNT_ID,
          status: ic.status,
          dueDate: '',
          notes: ic.notes,
          createdAt: now,
          updatedAt: now,
        });
        count++;
      }
    });

    const clTexts = new Set(this.state.checklist.map((c) => c.text.trim().toLowerCase()));
    DEFAULT_CHECKLIST_CATALUNYA.forEach((t, idx) => {
      const id = `seed_cl_${idx}`;
      if (!this.state.checklist.some((c) => c.id === id) && !clTexts.has(t.text.trim().toLowerCase())) {
        this.state.checklist.push({
          id,
          text: t.text,
          done: false,
          doneBy: '',
          doneAt: '',
          group: t.group,
          order: t.order,
          createdAt: now,
          updatedAt: now,
        });
        count++;
      }
    });

    const furNames = new Set(this.state.items.map((c) => c.name.trim().toLowerCase()));
    DEFAULT_FURNITURE_ITEMS.forEach((it, idx) => {
      const id = `seed_fur_${idx}`;
      if (!this.state.items.some((c) => c.id === id) && !furNames.has(it.name.trim().toLowerCase())) {
        this.state.items.push({
          id,
          name: it.name,
          room: it.room,
          priority: it.priority,
          status: it.status,
          store: it.store,
          productUrl: '',
          articleNumber: '',
          unitPrice: 0,
          qty: it.qty,
          notes: '',
          createdAt: now,
          updatedAt: now,
        });
        count++;
      }
    });

    const goalNames = new Set(this.state.goals.map((g) => g.name.trim().toLowerCase()));
    DEFAULT_GOALS.forEach((g, idx) => {
      const id = `seed_goal_${idx}`;
      if (!this.state.goals.some((x) => x.id === id) && !goalNames.has(g.name.trim().toLowerCase())) {
        this.state.goals.push({
          id,
          name: g.name,
          icon: g.icon,
          color: g.color,
          targetAmount: g.targetAmount,
          targetDate: g.targetDate,
          type: g.type,
          archived: false,
          createdAt: now,
          updatedAt: now,
        });
        count++;
      }
    });

    const currentRecSeedVersion = this.state.household.recurringSeedVersion ?? 0;
    if (currentRecSeedVersion < RECURRING_CATALOG_SEED_VERSION) {
      for (const preset of RECURRING_CATALOG_PRESETS) {
        if (findMatchingRecurringForPreset(preset, this.state.recurring)) continue;
        this.state.recurring.push({
          id: preset.id,
          concept: preset.concept,
          category: preset.category,
          amount: 0,
          frequency: preset.frequency,
          dayOfMonth: 1,
          splitOverride: null,
          paidByDefault: COMMON_ACCOUNT_ID,
          active: false,
          createdAt: now,
          updatedAt: now,
        });
        count++;
      }
    }

    const needsFinalize =
      Boolean(this.state.household.seedPending) ||
      currentRecSeedVersion < RECURRING_CATALOG_SEED_VERSION;

    if (count > 0 && logActivityEntry) {
      this.logActivity(actor, 'create', 'hogar', this.state.household.id, 'Cargó las listas iniciales por defecto');
    }
    if (needsFinalize) {
      this.state.household = {
        ...this.state.household,
        seedPending: false,
        recurringSeedVersion: Math.max(currentRecSeedVersion, RECURRING_CATALOG_SEED_VERSION),
        updatedAt: now,
      };
    }
    if (count > 0 || needsFinalize) {
      this.emit();
    }
    return count;
  }

  async regenerateInviteCode(_hid: string, _old: string, actor: UserProfileInput): Promise<string> {
    const code = Math.random().toString(36).substring(2, 8).toUpperCase();
    this.state.household.inviteCode = code;
    this.logActivity(actor, 'update', 'hogar', this.state.household.id, 'Regeneró el código de invitación');
    this.emit();
    return code;
  }

  subscribeHousehold(_hid: string, onData: (h: Household | null) => void): Unsubscribe {
    return this.subscribe(() => onData({ ...this.state.household }));
  }

  subscribeMembers(_hid: string, onData: (m: HouseholdMember[]) => void): Unsubscribe {
    return this.subscribe(() => onData([...this.state.members]));
  }

  subscribeActivity(_hid: string, limitCount: number, onData: (a: ActivityEntry[]) => void): Unsubscribe {
    return this.subscribe(() => onData(this.state.activity.slice(0, limitCount)));
  }

  subscribeInitialCosts(_hid: string, onData: (c: InitialCost[]) => void): Unsubscribe {
    return this.subscribe(() => onData([...this.state.initialCosts]));
  }

  async fetchAllInitialCosts(_hid: string): Promise<InitialCost[]> {
    return [...this.state.initialCosts].sort((a, b) =>
      (b.dueDate || b.createdAt || '').localeCompare(a.dueDate || a.createdAt || '')
    );
  }

  subscribeChecklist(_hid: string, onData: (items: ChecklistItem[]) => void): Unsubscribe {
    return this.subscribe(() => onData([...this.state.checklist].sort((a, b) => a.order - b.order)));
  }

  subscribeFurniture(_hid: string, onData: (items: FurnitureItem[]) => void): Unsubscribe {
    return this.subscribe(() => onData([...this.state.items]));
  }

  subscribeRecurring(_hid: string, onData: (items: RecurringExpense[]) => void): Unsubscribe {
    return this.subscribe(() =>
      onData([...this.state.recurring].sort((a, b) => a.dayOfMonth - b.dayOfMonth))
    );
  }

  subscribeTransactionsByMonth(
    _hid: string,
    viewerUid: string,
    monthKey: string,
    onData: (items: Transaction[]) => void
  ): Unsubscribe {
    return this.subscribe(() =>
      onData(
        this.state.transactions
          .filter((t) => t.monthKey === monthKey && (!t.isPrivate || t.createdBy === viewerUid))
          .sort((a, b) => b.date.localeCompare(a.date))
      )
    );
  }

  subscribePendingShoppingCheckouts(
    _hid: string,
    viewerUid: string,
    onData: (items: PendingShoppingCheckout[]) => void
  ): Unsubscribe {
    return this.subscribe(() =>
      onData(
        this.state.pendingShoppingCheckouts
          .filter(
            (item) =>
              (!item.isPrivate || item.createdBy === viewerUid) &&
              item.pendingItemIds.length > 0
          )
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      )
    );
  }

  subscribeTransactionsRecentMonths(
    _hid: string,
    viewerUid: string,
    minMonthKey: string,
    onData: (items: Transaction[]) => void
  ): Unsubscribe {
    return this.subscribe(() =>
      onData(
        this.state.transactions
          .filter((t) => t.monthKey >= minMonthKey && (!t.isPrivate || t.createdBy === viewerUid))
          .sort((a, b) => b.date.localeCompare(a.date))
      )
    );
  }

  async fetchAllTransactions(_hid: string, viewerUid: string): Promise<Transaction[]> {
    return this.state.transactions
      .filter((t) => !t.isPrivate || t.createdBy === viewerUid)
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  async fetchSharedTransactions(_hid: string): Promise<Transaction[]> {
    return this.state.transactions
      .filter((t) => !t.isPrivate)
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  subscribeBudget(_hid: string, monthKey: string, onData: (b: MonthlyBudget | null) => void): Unsubscribe {
    return this.subscribe(() => onData(this.state.budgets[monthKey] ?? null));
  }

  subscribeMonthClosures(_hid: string, onData: (c: MonthClosure[]) => void): Unsubscribe {
    return this.subscribe(() => onData([...this.state.monthClosures]));
  }

  subscribeGoals(_hid: string, onData: (g: SavingsGoal[]) => void): Unsubscribe {
    return this.subscribe(() => onData([...this.state.goals]));
  }

  async fetchGoals(_hid: string): Promise<SavingsGoal[]> {
    return this.state.goals.map((g) => ({ ...g }));
  }

  subscribeGoalMovements(_hid: string, onData: (m: GoalMovement[]) => void): Unsubscribe {
    return this.subscribe(() =>
      onData([...this.state.goalMovements].sort((a, b) => b.date.localeCompare(a.date)))
    );
  }

  async fetchGoalMovements(_hid: string): Promise<GoalMovement[]> {
    return this.state.goalMovements
      .map((m) => ({ ...m }))
      .sort((a, b) => b.date.localeCompare(a.date));
  }

  subscribeAccountMovements(
    _hid: string,
    onData: (movements: AccountMovement[]) => void
  ): Unsubscribe {
    return this.subscribe(() =>
      onData(
        [...this.state.accountMovements].sort(
          (a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt)
        )
      )
    );
  }

  subscribeSavingsPlans(_hid: string, onData: (plans: MonthlySavingsPlan[]) => void): Unsubscribe {
    return this.subscribe(() =>
      onData(
        Object.values(this.state.savingsPlans).sort((a, b) => b.monthKey.localeCompare(a.monthKey))
      )
    );
  }

  async fetchSavingsPlan(_hid: string, monthKey: string): Promise<MonthlySavingsPlan | null> {
    const plan = this.state.savingsPlans[monthKey];
    if (!plan) return null;
    return {
      ...plan,
      allocations: plan.allocations.map((a) => ({ ...a })),
    };
  }

  subscribeShopping(_hid: string, onData: (items: ShoppingItem[]) => void): Unsubscribe {
    return this.subscribe(() =>
      onData(
        [...this.state.shopping].sort(
          (a, b) => Number(a.done) - Number(b.done) || a.createdAt.localeCompare(b.createdAt)
        )
      )
    );
  }

  subscribeShoppingCatalog(
    _hid: string,
    onData: (items: ShoppingCatalogItem[]) => void
  ): Unsubscribe {
    return this.subscribe(() =>
      onData(
        [...this.state.shoppingCatalog].sort(
          (a, b) =>
            Number(Boolean(b.favorite)) - Number(Boolean(a.favorite)) ||
            b.usageCount - a.usageCount ||
            b.lastUsedAt.localeCompare(a.lastUsedAt)
        )
      )
    );
  }

  subscribeCustomCategories(
    _hid: string,
    onData: (items: CustomCategory[]) => void
  ): Unsubscribe {
    return this.subscribe(() =>
      onData(
        [...this.state.customCategories].sort(
          (a, b) => (a.order ?? 999) - (b.order ?? 999) || a.name.localeCompare(b.name, 'es')
        )
      )
    );
  }

  subscribeMemberCategoryPreferences(
    _hid: string,
    uid: string,
    onData: (prefs: MemberCategoryPreferences | null) => void
  ): Unsubscribe {
    return this.subscribe(() => {
      const found = this.state.memberPreferences[uid];
      onData(found ? { ...found, visibleCategoryIds: [...found.visibleCategoryIds] } : null);
    });
  }

  subscribeShoppingTemplates(
    _hid: string,
    onData: (items: ShoppingListTemplate[]) => void
  ): Unsubscribe {
    return this.subscribe(() =>
      onData(
        [...this.state.shoppingTemplates]
          .map((t) => ({ ...t, items: t.items.map((it) => ({ ...it })) }))
          .sort((a, b) => a.name.localeCompare(b.name, 'es'))
      )
    );
  }

  subscribeShoppingSectionOverrides(
    _hid: string,
    onData: (items: ShoppingSectionOverride[]) => void
  ): Unsubscribe {
    return this.subscribe(() =>
      onData(this.state.shoppingSectionOverrides.map((ov) => ({ ...ov })))
    );
  }

  subscribeCategoryBudgets(
    _hid: string,
    monthKey: string,
    onData: (items: CategoryBudgetLimit[]) => void
  ): Unsubscribe {
    return this.subscribe(() =>
      onData(this.state.categoryBudgets.filter((b) => b.monthKey === monthKey))
    );
  }

  async fetchAllCategoryBudgets(_hid: string): Promise<CategoryBudgetLimit[]> {
    return [...this.state.categoryBudgets];
  }

  async fetchMonthBudgets(
    _hid: string,
    monthKey: string
  ): Promise<{ systemBudget: MonthlyBudget | null; categoryBudgets: CategoryBudgetLimit[] }> {
    const sys = this.state.budgets[monthKey] ?? null;
    return {
      systemBudget: sys
        ? {
            ...sys,
            limits: { ...sys.limits },
          }
        : null,
      categoryBudgets: this.state.categoryBudgets
        .filter((b) => b.monthKey === monthKey)
        .map((b) => ({ ...b })),
    };
  }

  async fetchAnnualBalanceData(
    _hid: string
  ): Promise<{
    sharedTransactions: Transaction[];
    systemBudgets: MonthlyBudget[];
    categoryBudgets: CategoryBudgetLimit[];
  }> {
    return {
      sharedTransactions: this.state.transactions
        .filter((t) => !t.isPrivate)
        .map((t) => ({ ...t })),
      systemBudgets: Object.values(this.state.budgets).map((b) => ({
        ...b,
        limits: { ...b.limits },
      })),
      categoryBudgets: this.state.categoryBudgets.map((cb) => ({ ...cb })),
    };
  }

  async updateSettings(
    hid: string,
    settings: HouseholdSettings,
    actor: UserProfileInput,
    summary: string,
    options?: { incomeConfig?: HouseholdIncomeConfig | null }
  ): Promise<void> {
    const now = new Date().toISOString();
    const { presetA, presetB } = normalizeSplitPair(settings.presetA);
    this.state.household.settings = {
      ...settings,
      presetA,
      presetB,
      incomeA: roundCents(Math.max(0, Number(settings.incomeA) || 0)),
      incomeB: roundCents(Math.max(0, Number(settings.incomeB) || 0)),
      currency: 'EUR',
    };
    if (options && Object.prototype.hasOwnProperty.call(options, 'incomeConfig')) {
      if (options.incomeConfig === null) {
        this.state.household.incomeConfig = null;
      } else if (options.incomeConfig) {
        const cleanCfg = sanitizeHouseholdIncomeConfig(options.incomeConfig, {
          incomeA: this.state.household.settings.incomeA,
          incomeB: this.state.household.settings.incomeB,
        });
        this.state.household.incomeConfig = cleanCfg
          ? { ...cleanCfg, updatedBy: actor.uid, updatedAt: now }
          : null;
      }
    }
    this.state.household.updatedAt = now;
    this.logActivity(actor, 'update', 'reparto', hid, summary);
    this.emit();
  }

  async updateExpenseSplitRules(
    hid: string,
    rules: {
      defaultRule: 'equal' | 'income';
      byCategory: Record<string, 'equal' | 'income'>;
    } | null,
    actor: UserProfileInput
  ): Promise<void> {
    const now = new Date().toISOString();
    if (rules === null) {
      this.state.household.expenseSplitRules = null;
      this.state.household.updatedAt = now;
      this.logActivity(
        actor,
        'delete',
        'reparto_gastos',
        hid,
        'Restableció las reglas de reparto de gastos'
      );
      this.emit();
      return;
    }
    const clean = sanitizeHouseholdExpenseSplitRules({
      defaultRule: rules.defaultRule,
      byCategory: rules.byCategory,
      updatedBy: actor.uid,
      updatedAt: now,
    });
    if (!clean) {
      throw new Error('Reglas de reparto de gastos no válidas.');
    }
    this.state.household.expenseSplitRules = clean;
    this.state.household.updatedAt = now;
    const exceptionsCount = Object.keys(clean.byCategory).length;
    const generalLabel = clean.defaultRule === 'income' ? 'según salarios' : 'a medias (50/50)';
    this.logActivity(
      actor,
      'update',
      'reparto_gastos',
      hid,
      exceptionsCount > 0
        ? `Actualizó reglas de reparto de gastos (general ${generalLabel}, ${exceptionsCount} ${exceptionsCount === 1 ? 'excepción' : 'excepciones'})`
        : `Actualizó reglas de reparto de gastos (general ${generalLabel})`
    );
    this.emit();
  }

  async saveHabitualSavingsPlan(
    hid: string,
    plan: { monthlyAmount: number; priorityGoalIds: string[] } | null,
    actor: UserProfileInput
  ): Promise<void> {
    const now = new Date().toISOString();
    if (plan === null) {
      this.state.household.habitualSavingsPlan = null;
      this.state.household.updatedAt = now;
      this.logActivity(actor, 'delete', 'plan_ahorro', hid, 'Eliminó el plan de ahorro habitual');
      this.emit();
      return;
    }
    const clean = sanitizeHabitualSavingsPlan({
      monthlyAmount: plan.monthlyAmount,
      priorityGoalIds: plan.priorityGoalIds,
      updatedBy: actor.uid,
      updatedAt: now,
    });
    if (!clean) {
      throw new Error('Datos inválidos para el plan de ahorro habitual.');
    }
    this.state.household.habitualSavingsPlan = clean;
    this.state.household.updatedAt = now;
    this.logActivity(
      actor,
      'update',
      'plan_ahorro',
      hid,
      `Actualizó el plan de ahorro habitual (${clean.monthlyAmount} €/mes)`
    );
    this.emit();
  }

  async updateHouseholdName(hid: string, name: string, actor: UserProfileInput): Promise<void> {
    this.state.household.name = name.trim() || 'Nuestro hogar';
    this.logActivity(actor, 'update', 'hogar', hid, `Renombró el hogar a "${this.state.household.name}"`);
    this.emit();
  }

  async updateCsvKeywords(_hid: string, keywords: CsvCategoryKeywords): Promise<void> {
    this.state.household.csvKeywords = { ...keywords };
    this.state.household.updatedAt = new Date().toISOString();
    this.emit();
  }

  async updateCategoryColors(_hid: string, colors: CategoryColorMap): Promise<void> {
    const clean = sanitizeCategoryColors(colors);
    this.state.household.categoryColors = clean ?? {};
    this.state.household.updatedAt = new Date().toISOString();
    this.emit();
  }

  async updateCommonAccountPlannedCategories(_hid: string, categoryIds: string[]): Promise<void> {
    this.state.household.commonAccountPlannedCategories =
      sanitizePlannedCommonCategories(categoryIds);
    this.state.household.updatedAt = new Date().toISOString();
    this.emit();
  }

  async updateCommonAccountManualBalance(
    _hid: string,
    balance: { amount: number; referenceDate: string } | null,
    actor: UserProfileInput
  ): Promise<void> {
    const now = new Date().toISOString();
    if (balance === null) {
      this.state.household.commonAccountManualBalance = null;
    } else {
      const amount = roundCents(Math.max(0, Number(balance.amount) || 0));
      const referenceDate = isValidLocalDateISO(balance.referenceDate)
        ? balance.referenceDate
        : getTodayLocalISO();
      this.state.household.commonAccountManualBalance = {
        amount,
        referenceDate,
        updatedBy: actor.uid,
        updatedAt: now,
      };
    }
    this.state.household.updatedAt = now;
    this.emit();
  }

  async saveCommonAccountOpeningBalance(
    _hid: string,
    balance: {
      amount: number;
      referenceDate: string;
      sameDayPolicy: AccountSameDayPolicy;
    } | null,
    actor: UserProfileInput
  ): Promise<void> {
    const now = new Date().toISOString();
    if (balance === null) {
      this.state.household.commonAccountOpeningBalance = null;
    } else {
      const amount = roundCents(Math.max(0, Number(balance.amount) || 0));
      const referenceDate = isValidLocalDateISO(balance.referenceDate)
        ? balance.referenceDate
        : getTodayLocalISO();
      const sameDayPolicy = sanitizeAccountSameDayPolicy(balance.sameDayPolicy);
      this.state.household.commonAccountOpeningBalance = {
        amount,
        referenceDate,
        sameDayPolicy,
        configuredBy: actor.uid,
        configuredAt: now,
      };
    }
    this.state.household.updatedAt = now;
    this.logActivity(
      actor,
      'update',
      'cuenta_comun',
      this.state.household.id,
      balance === null
        ? 'Restableció el saldo inicial de Cuenta común'
        : `Configuró el saldo inicial de Cuenta común (${roundCents(Math.max(0, Number(balance.amount) || 0))} €)`
    );
    this.emit();
  }

  async saveSavingsAccountOpeningBalance(
    _hid: string,
    balance: {
      amount: number;
      referenceDate: string;
      sameDayPolicy: AccountSameDayPolicy;
    } | null,
    actor: UserProfileInput
  ): Promise<void> {
    const now = new Date().toISOString();
    if (balance === null) {
      this.state.household.savingsAccountOpeningBalance = null;
    } else {
      const amount = roundCents(Math.max(0, Number(balance.amount) || 0));
      const referenceDate = isValidLocalDateISO(balance.referenceDate)
        ? balance.referenceDate
        : getTodayLocalISO();
      const sameDayPolicy = sanitizeAccountSameDayPolicy(balance.sameDayPolicy);
      this.state.household.savingsAccountOpeningBalance = {
        amount,
        referenceDate,
        sameDayPolicy,
        configuredBy: actor.uid,
        configuredAt: now,
      };
    }
    this.state.household.updatedAt = now;
    this.logActivity(
      actor,
      'update',
      'cuenta_ahorro',
      this.state.household.id,
      balance === null
        ? 'Desactivó la Cuenta de ahorro unificada'
        : `Configuró el saldo inicial de Cuenta de ahorro (${roundCents(Math.max(0, Number(balance.amount) || 0))} €)`
    );
    this.emit();
  }

  async addAccountMovement(
    _hid: string,
    input: {
      id?: string;
      account: AccountMovementAccount;
      kind: AccountMovementKind;
      amount: number;
      date: string;
      contributorOrigin?: AccountMovementOrigin;
      contributorUid: string;
      note?: string;
    },
    actor: UserProfileInput
  ): Promise<{ id: string; alreadyExisted: boolean }> {
    const cleanAmount = roundCents(Number(input.amount));
    if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
      throw new Error('Introduce un importe válido mayor que 0 €.');
    }
    if (!isValidLocalDateISO(input.date)) {
      throw new Error('Selecciona una fecha válida.');
    }
    const origin: AccountMovementOrigin = input.contributorOrigin === 'other' ? 'other' : 'member';
    if (origin === 'other' && input.kind !== 'aportacion') {
      throw new Error('Una retirada debe asociarse a un miembro del hogar.');
    }
    const monthKey = input.date.slice(0, 7);
    const id =
      input.id && isValidAccountMovementId(input.id)
        ? input.id
        : generateAccountMovementId();

    if (this.state.accountMovements.some((m) => m.id === id)) {
      return { id, alreadyExisted: true };
    }

    this.assertMonthNotClosed(monthKey);

    if (origin === 'member' && !this.state.household.memberUids.includes(input.contributorUid)) {
      throw new Error('La persona seleccionada no pertenece a este hogar.');
    }

    const now = new Date().toISOString();
    const note = (input.note ?? '').trim().slice(0, MAX_LENGTHS.movementNote);
    const created: AccountMovement = {
      id,
      account: input.account,
      kind: input.kind,
      amount: cleanAmount,
      date: input.date,
      monthKey,
      ...(origin === 'other' ? { contributorOrigin: 'other' as const } : {}),
      contributorUid: origin === 'other' ? '' : input.contributorUid,
      recordedByUid: actor.uid,
      note,
      createdAt: now,
    };
    this.state.accountMovements = [created, ...this.state.accountMovements];
    const accLabel = input.account === COMMON_ACCOUNT_ID ? 'Cuenta común' : 'Cuenta de ahorro';
    const actionLabel =
      origin === 'other'
        ? 'Ingreso de otros en'
        : input.kind === 'aportacion'
          ? 'Aportación a'
          : 'Retirada de';
    this.logActivity(
      actor,
      'create',
      input.account === COMMON_ACCOUNT_ID ? 'cuenta_comun' : 'cuenta_ahorro',
      id,
      `${actionLabel} ${accLabel} (${cleanAmount} €)`
    );
    this.emit();
    return { id, alreadyExisted: false };
  }

  async transferBetweenAccounts(
    _hid: string,
    input: {
      fromAccount: AccountMovementAccount;
      toAccount: AccountMovementAccount;
      amount: number;
      date: string;
      note?: string;
    },
    actor: UserProfileInput
  ): Promise<{ withdrawalId: string; depositId: string }> {
    if (input.fromAccount === input.toAccount) {
      throw new Error('La cuenta de origen y la de destino deben ser distintas.');
    }
    const cleanAmount = roundCents(Number(input.amount));
    if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
      throw new Error('Introduce un importe válido mayor que 0 €.');
    }
    if (!isValidLocalDateISO(input.date)) {
      throw new Error('Selecciona una fecha válida.');
    }
    const monthKey = input.date.slice(0, 7);
    this.assertMonthNotClosed(monthKey);

    const withdrawalId = generateAccountMovementId();
    const depositId = generateAccountMovementId();
    const fromLabel = input.fromAccount === COMMON_ACCOUNT_ID ? 'Cuenta común' : 'Cuenta de ahorro';
    const toLabel = input.toAccount === COMMON_ACCOUNT_ID ? 'Cuenta común' : 'Cuenta de ahorro';
    const userNote = (input.note ?? '').trim().slice(0, 160);
    const outNote = (
      userNote ? `Traspaso a ${toLabel} · ${userNote}` : `Traspaso a ${toLabel}`
    ).slice(0, MAX_LENGTHS.movementNote);
    const inNote = (
      userNote ? `Traspaso desde ${fromLabel} · ${userNote}` : `Traspaso desde ${fromLabel}`
    ).slice(0, MAX_LENGTHS.movementNote);
    const now = new Date().toISOString();

    const withdrawal: AccountMovement = {
      id: withdrawalId,
      account: input.fromAccount,
      kind: 'retirada',
      amount: cleanAmount,
      date: input.date,
      monthKey,
      contributorUid: actor.uid,
      recordedByUid: actor.uid,
      note: outNote,
      createdAt: now,
    };
    const deposit: AccountMovement = {
      id: depositId,
      account: input.toAccount,
      kind: 'aportacion',
      amount: cleanAmount,
      date: input.date,
      monthKey,
      contributorOrigin: 'other',
      contributorUid: '',
      recordedByUid: actor.uid,
      note: inNote,
      createdAt: now,
    };

    this.state.accountMovements = [deposit, withdrawal, ...this.state.accountMovements];
    this.logActivity(
      actor,
      'create',
      input.toAccount === COMMON_ACCOUNT_ID ? 'cuenta_comun' : 'cuenta_ahorro',
      depositId,
      `Traspaso ${fromLabel} → ${toLabel} (${cleanAmount} €)`
    );
    this.emit();
    return { withdrawalId, depositId };
  }

  async updateAccountMovement(
    _hid: string,
    id: string,
    input: {
      account: AccountMovementAccount;
      amount: number;
      date: string;
      contributorOrigin?: AccountMovementOrigin;
      contributorUid: string;
      note?: string;
    },
    actor: UserProfileInput
  ): Promise<void> {
    const existing = this.state.accountMovements.find((m) => m.id === id);
    if (!existing) {
      throw new Error('No se encontró la aportación que intentas corregir.');
    }
    if (existing.kind !== 'aportacion') {
      throw new Error('Solo se pueden editar aportaciones.');
    }
    const cleanAmount = roundCents(Number(input.amount));
    if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
      throw new Error('Introduce un importe válido mayor que 0 €.');
    }
    if (!isValidLocalDateISO(input.date)) {
      throw new Error('Selecciona una fecha válida.');
    }
    const origin: AccountMovementOrigin = input.contributorOrigin === 'other' ? 'other' : 'member';
    if (origin === 'member' && !this.state.household.memberUids.includes(input.contributorUid)) {
      throw new Error('La persona seleccionada no pertenece a este hogar.');
    }
    const nextMonthKey = input.date.slice(0, 7);

    // Proteger tanto el mes original como el mes de destino
    this.assertMonthNotClosed(existing.monthKey);
    if (nextMonthKey !== existing.monthKey) {
      this.assertMonthNotClosed(nextMonthKey);
    }

    const now = new Date().toISOString();
    const note = (input.note ?? '').trim().slice(0, MAX_LENGTHS.movementNote);
    const updated: AccountMovement = {
      ...existing,
      account: input.account,
      kind: 'aportacion',
      amount: cleanAmount,
      date: input.date,
      monthKey: nextMonthKey,
      ...(origin === 'other' ? { contributorOrigin: 'other' as const } : { contributorOrigin: 'member' as const }),
      contributorUid: origin === 'other' ? '' : input.contributorUid,
      recordedByUid: existing.recordedByUid,
      createdAt: existing.createdAt,
      note,
      updatedByUid: actor.uid,
      updatedAt: now,
    };

    this.state.accountMovements = this.state.accountMovements.map((m) =>
      m.id === id ? updated : m
    );
    const accLabel = input.account === COMMON_ACCOUNT_ID ? 'Cuenta común' : 'Cuenta de ahorro';
    this.logActivity(
      actor,
      'update',
      input.account === COMMON_ACCOUNT_ID ? 'cuenta_comun' : 'cuenta_ahorro',
      id,
      `Corrigió aportación en ${accLabel} (${cleanAmount} €)`
    );
    this.emit();
  }

  async deleteAccountMovement(
    _hid: string,
    id: string,
    actor: UserProfileInput
  ): Promise<void> {
    const existing = this.state.accountMovements.find((m) => m.id === id);
    if (!existing) return;
    this.assertMonthNotClosed(existing.monthKey);
    this.state.accountMovements = this.state.accountMovements.filter((m) => m.id !== id);
    const accLabel = existing.account === COMMON_ACCOUNT_ID ? 'Cuenta común' : 'Cuenta de ahorro';
    this.logActivity(
      actor,
      'delete',
      existing.account === COMMON_ACCOUNT_ID ? 'cuenta_comun' : 'cuenta_ahorro',
      id,
      `Eliminó movimiento de ${accLabel} (${existing.amount} €)`
    );
    this.emit();
  }

  async setMudanzaCompleted(
    _hid: string,
    completed: boolean,
    actor: UserProfileInput
  ): Promise<void> {
    const now = new Date().toISOString();
    this.state.household.mudanzaCompleted = completed;
    this.state.household.mudanzaCompletedAt = completed ? now : null;
    this.state.household.mudanzaCompletedBy = completed ? actor.uid : null;
    this.state.household.updatedAt = now;
    this.logActivity(
      actor,
      'update',
      'hogar',
      this.state.household.id,
      completed ? 'Dio por terminada la etapa de mudanza' : 'Reabrió la etapa de mudanza'
    );
    this.emit();
  }

  async updateMemberUiMode(_hid: string, uid: string, uiMode: UiMode): Promise<void> {
    this.state.members = this.state.members.map((m) => (m.uid === uid ? { ...m, uiMode } : m));
    this.emit();
  }

  async upsertCustomCategory(
    _hid: string,
    cat: Omit<CustomCategory, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    actor: UserProfileInput
  ): Promise<string> {
    const now = new Date().toISOString();
    const id =
      cat.id && isCustomCategoryId(cat.id)
        ? cat.id
        : generateCustomCategoryId(
            cat.name,
            this.state.customCategories.map((c) => c.id)
          );
    const cleanName = cat.name.trim().slice(0, MAX_LENGTHS.categoryName);
    const cleanColor = isValidHexColor(cat.color) ? cat.color.toUpperCase() : '#0F766E';
    const cleanIcon = isValidCategoryIcon(cat.icon) ? cat.icon : 'tag';
    const cleanOrder = Math.max(0, Math.min(999, Math.round(Number(cat.order) || 0)));
    const cleanKeywords = (cat.csvKeywords || '').trim().slice(0, MAX_LENGTHS.csvKeywordString);

    if (cat.id && this.state.customCategories.some((c) => c.id === id)) {
      this.state.customCategories = this.state.customCategories.map((c) =>
        c.id === id
          ? {
              ...c,
              name: cleanName,
              color: cleanColor,
              icon: cleanIcon,
              order: cleanOrder,
              archived: Boolean(cat.archived),
              csvKeywords: cleanKeywords,
              updatedAt: now,
            }
          : c
      );
      this.logActivity(actor, 'update', 'categoria', id, `Editó categoría "${cleanName}"`);
    } else {
      this.state.customCategories.push({
        id,
        name: cleanName,
        color: cleanColor,
        icon: cleanIcon,
        order: cleanOrder,
        archived: Boolean(cat.archived),
        csvKeywords: cleanKeywords,
        createdAt: now,
        updatedAt: now,
      });
      this.logActivity(actor, 'create', 'categoria', id, `Creó categoría "${cleanName}"`);
    }
    this.emit();
    return id;
  }

  async reorderCustomCategories(
    _hid: string,
    ordered: Array<{ id: string; order: number }>
  ): Promise<void> {
    const now = new Date().toISOString();
    const orderMap = new Map(ordered.map((o) => [o.id, o.order]));
    this.state.customCategories = this.state.customCategories.map((c) =>
      orderMap.has(c.id) ? { ...c, order: orderMap.get(c.id) ?? c.order, updatedAt: now } : c
    );
    this.emit();
  }

  async deleteUnusedCustomCategory(
    _hid: string,
    id: string,
    name: string,
    actor: UserProfileInput
  ): Promise<void> {
    const check = canSafelyDeleteCustomCategory(id, {
      memberCount: this.state.members.length,
      transactions: this.state.transactions,
      recurring: this.state.recurring,
      initialCosts: this.state.initialCosts,
      categoryBudgets: this.state.categoryBudgets,
    });
    if (!check.canDelete) {
      throw new Error(
        check.reason === 'multi_member_privacy'
          ? 'En un hogar compartido no se eliminan categorías personalizadas de forma definitiva porque podría haber gastos privados de tu pareja. Archívala para ocultarla sin perder historial.'
          : 'Esta categoría tiene gastos, plantillas o presupuestos asociados. Archívala en lugar de borrarla.'
      );
    }
    this.state.customCategories = this.state.customCategories.filter((c) => c.id !== id);
    this.logActivity(actor, 'delete', 'categoria', id, `Eliminó categoría "${name}"`);
    this.emit();
  }

  async saveMemberCategoryPreferences(
    _hid: string,
    uid: string,
    prefs: { selectorVersion: number; visibleCategoryIds: string[] }
  ): Promise<void> {
    const deduped: string[] = [];
    const seen = new Set<string>();
    for (const rawId of prefs.visibleCategoryIds) {
      if (deduped.length >= MAX_VISIBLE_SELECTOR_CATEGORIES) break;
      if (typeof rawId === 'string' && isValidSelectorCategoryId(rawId) && !seen.has(rawId)) {
        seen.add(rawId);
        deduped.push(rawId);
      }
    }
    this.state.memberPreferences[uid] = {
      uid,
      selectorVersion: Math.max(1, Math.round(Number(prefs.selectorVersion) || CATEGORY_SELECTOR_PREFS_VERSION)),
      visibleCategoryIds: deduped,
      updatedAt: new Date().toISOString(),
    };
    this.emit();
  }

  async ensureInitialVisibleCategoriesSetup(
    _hid: string,
    uid: string,
    _actor: UserProfileInput
  ): Promise<MemberCategoryPreferences> {
    const existing = this.state.memberPreferences[uid];
    if (existing && existing.selectorVersion >= CATEGORY_SELECTOR_PREFS_VERSION) {
      return { ...existing, visibleCategoryIds: [...existing.visibleCategoryIds] };
    }

    const now = new Date().toISOString();
    const plan = resolveInitialVisibleCategoriesPlan(this.state.customCategories);
    for (const { id, suggestion, order } of plan.missingSuggestionsToCreate) {
      if (!this.state.customCategories.some((c) => c.id === id)) {
        this.state.customCategories.push({
          id,
          name: suggestion.name,
          color: suggestion.color.toUpperCase(),
          icon: suggestion.icon,
          order,
          archived: false,
          csvKeywords: suggestion.csvKeywords,
          createdAt: now,
          updatedAt: now,
        });
      }
    }

    const saved: MemberCategoryPreferences = {
      uid,
      selectorVersion: CATEGORY_SELECTOR_PREFS_VERSION,
      visibleCategoryIds: [...plan.orderedVisibleIds],
      updatedAt: now,
    };
    this.state.memberPreferences[uid] = saved;
    this.emit();
    return { ...saved, visibleCategoryIds: [...saved.visibleCategoryIds] };
  }

  async upsertInitialCost(
    _hid: string,
    cost: Omit<InitialCost, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    actor: UserProfileInput
  ): Promise<string> {
    const now = new Date().toISOString();
    const id = cost.id || `ic_${Date.now()}`;
    if (cost.id) {
      this.state.initialCosts = this.state.initialCosts.map((c) =>
        c.id === id ? { ...c, ...cost, id, updatedAt: now } : c
      );
      this.logActivity(actor, 'update', 'gasto_inicial', id, `Editó "${cost.concept}" (${cost.amount} €)`);
    } else {
      this.state.initialCosts.push({ ...cost, id, createdAt: now, updatedAt: now });
      this.logActivity(actor, 'create', 'gasto_inicial', id, `Añadió "${cost.concept}"`);
    }
    this.emit();
    return id;
  }

  async restoreInitialCost(_hid: string, cost: InitialCost, actor: UserProfileInput): Promise<void> {
    const clean: InitialCost = {
      ...cost,
      updatedAt: new Date().toISOString(),
    };
    this.state.initialCosts = [
      ...this.state.initialCosts.filter((c) => c.id !== cost.id),
      clean,
    ];
    this.logActivity(actor, 'create', 'gasto_inicial', cost.id, `Restauró "${cost.concept}"`);
    this.emit();
  }

  async deleteInitialCost(_hid: string, id: string, concept: string, actor: UserProfileInput): Promise<void> {
    this.state.initialCosts = this.state.initialCosts.filter((c) => c.id !== id);
    this.logActivity(actor, 'delete', 'gasto_inicial', id, `Eliminó "${concept}"`);
    this.emit();
  }

  async toggleChecklistItem(
    _hid: string,
    item: ChecklistItem,
    done: boolean,
    actor: UserProfileInput
  ): Promise<void> {
    const today = getTodayLocalISO();
    this.state.checklist = this.state.checklist.map((c) =>
      c.id === item.id
        ? { ...c, done, doneBy: done ? actor.uid : '', doneAt: done ? today : '', updatedAt: new Date().toISOString() }
        : c
    );
    this.logActivity(
      actor,
      'update',
      'checklist',
      item.id,
      `${done ? 'Completó' : 'Reabrió'} "${item.text.slice(0, 60)}"`
    );
    this.emit();
  }

  async addChecklistItem(
    _hid: string,
    text: string,
    group: string,
    order: number,
    actor: UserProfileInput
  ): Promise<string> {
    const now = new Date().toISOString();
    const id = `cl_${Date.now()}`;
    this.state.checklist.push({
      id,
      text: text.trim(),
      done: false,
      doneBy: '',
      doneAt: '',
      group: group || 'Personalizado',
      order,
      createdAt: now,
      updatedAt: now,
    });
    this.logActivity(actor, 'create', 'checklist', id, `Añadió tarea "${text.slice(0, 60)}"`);
    this.emit();
    return id;
  }

  async deleteChecklistItem(_hid: string, id: string, text: string, actor: UserProfileInput): Promise<void> {
    this.state.checklist = this.state.checklist.filter((c) => c.id !== id);
    this.logActivity(actor, 'delete', 'checklist', id, `Eliminó tarea "${text.slice(0, 60)}"`);
    this.emit();
  }

  async upsertFurnitureItem(
    _hid: string,
    item: Omit<FurnitureItem, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    actor: UserProfileInput
  ): Promise<string> {
    const now = new Date().toISOString();
    const id = item.id || `fur_${Date.now()}`;
    if (item.id) {
      this.state.items = this.state.items.map((it) =>
        it.id === id ? { ...it, ...item, id, updatedAt: now } : it
      );
      this.logActivity(actor, 'update', 'mobiliario', id, `Editó "${item.name}"`);
    } else {
      this.state.items.push({ ...item, id, createdAt: now, updatedAt: now });
      this.logActivity(actor, 'create', 'mobiliario', id, `Añadió mueble "${item.name}"`);
    }
    this.emit();
    return id;
  }

  async restoreFurnitureItem(_hid: string, item: FurnitureItem, actor: UserProfileInput): Promise<void> {
    this.state.items.push(item);
    this.logActivity(actor, 'create', 'mobiliario', item.id, `Restauró "${item.name}"`);
    this.emit();
  }

  async updateFurnitureStatus(
    _hid: string,
    item: FurnitureItem,
    status: FurnitureStatus,
    actor: UserProfileInput
  ): Promise<void> {
    this.state.items = this.state.items.map((it) =>
      it.id === item.id ? { ...it, status, updatedAt: new Date().toISOString() } : it
    );
    this.logActivity(actor, 'update', 'mobiliario', item.id, `Marcó "${item.name}" como ${status}`);
    this.emit();
  }

  async deleteFurnitureItem(_hid: string, id: string, name: string, actor: UserProfileInput): Promise<void> {
    this.state.items = this.state.items.filter((it) => it.id !== id);
    this.logActivity(actor, 'delete', 'mobiliario', id, `Eliminó "${name}"`);
    this.emit();
  }

  async deleteFurnitureItemsBulk(
    _hid: string,
    items: Array<{ id: string; name: string }>,
    actor: UserProfileInput
  ): Promise<void> {
    if (items.length === 0) return;
    const ids = new Set(items.map((it) => it.id));
    this.state.items = this.state.items.filter((it) => !ids.has(it.id));
    this.logActivity(
      actor,
      'delete',
      'mobiliario',
      items[0].id,
      `Eliminó ${items.length} artículos de mobiliario`
    );
    this.emit();
  }

  async upsertRecurring(
    _hid: string,
    rec: Omit<RecurringExpense, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    actor: UserProfileInput
  ): Promise<string> {
    const now = new Date().toISOString();
    const id = rec.id || `rec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const startMonth = isValidMonthKey(rec.startMonth) ? rec.startMonth : '';
    const renewalDate =
      typeof rec.renewalDate === 'string' && isValidLocalDateISO(rec.renewalDate)
        ? rec.renewalDate
        : undefined;
    const cleanSplitRule = sanitizeRecurringSplitRule(rec.splitRule);
    const cleanRec = {
      ...rec,
      ...(startMonth ? { startMonth } : { startMonth: '' }),
      ...(renewalDate ? { renewalDate } : { renewalDate: undefined }),
      splitRule: cleanSplitRule,
    };
    if (rec.id) {
      this.state.recurring = this.state.recurring.map((r) => {
        if (r.id !== id) return r;
        const preservedSkipped =
          rec.skippedMonths !== undefined
            ? sanitizeSkippedMonths(rec.skippedMonths)
            : r.skippedMonths;
        return {
          ...r,
          ...cleanRec,
          ...(preservedSkipped && preservedSkipped.length > 0
            ? { skippedMonths: preservedSkipped }
            : { skippedMonths: undefined }),
          id,
          updatedAt: now,
        };
      });
      this.logActivity(actor, 'update', 'recurrente', id, `Editó plantilla "${rec.concept}"`);
    } else {
      const initialSkipped = sanitizeSkippedMonths(rec.skippedMonths);
      this.state.recurring.push({
        ...cleanRec,
        ...(initialSkipped.length > 0 ? { skippedMonths: initialSkipped } : {}),
        id,
        createdAt: now,
        updatedAt: now,
      });
      this.logActivity(actor, 'create', 'recurrente', id, `Creó plantilla "${rec.concept}"`);
    }
    this.emit();
    return id;
  }

  async addHabitualRecurringTemplates(
    _hid: string,
    presets: readonly RecurringCatalogPreset[],
    actor: UserProfileInput
  ): Promise<number> {
    if (presets.length === 0) return 0;
    const now = new Date().toISOString();
    let addedCount = 0;
    const seenIds = new Set<string>();

    for (const preset of presets) {
      if (seenIds.has(preset.id)) continue;
      seenIds.add(preset.id);
      if (findMatchingRecurringForPreset(preset, this.state.recurring)) continue;
      this.state.recurring.push({
        id: preset.id,
        concept: preset.concept,
        category: preset.category,
        amount: 0,
        frequency: preset.frequency,
        dayOfMonth: 1,
        splitOverride: null,
        paidByDefault: COMMON_ACCOUNT_ID,
        active: false,
        createdAt: now,
        updatedAt: now,
      });
      addedCount++;
    }

    if (addedCount > 0) {
      this.logActivity(
        actor,
        'create',
        'recurrente',
        presets[0].id,
        `Añadió ${addedCount} ${addedCount === 1 ? 'plantilla habitual' : 'plantillas habituales'}`
      );
      this.emit();
    }
    return addedCount;
  }

  async deleteRecurring(_hid: string, id: string, concept: string, actor: UserProfileInput): Promise<void> {
    this.state.recurring = this.state.recurring.filter((r) => r.id !== id);
    this.logActivity(actor, 'delete', 'recurrente', id, `Eliminó plantilla "${concept}"`);
    this.emit();
  }

  async setRecurringMonthSkipped(
    _hid: string,
    recurringId: string,
    monthKey: string,
    skipped: boolean,
    actor: UserProfileInput
  ): Promise<void> {
    if (!isValidMonthKey(monthKey)) {
      throw new Error('Mes no válido para registrar la omisión.');
    }
    this.assertMonthNotClosed(monthKey);
    const existing = this.state.recurring.find((r) => r.id === recurringId);
    if (!existing) {
      throw new Error('No se encontró la plantilla recurrente.');
    }
    const currentList = sanitizeSkippedMonths(existing.skippedMonths);
    const nextList = skipped
      ? sanitizeSkippedMonths([...currentList, monthKey])
      : currentList.filter((m) => m !== monthKey);

    if (currentList.join(',') === nextList.join(',')) return;

    const now = new Date().toISOString();
    this.state.recurring = this.state.recurring.map((r) => {
      if (r.id !== recurringId) return r;
      const updated: RecurringExpense = { ...r, updatedAt: now };
      if (nextList.length > 0) {
        updated.skippedMonths = nextList;
      } else {
        delete updated.skippedMonths;
      }
      return updated;
    });
    this.logActivity(
      actor,
      'update',
      'recurrente',
      recurringId,
      skipped
        ? `Marcó "${existing.concept}" como no producido en ${monthKey}`
        : `Deshizo la omisión de "${existing.concept}" en ${monthKey}`
    );
    this.emit();
  }

  async generateMonthTransactions(
    _hid: string,
    monthKey: string,
    missing: RecurringExpense[],
    defaultSplitPctA: number,
    actor: UserProfileInput,
    options?: { resolveSplitPct?: (rec: RecurringExpense) => number }
  ): Promise<number> {
    if (missing.length === 0 || !isValidMonthKey(monthKey)) return 0;
    this.assertMonthNotClosed(monthKey);
    const now = new Date().toISOString();
    let createdCount = 0;

    for (const rec of missing) {
      if (!isRecurringDueInMonth(rec, monthKey)) continue;
      const detId = buildDeterministicRecurringTxId(monthKey, rec.id);
      const alreadyExists = this.state.transactions.some(
        (t) =>
          t.id === detId ||
          (t.monthKey === monthKey && t.recurringId === rec.id && !t.isPrivate)
      );
      if (alreadyExists) continue;

      const resolvedPct = options?.resolveSplitPct
        ? clampSplitPct(options.resolveSplitPct(rec), defaultSplitPctA)
        : rec.splitOverride !== null && rec.splitOverride !== undefined
          ? clampSplitPct(rec.splitOverride, defaultSplitPctA)
          : clampSplitPct(defaultSplitPctA, 50);

      const paidBy = rec.paidByDefault || COMMON_ACCOUNT_ID;
      this.state.transactions.push({
        id: detId,
        monthKey,
        concept: rec.concept,
        category: rec.category,
        amount: rec.amount,
        date: clampDateForMonth(monthKey, rec.dayOfMonth),
        paidBy,
        recurringId: rec.id,
        splitPctA: resolvedPct,
        isSettlement: false,
        settlementTo: '',
        isPrivate: false,
        createdBy: actor.uid,
        notes: 'Generado desde plantilla recurrente',
        ...(paidBy === COMMON_ACCOUNT_ID ? { chargeConfirmed: false } : {}),
        createdAt: now,
        updatedAt: now,
      });
      createdCount++;
    }

    if (createdCount === 0) return 0;
    this.logActivity(
      actor,
      'create',
      'gastos_mes',
      monthKey,
      `Generó ${createdCount} gastos recurrentes para ${monthKey}`
    );
    this.emit();
    return createdCount;
  }

  async upsertTransaction(
    _hid: string,
    tx: Omit<Transaction, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    actor: UserProfileInput
  ): Promise<string> {
    this.assertMonthNotClosed(tx.monthKey);
    const existingPrev = tx.id ? this.state.transactions.find((t) => t.id === tx.id) : undefined;
    if (existingPrev && existingPrev.monthKey !== tx.monthKey) {
      this.assertMonthNotClosed(existingPrev.monthKey);
    }
    const now = new Date().toISOString();
    const id = tx.id || `tx_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const isPrivate = Boolean(tx.isPrivate) && !tx.isSettlement;
    const ownerUid = tx.id ? (tx.createdBy || actor.uid) : actor.uid;
    const normalizedTx = {
      ...tx,
      splitPctA: clampSplitPct(tx.splitPctA, 50),
      isPrivate,
      createdBy: ownerUid,
      paidBy: isPrivate
        ? ownerUid
        : tx.paidBy === 'comun' || !tx.paidBy
          ? COMMON_ACCOUNT_ID
          : tx.paidBy,
      settlementTo: isPrivate ? '' : tx.settlementTo,
    };
    if (tx.id) {
      this.state.transactions = this.state.transactions.map((t) =>
        t.id === id ? { ...t, ...normalizedTx, id, updatedAt: now } : t
      );
      if (!isPrivate) {
        this.logActivity(actor, 'update', 'gasto', id, `Editó "${tx.concept}" (${tx.amount} €)`);
      }
    } else {
      this.state.transactions.push({ ...normalizedTx, id, createdAt: now, updatedAt: now });
      if (!isPrivate) {
        this.logActivity(
          actor,
          'create',
          tx.isSettlement ? 'liquidacion' : 'gasto',
          id,
          `${tx.isSettlement ? 'Registró liquidación' : 'Añadió gasto'} "${tx.concept}" (${tx.amount} €)`
        );
      }
    }
    this.emit();
    return id;
  }

  async confirmTransactionCharge(
    _hid: string,
    txId: string,
    actor: UserProfileInput
  ): Promise<{ alreadyConfirmed: boolean }> {
    const existing = this.state.transactions.find((t) => t.id === txId);
    if (!existing) return { alreadyConfirmed: true };
    this.assertMonthNotClosed(existing.monthKey);
    if (existing.chargeConfirmed !== false) {
      return { alreadyConfirmed: true };
    }
    const now = new Date().toISOString();
    this.state.transactions = this.state.transactions.map((t) =>
      t.id === txId ? { ...t, chargeConfirmed: true, updatedAt: now } : t
    );
    if (!existing.isPrivate) {
      this.logActivity(
        actor,
        'update',
        'gasto',
        txId,
        `Confirmó el cargo de "${existing.concept}" (${existing.amount} €)`
      );
    }
    this.emit();
    return { alreadyConfirmed: false };
  }

  async restoreTransaction(_hid: string, tx: Transaction, actor: UserProfileInput): Promise<void> {
    this.assertMonthNotClosed(tx.monthKey);
    const isPrivate = Boolean(tx.isPrivate) && !tx.isSettlement;
    const originalCreator = tx.createdBy || actor.uid;
    const restored: Transaction = {
      ...tx,
      splitPctA: clampSplitPct(tx.splitPctA, 50),
      isPrivate,
      isSettlement: isPrivate ? false : Boolean(tx.isSettlement),
      settlementTo: isPrivate ? '' : tx.settlementTo,
      createdBy: originalCreator,
      paidBy: isPrivate ? originalCreator : tx.paidBy,
      updatedAt: new Date().toISOString(),
    };
    this.state.transactions = [
      ...this.state.transactions.filter((t) => t.id !== tx.id),
      restored,
    ];
    if (!isPrivate) {
      this.logActivity(actor, 'create', 'gasto', tx.id, `Restauró "${tx.concept}"`);
    }
    this.emit();
  }

  async deleteTransaction(
    _hid: string,
    id: string,
    concept: string,
    actor: UserProfileInput,
    options?: { isPrivate?: boolean }
  ): Promise<void> {
    const existing = this.state.transactions.find((t) => t.id === id);
    if (existing) {
      this.assertMonthNotClosed(existing.monthKey);
    }
    const wasPrivate = options?.isPrivate ?? Boolean(existing?.isPrivate);
    this.state.transactions = this.state.transactions.filter((t) => t.id !== id);
    if (!wasPrivate) {
      this.logActivity(actor, 'delete', 'gasto', id, `Eliminó "${concept}"`);
    }
    this.emit();
  }

  async deleteTransactionsBulk(
    _hid: string,
    items: Array<{ id: string; concept: string; isPrivate?: boolean }>,
    actor: UserProfileInput
  ): Promise<void> {
    if (items.length === 0) return;
    const ids = new Set(items.map((tx) => tx.id));
    for (const existing of this.state.transactions) {
      if (ids.has(existing.id)) {
        this.assertMonthNotClosed(existing.monthKey);
      }
    }
    const publicItems = items.filter((item) => {
      const existing = this.state.transactions.find((t) => t.id === item.id);
      return !(item.isPrivate ?? existing?.isPrivate);
    });
    this.state.transactions = this.state.transactions.filter((t) => !ids.has(t.id));
    if (publicItems.length > 0) {
      this.logActivity(
        actor,
        'delete',
        'gasto',
        publicItems[0].id,
        `Eliminó ${publicItems.length} movimientos`
      );
    }
    this.emit();
  }

  async importBankTransactions(
    _hid: string,
    items: BankCsvImportItem[],
    actor: UserProfileInput
  ): Promise<number> {
    if (items.length === 0) return 0;
    const now = new Date().toISOString();
    let sharedCount = 0;
    for (const item of items) {
      const isPrivate = Boolean(item.isPrivate);
      if (!isPrivate) sharedCount += 1;
      this.state.transactions.push({
        id: `tx_csv_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        monthKey: item.monthKey,
        concept: item.concept,
        category: item.category,
        amount: Math.max(0, Number(item.amount) || 0),
        date: item.date,
        paidBy: isPrivate ? actor.uid : item.paidBy || COMMON_ACCOUNT_ID,
        recurringId: null,
        splitPctA: clampSplitPct(item.splitPctA, 50),
        isSettlement: false,
        settlementTo: '',
        isPrivate,
        createdBy: actor.uid,
        notes: item.notes || '',
        createdAt: now,
        updatedAt: now,
      });
    }
    if (sharedCount > 0) {
      this.logActivity(
        actor,
        'import',
        'gasto',
        `csv_${Date.now()}`,
        `Importó ${sharedCount} movimientos desde CSV bancario`
      );
    }
    this.emit();
    return items.length;
  }

  async saveBudget(
    _hid: string,
    monthKey: string,
    limits: MonthlyBudget['limits'],
    actor: UserProfileInput
  ): Promise<void> {
    this.assertMonthNotClosed(monthKey);
    const sysLimits: MonthlyBudget['limits'] = {};
    for (const [k, v] of Object.entries(limits ?? {})) {
      if (isSystemExpenseCategory(k) && typeof v === 'number' && Number.isFinite(v) && v >= 0) {
        sysLimits[k] = roundCents(v);
      }
    }
    this.state.budgets[monthKey] = {
      monthKey,
      limits: sysLimits,
      updatedAt: new Date().toISOString(),
    };
    this.logActivity(actor, 'update', 'presupuesto', monthKey, `Actualizó presupuestos de ${monthKey}`);
    this.emit();
  }

  async saveAllBudgets(
    _hid: string,
    monthKey: string,
    limits: Record<string, number>,
    customCategoryIds: string[],
    actor: UserProfileInput
  ): Promise<void> {
    this.assertMonthNotClosed(monthKey);
    const now = new Date().toISOString();
    const sysLimits: MonthlyBudget['limits'] = {};
    for (const [key, val] of Object.entries(limits)) {
      if (isSystemExpenseCategory(key) && Number.isFinite(val) && val >= 0) {
        sysLimits[key] = roundCents(val);
      }
    }
    this.state.budgets[monthKey] = {
      monthKey,
      limits: sysLimits,
      updatedAt: now,
    };

    const nextCustom: CategoryBudgetLimit[] = this.state.categoryBudgets.filter(
      (b) => !(b.monthKey === monthKey && customCategoryIds.includes(b.categoryId))
    );
    for (const catId of customCategoryIds) {
      if (!isCustomCategoryId(catId)) continue;
      const hasExplicit = Object.prototype.hasOwnProperty.call(limits, catId);
      const rawVal = hasExplicit ? limits[catId] : undefined;
      const val = typeof rawVal === 'number' ? rawVal : NaN;
      if (hasExplicit && Number.isFinite(val) && val >= 0) {
        nextCustom.push({
          id: buildCategoryBudgetDocId(monthKey, catId),
          monthKey,
          categoryId: catId,
          limit: roundCents(val),
          updatedAt: now,
        });
      }
    }
    this.state.categoryBudgets = nextCustom;
    this.logActivity(actor, 'update', 'presupuesto', monthKey, `Actualizó presupuestos de ${monthKey}`);
    this.emit();
  }

  async closeMonth(
    _hid: string,
    closure: Omit<MonthClosure, 'closedAt'>,
    actor: UserProfileInput
  ): Promise<void> {
    this.state.monthClosures = [
      ...this.state.monthClosures.filter((c) => c.monthKey !== closure.monthKey),
      { ...closure, closedAt: new Date().toISOString() },
    ];
    this.logActivity(
      actor,
      'close_month',
      'cierre_mes',
      closure.monthKey,
      `Cerró el mes ${closure.monthKey} (${closure.settlementText})`
    );
    this.emit();
  }

  async reopenMonth(_hid: string, monthKey: string, actor: UserProfileInput): Promise<void> {
    this.state.monthClosures = this.state.monthClosures.filter((c) => c.monthKey !== monthKey);
    this.logActivity(actor, 'reopen_month', 'cierre_mes', monthKey, `Desbloqueó el mes ${monthKey}`);
    this.emit();
  }

  async upsertGoal(
    _hid: string,
    goal: Omit<SavingsGoal, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    actor: UserProfileInput
  ): Promise<string> {
    const now = new Date().toISOString();
    const id = goal.id || `goal_${Date.now()}`;
    if (goal.id) {
      this.state.goals = this.state.goals.map((g) =>
        g.id === id ? { ...g, ...goal, id, updatedAt: now } : g
      );
      this.logActivity(actor, 'update', 'meta', id, `Editó meta "${goal.name}"`);
    } else {
      this.state.goals.push({ ...goal, id, createdAt: now, updatedAt: now });
      this.logActivity(actor, 'create', 'meta', id, `Creó meta "${goal.name}"`);
    }
    this.emit();
    return id;
  }

  async deleteGoal(_hid: string, id: string, name: string, actor: UserProfileInput): Promise<void> {
    this.state.goals = this.state.goals.filter((g) => g.id !== id);
    this.logActivity(actor, 'delete', 'meta', id, `Eliminó meta "${name}"`);
    this.emit();
  }

  async deleteGoalWithMovements(
    _hid: string,
    id: string,
    name: string,
    actor: UserProfileInput
  ): Promise<void> {
    const removedMovements = this.state.goalMovements.filter((m) => m.goalId === id).length;
    this.state.goals = this.state.goals.filter((g) => g.id !== id);
    this.state.goalMovements = this.state.goalMovements.filter((m) => m.goalId !== id);
    this.logActivity(
      actor,
      'delete',
      'meta',
      id,
      `Eliminó meta "${name}" y sus ${removedMovements} movimientos`
    );
    this.emit();
  }

  async addGoalMovement(
    _hid: string,
    movement: Omit<GoalMovement, 'id' | 'createdAt'>,
    goalName: string,
    actor: UserProfileInput
  ): Promise<string> {
    const id = `gm_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    this.state.goalMovements.push({
      ...movement,
      id,
      createdAt: new Date().toISOString(),
    });
    const verb = movement.amount > 0 ? 'Aportó' : 'Retiró';
    this.logActivity(actor, 'create', 'ahorro', id, `${verb} ${Math.abs(movement.amount)} € en "${goalName}"`);
    this.emit();
    return id;
  }

  async deleteGoalMovement(_hid: string, id: string, goalName: string, actor: UserProfileInput): Promise<void> {
    this.state.goalMovements = this.state.goalMovements.filter((m) => m.id !== id);
    this.logActivity(actor, 'delete', 'ahorro', id, `Eliminó movimiento en "${goalName}"`);
    this.emit();
  }

  async saveSavingsPlan(
    _hid: string,
    plan: {
      monthKey: string;
      targetAmount: number;
      allocations: SavingsPlanAllocation[];
      adjustmentKind?: SavingsPlanAdjustmentKind;
      extraAmount?: number;
    },
    actor: UserProfileInput
  ): Promise<void> {
    if (!isValidMonthKey(plan.monthKey)) {
      throw new Error('Mes inválido para el plan de ahorro.');
    }
    const goalsById = new Map(this.state.goals.map((g) => [g.id, g]));
    const cleanTarget = roundCents(Math.max(0, Number(plan.targetAmount) || 0));
    const cleanAllocations = sanitizeSavingsPlanAllocations(plan.allocations, goalsById);
    const cleanKind =
      plan.adjustmentKind === 'ajuste' || plan.adjustmentKind === 'extra'
        ? plan.adjustmentKind
        : undefined;
    const cleanExtra =
      typeof plan.extraAmount === 'number' && Number.isFinite(plan.extraAmount) && plan.extraAmount > 0
        ? roundCents(plan.extraAmount)
        : undefined;
    const isUpdate = Boolean(this.state.savingsPlans[plan.monthKey]);
    this.state.savingsPlans = {
      ...this.state.savingsPlans,
      [plan.monthKey]: {
        monthKey: plan.monthKey,
        targetAmount: cleanTarget,
        allocations: cleanAllocations,
        ...(cleanKind ? { adjustmentKind: cleanKind } : {}),
        ...(cleanExtra ? { extraAmount: cleanExtra } : {}),
        updatedBy: actor.uid,
        updatedAt: new Date().toISOString(),
      },
    };
    this.logActivity(
      actor,
      isUpdate ? 'update' : 'create',
      'plan_ahorro',
      plan.monthKey,
      `${isUpdate ? 'Actualizó' : 'Guardó'} plan de ahorro de ${plan.monthKey} (${cleanTarget} €)`
    );
    this.emit();
  }

  async deleteSavingsPlan(_hid: string, monthKey: string, actor: UserProfileInput): Promise<void> {
    if (!isValidMonthKey(monthKey)) return;
    if (!this.state.savingsPlans[monthKey]) return;
    const next = { ...this.state.savingsPlans };
    delete next[monthKey];
    this.state.savingsPlans = next;
    this.logActivity(actor, 'delete', 'plan_ahorro', monthKey, `Eliminó plan de ahorro de ${monthKey}`);
    this.emit();
  }

  async upsertShoppingItem(
    _hid: string,
    item: {
      id?: string;
      text: string;
      qty: number;
      unit?: string;
      done: boolean;
      catalogId?: string;
      brand?: string;
      format?: string;
      section?: ShoppingSection;
      sourceType?: ShoppingSourceType;
    },
    actor: UserProfileInput
  ): Promise<string> {
    const now = new Date().toISOString();
    const id = item.id || `shop_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const cleanText = item.text.trim().slice(0, MAX_LENGTHS.shoppingText);
    const cleanQty = roundCents(Math.max(0.01, Math.min(999, Number(item.qty) || 1)));
    const cleanUnit = normalizeShoppingUnit(item.unit);
    const cleanCatalogId = (item.catalogId || '').trim().slice(0, MAX_LENGTHS.shoppingCatalogId);
    const cleanBrand = (item.brand || '').trim().slice(0, MAX_LENGTHS.shoppingBrand);
    const cleanFormat = (item.format || '').trim().slice(0, MAX_LENGTHS.shoppingFormat);
    const cleanSection = normalizeShoppingSection(item.section);
    const cleanSourceType = normalizeShoppingSourceType(item.sourceType);
    if (item.id && this.state.shopping.some((s) => s.id === item.id)) {
      this.state.shopping = this.state.shopping.map((s) =>
        s.id === id
          ? {
              ...s,
              text: cleanText,
              qty: cleanQty,
              ...(cleanUnit ? { unit: cleanUnit } : { unit: '' }),
              done: Boolean(item.done),
              ...(cleanCatalogId ? { catalogId: cleanCatalogId } : {}),
              ...(cleanBrand ? { brand: cleanBrand } : {}),
              ...(cleanFormat ? { format: cleanFormat } : {}),
              ...(cleanSection ? { section: cleanSection } : {}),
              ...(cleanSourceType ? { sourceType: cleanSourceType } : {}),
              updatedAt: now,
            }
          : s
      );
    } else {
      this.state.shopping.push({
        id,
        text: cleanText,
        qty: cleanQty,
        ...(cleanUnit ? { unit: cleanUnit } : {}),
        done: Boolean(item.done),
        ...(cleanCatalogId ? { catalogId: cleanCatalogId } : {}),
        ...(cleanBrand ? { brand: cleanBrand } : {}),
        ...(cleanFormat ? { format: cleanFormat } : {}),
        ...(cleanSection ? { section: cleanSection } : {}),
        ...(cleanSourceType ? { sourceType: cleanSourceType } : {}),
        addedBy: actor.uid,
        createdAt: now,
        updatedAt: now,
      });
    }
    this.emit();
    return id;
  }

  async deleteShoppingItem(_hid: string, id: string): Promise<void> {
    this.state.shopping = this.state.shopping.filter((s) => s.id !== id);
    this.emit();
  }

  async deleteShoppingItemsBulk(_hid: string, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    const remove = new Set(ids);
    this.state.shopping = this.state.shopping.filter((s) => !remove.has(s.id));
    this.emit();
  }

  async commitShoppingCheckoutPhase1(
    _hid: string,
    input: ShoppingCheckoutPhase1Input,
    actor: UserProfileInput
  ): Promise<ShoppingCheckoutPhase1Result> {
    if (!isValidShoppingCheckoutId(input.checkoutId)) {
      throw new Error('Identificador de cierre de compra inválido.');
    }
    const cleanAmount = roundCents(Number(input.amount));
    if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
      throw new Error('Introduce un importe válido mayor que 0 €.');
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date) || !isValidMonthKey(input.monthKey)) {
      throw new Error('Fecha de compra inválida.');
    }

    const ordered = sortSnapshotsDeterministically(input.snapshots);
    if (ordered.length === 0) {
      return { status: 'all_modified_or_gone', skippedConcurrentIds: [], alreadyGoneIds: [] };
    }
    if (ordered.length > MAX_CHECKOUT_PENDING_ITEMS) {
      throw new Error(`El carro supera el máximo de ${MAX_CHECKOUT_PENDING_ITEMS} artículos por cierre.`);
    }

    const expenseId = buildCheckoutExpenseId(input.checkoutId);
    const existingTx = this.state.transactions.find((t) => t.id === expenseId);
    if (existingTx) {
      const existingCheckout = this.state.pendingShoppingCheckouts.find(
        (c) => c.id === input.checkoutId
      );
      return {
        status: 'already_committed',
        expenseId,
        pendingItemIds: existingCheckout ? [...existingCheckout.pendingItemIds] : [],
      };
    }

    this.assertMonthNotClosed(input.monthKey);

    const batch1 = ordered.slice(0, MAX_CHECKOUT_BATCH_ITEMS);
    const remainingSnapshots = ordered.slice(MAX_CHECKOUT_BATCH_ITEMS);
    const liveById = new Map(this.state.shopping.map((item) => [item.id, item]));

    const alreadyGoneIds: string[] = [];
    const deletedIds: string[] = [];
    const validRemainingIds: string[] = [];
    const skippedConcurrentIds: string[] = [];

    for (const expected of batch1) {
      const liveItem = liveById.get(expected.id);
      if (!liveItem) {
        alreadyGoneIds.push(expected.id);
        continue;
      }
      if (isShoppingItemUnchangedForCheckout(expected, liveItem)) {
        deletedIds.push(expected.id);
      } else {
        skippedConcurrentIds.push(expected.id);
      }
    }

    for (const expected of remainingSnapshots) {
      const liveItem = liveById.get(expected.id);
      if (!liveItem) {
        alreadyGoneIds.push(expected.id);
        continue;
      }
      if (isShoppingItemUnchangedForCheckout(expected, liveItem)) {
        validRemainingIds.push(expected.id);
      } else {
        skippedConcurrentIds.push(expected.id);
      }
    }

    if (alreadyGoneIds.length > 0) {
      return { status: 'overlap_conflict', alreadyGoneIds };
    }

    if (deletedIds.length === 0 && validRemainingIds.length === 0) {
      return {
        status: 'all_modified_or_gone',
        skippedConcurrentIds,
        alreadyGoneIds: [],
      };
    }

    const now = new Date().toISOString();
    const isPrivate = Boolean(input.isPrivate);
    const cleanConcept = (input.concept || 'Compra supermercado').trim().slice(0, MAX_LENGTHS.concept) || 'Compra supermercado';
    const cleanNotes = (input.notes || '').trim().slice(0, MAX_LENGTHS.notes);
    const safePaidBy = isPrivate
      ? actor.uid
      : input.paidBy === 'comun' || !input.paidBy
        ? COMMON_ACCOUNT_ID
        : input.paidBy;

    this.state.transactions.push({
      id: expenseId,
      monthKey: input.monthKey,
      concept: cleanConcept,
      category: 'supermercado',
      amount: cleanAmount,
      date: input.date,
      paidBy: safePaidBy,
      recurringId: null,
      splitPctA: clampSplitPct(input.splitPctA, 50),
      isSettlement: false,
      settlementTo: '',
      isPrivate,
      createdBy: actor.uid,
      notes: cleanNotes,
      createdAt: now,
      updatedAt: now,
    });

    if (!isPrivate) {
      this.logActivity(
        actor,
        'create',
        'gasto',
        expenseId,
        `Añadió gasto "${cleanConcept}" (${cleanAmount} €)`
      );
    }

    if (deletedIds.length > 0) {
      const delSet = new Set(deletedIds);
      this.state.shopping = this.state.shopping.filter((s) => !delSet.has(s.id));
    }

    if (validRemainingIds.length > 0) {
      this.state.pendingShoppingCheckouts = [
        ...this.state.pendingShoppingCheckouts.filter((c) => c.id !== input.checkoutId),
        {
          id: input.checkoutId,
          expenseId,
          monthKey: input.monthKey,
          amount: isPrivate ? 0 : cleanAmount,
          concept: isPrivate ? 'Compra privada' : cleanConcept,
          pendingItemIds: validRemainingIds,
          totalItemCount: ordered.length,
          isPrivate,
          createdBy: actor.uid,
          createdAt: now,
          updatedAt: now,
        },
      ];
    }

    this.emit();
    return {
      status: 'committed',
      expenseId,
      deletedIds,
      skippedConcurrentIds,
      pendingItemIds: validRemainingIds,
    };
  }

  async cleanupShoppingCheckoutBatch(
    _hid: string,
    checkoutId: string,
    snapshotsById?: Record<string, ShoppingCheckoutItemSnapshot>
  ): Promise<ShoppingCheckoutBatchCleanupResult> {
    if (!isValidShoppingCheckoutId(checkoutId)) {
      throw new Error('Identificador de limpieza inválido.');
    }
    const checkout = this.state.pendingShoppingCheckouts.find((c) => c.id === checkoutId);
    if (!checkout) {
      return {
        checkoutId,
        deletedIds: [],
        skippedConcurrentIds: [],
        alreadyGoneIds: [],
        remainingItemIds: [],
        completed: true,
      };
    }

    const batchIds = checkout.pendingItemIds.slice(0, MAX_CHECKOUT_BATCH_ITEMS);
    const remainingItemIds = checkout.pendingItemIds.slice(batchIds.length);
    const liveById = new Map(this.state.shopping.map((item) => [item.id, item]));

    const deletedIds: string[] = [];
    const skippedConcurrentIds: string[] = [];
    const alreadyGoneIds: string[] = [];

    for (const itemId of batchIds) {
      const liveItem = liveById.get(itemId);
      if (!liveItem) {
        alreadyGoneIds.push(itemId);
        continue;
      }
      const localSnap = snapshotsById?.[itemId];
      const safeToDelete = localSnap
        ? isShoppingItemUnchangedForCheckout(localSnap, liveItem)
        : isShoppingItemSafeForCrossDeviceCleanup(liveItem, checkout.createdAt);
      if (safeToDelete) {
        deletedIds.push(itemId);
      } else {
        skippedConcurrentIds.push(itemId);
      }
    }

    if (deletedIds.length > 0) {
      const delSet = new Set(deletedIds);
      this.state.shopping = this.state.shopping.filter((s) => !delSet.has(s.id));
    }

    const now = new Date().toISOString();
    if (remainingItemIds.length === 0) {
      this.state.pendingShoppingCheckouts = this.state.pendingShoppingCheckouts.filter(
        (c) => c.id !== checkoutId
      );
    } else {
      this.state.pendingShoppingCheckouts = this.state.pendingShoppingCheckouts.map((c) =>
        c.id === checkoutId ? { ...c, pendingItemIds: remainingItemIds, updatedAt: now } : c
      );
    }

    this.emit();
    return {
      checkoutId,
      deletedIds,
      skippedConcurrentIds,
      alreadyGoneIds,
      remainingItemIds,
      completed: remainingItemIds.length === 0,
    };
  }

  async dismissPendingShoppingCheckout(_hid: string, checkoutId: string): Promise<void> {
    this.state.pendingShoppingCheckouts = this.state.pendingShoppingCheckouts.filter(
      (c) => c.id !== checkoutId
    );
    this.emit();
  }

  async upsertShoppingCatalogItem(
    _hid: string,
    input: {
      text: string;
      defaultUnit?: string;
      favorite?: boolean;
      catalogId?: string;
      brand?: string;
      format?: string;
      section?: ShoppingSection;
      sourceType?: ShoppingSourceType;
      overwriteText?: boolean;
    },
    actor: UserProfileInput
  ): Promise<string> {
    const cleanText = input.text.trim().slice(0, MAX_LENGTHS.shoppingText);
    if (!cleanText) return '';
    const cleanCatalogId = (input.catalogId || '').trim().slice(0, MAX_LENGTHS.shoppingCatalogId);
    const cleanBrand = (input.brand || '').trim().slice(0, MAX_LENGTHS.shoppingBrand);
    const cleanFormat = (input.format || '').trim().slice(0, MAX_LENGTHS.shoppingFormat);
    const cleanSection = normalizeShoppingSection(input.section);
    const cleanSourceType = normalizeShoppingSourceType(input.sourceType);
    const id = buildShoppingCatalogId(cleanText, {
      catalogId: cleanCatalogId,
      brand: cleanBrand,
      format: cleanFormat,
    });
    const cleanUnit = normalizeShoppingUnit(input.defaultUnit);
    const now = new Date().toISOString();
    const existing = this.state.shoppingCatalog.find((c) => c.id === id);
    if (existing) {
      const nextText =
        !input.overwriteText &&
        existing.text &&
        normalizeShoppingText(existing.text) === normalizeShoppingText(cleanText)
          ? existing.text
          : cleanText;
      this.state.shoppingCatalog = this.state.shoppingCatalog.map((c) =>
        c.id === id
          ? {
              ...c,
              text: nextText,
              defaultUnit: cleanUnit || c.defaultUnit,
              usageCount: Math.min(100000, c.usageCount + 1),
              lastUsedAt: now,
              ...(typeof input.favorite === 'boolean' ? { favorite: input.favorite } : {}),
              ...(cleanCatalogId ? { catalogId: cleanCatalogId } : {}),
              ...(cleanBrand ? { brand: cleanBrand } : {}),
              ...(cleanFormat ? { format: cleanFormat } : {}),
              ...(cleanSection ? { section: cleanSection } : {}),
              ...(cleanSourceType ? { sourceType: cleanSourceType } : {}),
              updatedAt: now,
            }
          : c
      );
    } else {
      this.state.shoppingCatalog.push({
        id,
        text: cleanText,
        defaultUnit: cleanUnit,
        usageCount: 1,
        lastUsedAt: now,
        ...(typeof input.favorite === 'boolean' ? { favorite: input.favorite } : {}),
        ...(cleanCatalogId ? { catalogId: cleanCatalogId } : {}),
        ...(cleanBrand ? { brand: cleanBrand } : {}),
        ...(cleanFormat ? { format: cleanFormat } : {}),
        ...(cleanSection ? { section: cleanSection } : {}),
        ...(cleanSourceType ? { sourceType: cleanSourceType } : {}),
        createdBy: actor.uid,
        createdAt: now,
        updatedAt: now,
      });
    }
    this.emit();
    return id;
  }

  async toggleShoppingCatalogFavorite(_hid: string, id: string, favorite: boolean): Promise<void> {
    const now = new Date().toISOString();
    this.state.shoppingCatalog = this.state.shoppingCatalog.map((c) =>
      c.id === id ? { ...c, favorite: Boolean(favorite), updatedAt: now } : c
    );
    this.emit();
  }

  async deleteShoppingCatalogItem(_hid: string, id: string): Promise<void> {
    const cleanId = id.trim();
    if (!cleanId) return;
    this.state.shoppingCatalog = this.state.shoppingCatalog.filter((c) => c.id !== cleanId);
    this.emit();
  }

  async commitShoppingBulkImport(
    hid: string,
    input: ShoppingBulkImportCommitInput,
    actor: UserProfileInput
  ): Promise<ShoppingBulkImportCommitResult> {
    const now = new Date().toISOString();
    const committedRowIds: string[] = [];
    const committedCatalogKeysNeeded = new Set<string>();
    let createdCount = 0;
    let updatedCount = 0;

    if (input.toUpdate.length > 0) {
      const updatesById = new Map(input.toUpdate.map((u) => [u.id, u]));
      this.state.shopping = this.state.shopping.map((item) => {
        const upd = updatesById.get(item.id);
        if (!upd) return item;
        return {
          ...item,
          qty: roundCents(Math.max(0.01, Math.min(999, upd.qty))),
          ...(upd.section ? { section: upd.section } : {}),
          done: false,
          updatedAt: now,
        };
      });
      for (const upd of input.toUpdate) {
        committedRowIds.push(...upd.rowIds);
        updatedCount += 1;
        committedCatalogKeysNeeded.add(
          buildShoppingCatalogId(upd.text, {
            catalogId: upd.catalogId,
            brand: upd.brand,
            format: upd.format,
          })
        );
      }
    }

    for (let i = 0; i < input.toCreate.length; i++) {
      const it = input.toCreate[i];
      const cleanText = it.text.trim().slice(0, MAX_LENGTHS.shoppingText) || 'Producto';
      this.state.shopping.push({
        id: `shop_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
        text: cleanText,
        qty: roundCents(Math.max(0.01, Math.min(999, it.qty))),
        ...(it.unit ? { unit: normalizeShoppingUnit(it.unit) } : {}),
        done: false,
        ...(it.catalogId ? { catalogId: it.catalogId } : {}),
        ...(it.brand ? { brand: it.brand } : {}),
        ...(it.format ? { format: it.format } : {}),
        ...(it.section ? { section: it.section } : {}),
        ...(it.sourceType ? { sourceType: it.sourceType } : {}),
        addedBy: actor.uid,
        createdAt: now,
        updatedAt: now,
      });
      committedRowIds.push(...it.rowIds);
      createdCount += 1;
      committedCatalogKeysNeeded.add(
        buildShoppingCatalogId(cleanText, {
          catalogId: it.catalogId,
          brand: it.brand,
          format: it.format,
        })
      );
    }

    if (createdCount > 0 || updatedCount > 0) {
      this.emit();
    }

    const listWasEmpty = input.toCreate.length === 0 && input.toUpdate.length === 0;
    const committedCatalogKeys: string[] = [];
    for (const catOp of input.catalogToRemember) {
      if (!listWasEmpty && !committedCatalogKeysNeeded.has(catOp.catalogKey)) continue;
      await this.upsertShoppingCatalogItem(
        hid,
        {
          text: catOp.text,
          defaultUnit: catOp.defaultUnit,
          ...(catOp.catalogId ? { catalogId: catOp.catalogId } : {}),
          ...(catOp.brand ? { brand: catOp.brand } : {}),
          ...(catOp.format ? { format: catOp.format } : {}),
          ...(catOp.section ? { section: catOp.section } : {}),
          ...(catOp.sourceType ? { sourceType: catOp.sourceType } : {}),
        },
        actor
      );
      committedCatalogKeys.push(catOp.catalogKey);
    }

    return {
      committedRowIds,
      failedRowIds: [],
      createdCount,
      updatedCount,
      committedCatalogKeys,
      failedCatalogItems: [],
    };
  }

  async upsertShoppingTemplate(
    _hid: string,
    tpl: { id?: string; name: string; items: ShoppingTemplateItem[] },
    actor: UserProfileInput
  ): Promise<string> {
    const cleanName = tpl.name.trim().slice(0, MAX_LENGTHS.shoppingTemplateName);
    if (!cleanName) {
      throw new Error('Escribe un nombre para la lista reutilizable.');
    }
    const cleanItems = sanitizeShoppingTemplateItems(tpl.items);
    const now = new Date().toISOString();
    const id = tpl.id?.trim() || generateShoppingTemplateId();
    const existing = this.state.shoppingTemplates.find((t) => t.id === id);
    if (existing) {
      this.state.shoppingTemplates = this.state.shoppingTemplates.map((t) =>
        t.id === id ? { ...t, name: cleanName, items: cleanItems, updatedAt: now } : t
      );
    } else {
      this.state.shoppingTemplates.push({
        id,
        name: cleanName,
        items: cleanItems,
        createdBy: actor.uid,
        createdAt: now,
        updatedAt: now,
      });
    }
    this.emit();
    return id;
  }

  async deleteShoppingTemplate(_hid: string, id: string): Promise<void> {
    this.state.shoppingTemplates = this.state.shoppingTemplates.filter((t) => t.id !== id);
    this.emit();
  }

  async applyShoppingTemplate(
    _hid: string,
    plan: ApplyShoppingTemplatePlan,
    actor: UserProfileInput
  ): Promise<{ createdCount: number; updatedCount: number }> {
    const now = new Date().toISOString();
    const updatesById = new Map(plan.toUpdate.map((u) => [u.id, u]));
    if (updatesById.size > 0) {
      this.state.shopping = this.state.shopping.map((item) => {
        const upd = updatesById.get(item.id);
        if (!upd) return item;
        return {
          ...item,
          qty: roundCents(Math.max(0.01, Math.min(999, upd.qty))),
          ...(upd.section ? { section: upd.section } : {}),
          done: false,
          updatedAt: now,
        };
      });
    }
    for (let i = 0; i < plan.toCreate.length; i++) {
      const it = plan.toCreate[i];
      this.state.shopping.push({
        id: `shop_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 5)}`,
        text: it.text.trim().slice(0, MAX_LENGTHS.shoppingText) || 'Producto',
        qty: roundCents(Math.max(0.01, Math.min(999, it.qty))),
        ...(it.unit ? { unit: normalizeShoppingUnit(it.unit) } : {}),
        done: false,
        ...(it.catalogId ? { catalogId: it.catalogId } : {}),
        ...(it.brand ? { brand: it.brand } : {}),
        ...(it.format ? { format: it.format } : {}),
        ...(it.section ? { section: it.section } : {}),
        ...(it.sourceType ? { sourceType: it.sourceType } : {}),
        addedBy: actor.uid,
        createdAt: now,
        updatedAt: now,
      });
    }
    if (plan.toCreate.length > 0 || plan.toUpdate.length > 0) {
      this.emit();
    }
    return {
      createdCount: plan.toCreate.length,
      updatedCount: plan.toUpdate.length,
    };
  }

  async setShoppingSectionOverride(
    _hid: string,
    productKey: string,
    section: ShoppingSection,
    actor: UserProfileInput
  ): Promise<void> {
    const cleanKey = productKey.trim().slice(0, MAX_LENGTHS.shoppingOverrideKey);
    if (!/^[a-zA-Z0-9_-]{2,64}$/.test(cleanKey)) {
      throw new Error('Identificador de producto inválido para guardar la sección.');
    }
    const cleanSection = normalizeShoppingSection(section);
    if (!cleanSection) {
      throw new Error('Sección de supermercado no válida.');
    }
    const now = new Date().toISOString();
    const next: ShoppingSectionOverride = {
      id: cleanKey,
      productKey: cleanKey,
      section: cleanSection,
      updatedBy: actor.uid,
      updatedAt: now,
    };
    this.state.shoppingSectionOverrides = [
      ...this.state.shoppingSectionOverrides.filter((ov) => ov.productKey !== cleanKey && ov.id !== cleanKey),
      next,
    ];
    this.emit();
  }

  async clearShoppingSectionOverride(_hid: string, productKey: string): Promise<void> {
    const cleanKey = productKey.trim();
    this.state.shoppingSectionOverrides = this.state.shoppingSectionOverrides.filter(
      (ov) => ov.productKey !== cleanKey && ov.id !== cleanKey
    );
    this.emit();
  }

  async exportBackup(_hid: string, viewerUid: string): Promise<NidoBackupV1> {
    return {
      schemaVersion: 1,
      app: 'nido',
      exportedAt: new Date().toISOString(),
      householdName: this.state.household.name,
      settings: this.state.household.settings,
      ...(this.state.household.incomeConfig !== undefined
        ? { incomeConfig: this.state.household.incomeConfig }
        : {}),
      ...(this.state.household.expenseSplitRules !== undefined
        ? { expenseSplitRules: this.state.household.expenseSplitRules }
        : {}),
      ...(this.state.household.habitualSavingsPlan !== undefined
        ? { habitualSavingsPlan: this.state.household.habitualSavingsPlan }
        : {}),
      ...(typeof this.state.household.mudanzaCompleted === 'boolean'
        ? {
            mudanzaCompleted: this.state.household.mudanzaCompleted,
            mudanzaCompletedAt: this.state.household.mudanzaCompletedAt ?? null,
            mudanzaCompletedBy: this.state.household.mudanzaCompletedBy ?? null,
          }
        : {}),
      ...(this.state.household.csvKeywords ? { csvKeywords: this.state.household.csvKeywords } : {}),
      ...(this.state.household.categoryColors && Object.keys(this.state.household.categoryColors).length > 0
        ? { categoryColors: this.state.household.categoryColors }
        : {}),
      ...(this.state.household.commonAccountPlannedCategories &&
      this.state.household.commonAccountPlannedCategories.length > 0
        ? { commonAccountPlannedCategories: [...this.state.household.commonAccountPlannedCategories] }
        : {}),
      ...(this.state.household.commonAccountManualBalance
        ? { commonAccountManualBalance: { ...this.state.household.commonAccountManualBalance } }
        : {}),
      ...(this.state.household.commonAccountOpeningBalance
        ? { commonAccountOpeningBalance: { ...this.state.household.commonAccountOpeningBalance } }
        : {}),
      ...(this.state.household.savingsAccountOpeningBalance
        ? { savingsAccountOpeningBalance: { ...this.state.household.savingsAccountOpeningBalance } }
        : {}),
      ...(this.state.customCategories.length > 0
        ? {
            customCategories: this.state.customCategories.map(
              ({ createdAt: _c, updatedAt: _u, ...r }) => r
            ),
          }
        : {}),
      ...(this.state.categoryBudgets.length > 0
        ? {
            categoryBudgets: this.state.categoryBudgets.map(({ updatedAt: _u, ...r }) => r),
          }
        : {}),
      initialCosts: this.state.initialCosts.map(({ createdAt: _c, updatedAt: _u, ...r }) => r),
      checklist: this.state.checklist.map(({ createdAt: _c, updatedAt: _u, ...r }) => r),
      items: this.state.items.map(({ createdAt: _c, updatedAt: _u, ...r }) => r),
      recurring: this.state.recurring.map(({ createdAt: _c, updatedAt: _u, ...r }) => r),
      transactions: this.state.transactions
        .filter((t) => !t.isPrivate || t.createdBy === viewerUid)
        .map(({ createdAt: _c, updatedAt: _u, ...r }) => r),
      budgets: Object.values(this.state.budgets).map(({ updatedAt: _u, ...r }) => r),
      monthClosures: this.state.monthClosures.map(({ closedAt: _c, ...r }) => r),
      goals: this.state.goals.map(({ createdAt: _c, updatedAt: _u, ...r }) => r),
      goalMovements: this.state.goalMovements.map(({ createdAt: _c, ...r }) => r),
      ...(this.state.accountMovements.length > 0
        ? {
            accountMovements: this.state.accountMovements.map(
              ({ createdAt: _c, updatedAt: _u, pendingSync: _p, ...r }) => r
            ),
          }
        : {}),
      ...(Object.keys(this.state.savingsPlans).length > 0
        ? {
            savingsPlans: Object.values(this.state.savingsPlans)
              .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
              .map(({ updatedAt: _u, ...r }) => r),
          }
        : {}),
      shopping: this.state.shopping.map(({ createdAt: _c, updatedAt: _u, ...r }) => r),
      ...(this.state.shoppingCatalog.length > 0
        ? {
            shoppingCatalog: this.state.shoppingCatalog.map(
              ({ createdAt: _c, updatedAt: _u, ...r }) => r
            ),
          }
        : {}),
      ...(this.state.shoppingTemplates.length > 0
        ? {
            shoppingTemplates: this.state.shoppingTemplates.map(
              ({ createdAt: _c, updatedAt: _u, ...r }) => r
            ),
          }
        : {}),
      ...(this.state.shoppingSectionOverrides.length > 0
        ? {
            shoppingSectionOverrides: this.state.shoppingSectionOverrides.map(
              ({ updatedAt: _u, ...r }) => r
            ),
          }
        : {}),
    };
  }

  async importBackup(_hid: string, backup: NidoBackupV1, actor: UserProfileInput): Promise<void> {
    const now = new Date().toISOString();
    this.state.household.name = backup.householdName;
    this.state.household.settings = backup.settings;
    if (backup.incomeConfig !== undefined) {
      this.state.household.incomeConfig =
        backup.incomeConfig === null
          ? null
          : sanitizeHouseholdIncomeConfig(backup.incomeConfig, backup.settings);
    }
    if (backup.expenseSplitRules !== undefined) {
      this.state.household.expenseSplitRules =
        backup.expenseSplitRules === null
          ? null
          : sanitizeHouseholdExpenseSplitRules(backup.expenseSplitRules);
    }
    if (backup.habitualSavingsPlan !== undefined) {
      this.state.household.habitualSavingsPlan =
        backup.habitualSavingsPlan === null
          ? null
          : sanitizeHabitualSavingsPlan(backup.habitualSavingsPlan);
    }
    if (typeof backup.mudanzaCompleted === 'boolean') {
      this.state.household.mudanzaCompleted = backup.mudanzaCompleted;
      this.state.household.mudanzaCompletedAt = backup.mudanzaCompleted
        ? (backup.mudanzaCompletedAt ?? now)
        : null;
      this.state.household.mudanzaCompletedBy = backup.mudanzaCompleted
        ? (backup.mudanzaCompletedBy ?? actor.uid)
        : null;
    }
    if (backup.csvKeywords) {
      this.state.household.csvKeywords = { ...backup.csvKeywords };
    }
    if (backup.categoryColors) {
      this.state.household.categoryColors = { ...backup.categoryColors };
    }
    if (backup.commonAccountPlannedCategories !== undefined) {
      this.state.household.commonAccountPlannedCategories = sanitizePlannedCommonCategories(
        backup.commonAccountPlannedCategories
      );
    }
    if (backup.commonAccountManualBalance !== undefined) {
      this.state.household.commonAccountManualBalance =
        backup.commonAccountManualBalance === null
          ? null
          : sanitizeCommonAccountManualBalance(backup.commonAccountManualBalance);
    }
    if (backup.commonAccountOpeningBalance !== undefined) {
      this.state.household.commonAccountOpeningBalance =
        backup.commonAccountOpeningBalance === null
          ? null
          : sanitizeAccountOpeningBalance(backup.commonAccountOpeningBalance);
    }
    if (backup.savingsAccountOpeningBalance !== undefined) {
      this.state.household.savingsAccountOpeningBalance =
        backup.savingsAccountOpeningBalance === null
          ? null
          : sanitizeAccountOpeningBalance(backup.savingsAccountOpeningBalance);
    }
    if (Array.isArray(backup.customCategories)) {
      this.state.customCategories = backup.customCategories.map((c) => ({
        ...c,
        createdAt: now,
        updatedAt: now,
      }));
    }
    const alreadyClosedMonths = new Set(this.state.monthClosures.map((c) => c.monthKey));
    if (Array.isArray(backup.categoryBudgets)) {
      const preservedClosedCatBudgets = this.state.categoryBudgets.filter((b) =>
        alreadyClosedMonths.has(b.monthKey)
      );
      const importedCatBudgets = backup.categoryBudgets
        .filter((b) => !alreadyClosedMonths.has(b.monthKey))
        .map((b) => ({
          ...b,
          updatedAt: now,
        }));
      this.state.categoryBudgets = [...preservedClosedCatBudgets, ...importedCatBudgets];
    }
    this.state.initialCosts = backup.initialCosts.map((c) => ({ ...c, createdAt: now, updatedAt: now }));
    this.state.checklist = backup.checklist.map((c) => ({ ...c, createdAt: now, updatedAt: now }));
    this.state.items = backup.items.map((c) => ({ ...c, createdAt: now, updatedAt: now }));
    const existingRecurringById = new Map(this.state.recurring.map((r) => [r.id, r]));
    this.state.recurring = backup.recurring.map((c) => {
      const prevSkippedClosed = sanitizeSkippedMonths(
        existingRecurringById.get(c.id)?.skippedMonths
      ).filter((mk) => alreadyClosedMonths.has(mk));
      const importedSkippedOpen = sanitizeSkippedMonths(c.skippedMonths).filter(
        (mk) => !alreadyClosedMonths.has(mk)
      );
      const mergedSkipped = sanitizeSkippedMonths([...prevSkippedClosed, ...importedSkippedOpen]);
      const cleanRenewalDate =
        typeof c.renewalDate === 'string' && isValidLocalDateISO(c.renewalDate)
          ? c.renewalDate
          : '';
      const { renewalDate: _omitRenewal, ...restRecurring } = c;
      return {
        ...restRecurring,
        ...(cleanRenewalDate ? { renewalDate: cleanRenewalDate } : {}),
        ...(mergedSkipped.length > 0 ? { skippedMonths: mergedSkipped } : {}),
        createdAt: now,
        updatedAt: now,
      };
    });
    const preservedPrivateFromPartner = this.state.transactions.filter(
      (t) => t.isPrivate && t.createdBy !== actor.uid
    );
    const preservedClosedTxs = this.state.transactions.filter((t) =>
      alreadyClosedMonths.has(t.monthKey)
    );
    const importedTxs = backup.transactions
      .filter((c) => !alreadyClosedMonths.has(c.monthKey))
      .map((c) => ({
        ...c,
        isPrivate: Boolean(c.isPrivate),
        createdBy: c.createdBy || actor.uid,
        createdAt: now,
        updatedAt: now,
      }));
    const preservedById = new Map<string, Transaction>();
    for (const t of preservedClosedTxs) preservedById.set(t.id, t);
    for (const t of preservedPrivateFromPartner) {
      if (!preservedById.has(t.id)) preservedById.set(t.id, t);
    }
    for (const t of importedTxs) {
      if (!preservedById.has(t.id)) preservedById.set(t.id, t);
    }
    this.state.transactions = Array.from(preservedById.values());

    const nextBudgets: Record<string, MonthlyBudget> = {};
    for (const [mk, existingB] of Object.entries(this.state.budgets)) {
      if (alreadyClosedMonths.has(mk)) {
        nextBudgets[mk] = existingB;
      }
    }
    for (const b of backup.budgets) {
      if (alreadyClosedMonths.has(b.monthKey)) continue;
      const sysLimits: MonthlyBudget['limits'] = {};
      for (const [k, v] of Object.entries(b.limits ?? {})) {
        if (isSystemExpenseCategory(k) && typeof v === 'number' && Number.isFinite(v) && v >= 0) {
          sysLimits[k] = roundCents(v);
        }
      }
      nextBudgets[b.monthKey] = { monthKey: b.monthKey, limits: sysLimits, updatedAt: now };
    }
    this.state.budgets = nextBudgets;

    const closuresByMonth = new Map<string, MonthClosure>();
    for (const c of this.state.monthClosures) closuresByMonth.set(c.monthKey, c);
    for (const c of backup.monthClosures) {
      if (!closuresByMonth.has(c.monthKey)) {
        closuresByMonth.set(c.monthKey, { ...c, closedAt: now });
      }
    }
    this.state.monthClosures = Array.from(closuresByMonth.values());
    this.state.goals = backup.goals.map((g) => ({ ...g, createdAt: now, updatedAt: now }));
    this.state.goalMovements = backup.goalMovements.map((m) => ({ ...m, createdAt: now }));
    if (Array.isArray(backup.accountMovements)) {
      const preservedClosedAccMovs = this.state.accountMovements.filter((m) =>
        alreadyClosedMonths.has(m.monthKey)
      );
      const importedAccMovs = backup.accountMovements
        .filter((m) => !alreadyClosedMonths.has(m.monthKey))
        .map((m) => ({
          ...m,
          createdAt: now,
        }));
      const mergedAccMovs = new Map<string, AccountMovement>();
      for (const m of preservedClosedAccMovs) mergedAccMovs.set(m.id, m);
      for (const m of importedAccMovs) {
        if (!mergedAccMovs.has(m.id)) mergedAccMovs.set(m.id, m);
      }
      this.state.accountMovements = Array.from(mergedAccMovs.values());
    }
    if (Array.isArray(backup.savingsPlans)) {
      const goalsById = new Map(this.state.goals.map((g) => [g.id, g]));
      const nextPlans: Record<string, MonthlySavingsPlan> = {};
      for (const sp of backup.savingsPlans) {
        if (!isValidMonthKey(sp.monthKey)) continue;
        nextPlans[sp.monthKey] = {
          monthKey: sp.monthKey,
          targetAmount: roundCents(Math.max(0, Number(sp.targetAmount) || 0)),
          allocations: sanitizeSavingsPlanAllocations(sp.allocations, goalsById),
          ...(sp.adjustmentKind === 'ajuste' || sp.adjustmentKind === 'extra'
            ? { adjustmentKind: sp.adjustmentKind }
            : {}),
          ...(typeof sp.extraAmount === 'number' && sp.extraAmount > 0
            ? { extraAmount: roundCents(sp.extraAmount) }
            : {}),
          updatedBy: sp.updatedBy || actor.uid,
          updatedAt: now,
        };
      }
      this.state.savingsPlans = nextPlans;
    }
    if (Array.isArray(backup.shopping)) {
      this.state.shopping = backup.shopping.map((s) => ({
        ...s,
        addedBy: s.addedBy || actor.uid,
        createdAt: now,
        updatedAt: now,
      }));
    }
    if (Array.isArray(backup.shoppingCatalog)) {
      this.state.shoppingCatalog = backup.shoppingCatalog.map((c) => ({
        ...c,
        createdBy: c.createdBy || actor.uid,
        createdAt: now,
        updatedAt: now,
      }));
    }
    if (Array.isArray(backup.shoppingTemplates)) {
      this.state.shoppingTemplates = backup.shoppingTemplates.map((t) => ({
        ...t,
        items: sanitizeShoppingTemplateItems(t.items),
        createdBy: t.createdBy || actor.uid,
        createdAt: now,
        updatedAt: now,
      }));
    }
    if (Array.isArray(backup.shoppingSectionOverrides)) {
      this.state.shoppingSectionOverrides = backup.shoppingSectionOverrides.map((ov) => ({
        ...ov,
        id: ov.productKey || ov.id,
        productKey: ov.productKey || ov.id,
        updatedBy: actor.uid,
        updatedAt: now,
      }));
    }
    this.logActivity(actor, 'import', 'copia_json', this.state.household.id, 'Importó copia de seguridad JSON');
    this.emit();
  }
}
