import { formatEUR, getUpcomingChargesWithinDays } from '../domain/finance';
import type { LocalNoticeSettings } from '../domain/localNotifications';
import type { RecurringExpense, Transaction } from '../types/nido';
import { isNativePlatform } from './platform';

const NIDO_RECURRING_NOTIF_BASE_ID = 710_000;
const NIDO_CONTRIBUTION_NOTIF_ID = 720_001;
const MAX_SCHEDULED_BILL_NOTIFS = 30;

export type NativeNotifPermission = 'granted' | 'denied' | 'prompt' | 'unsupported';

async function loadLocalNotificationsPlugin() {
  const mod = await import('@capacitor/local-notifications');
  return mod.LocalNotifications;
}

export async function checkNativeNotificationPermission(): Promise<NativeNotifPermission> {
  if (!isNativePlatform()) return 'unsupported';
  try {
    const LocalNotifications = await loadLocalNotificationsPlugin();
    const res = await LocalNotifications.checkPermissions();
    if (res.display === 'granted') return 'granted';
    if (res.display === 'denied') return 'denied';
    return 'prompt';
  } catch {
    return 'unsupported';
  }
}

export async function requestNativeNotificationPermission(): Promise<NativeNotifPermission> {
  if (!isNativePlatform()) return 'unsupported';
  try {
    const LocalNotifications = await loadLocalNotificationsPlugin();
    const res = await LocalNotifications.requestPermissions();
    if (res.display === 'granted') return 'granted';
    if (res.display === 'denied') return 'denied';
    return 'prompt';
  } catch {
    return 'unsupported';
  }
}

export async function cancelAllNativeScheduledNotifications(): Promise<void> {
  if (!isNativePlatform()) return;
  try {
    const LocalNotifications = await loadLocalNotificationsPlugin();
    const pending = await LocalNotifications.getPending();
    const nidoIds = pending.notifications
      .map((n) => n.id)
      .filter((id) => id >= NIDO_RECURRING_NOTIF_BASE_ID && id <= NIDO_CONTRIBUTION_NOTIF_ID + 100);
    if (nidoIds.length > 0) {
      await LocalNotifications.cancel({
        notifications: nidoIds.map((id) => ({ id })),
      });
    }
  } catch {
    // ignore errors when plugin is unavailable
  }
}

export interface SyncNativeNotificationsInput {
  settings: LocalNoticeSettings;
  recurring: RecurringExpense[];
  recentTransactions: Transaction[];
  todayISO: string;
  pendingContributionTotal?: number;
}

/**
 * Programa notificaciones locales nativas (Android / iOS mediante Capacitor) que funcionan
 * sin servidor, a coste 0 € y con la app completamente cerrada:
 * - Avisos de cobros fijos/recurrentes próximos (1–3 días antes, a las 09:30).
 * - Aviso discreto al inicio de mes si queda cuota por aportar a Cuenta común / Ahorro.
 * En Web/PWA no hace nada (aislado con `isNativePlatform()`).
 */
export async function syncNativeScheduledNotifications(
  input: SyncNativeNotificationsInput
): Promise<number> {
  if (!isNativePlatform()) return 0;

  const { settings, recurring, recentTransactions, todayISO, pendingContributionTotal = 0 } = input;
  if (!settings.enabled) {
    await cancelAllNativeScheduledNotifications();
    return 0;
  }

  const perm = await checkNativeNotificationPermission();
  if (perm !== 'granted') return 0;

  try {
    const LocalNotifications = await loadLocalNotificationsPlugin();
    await cancelAllNativeScheduledNotifications();

    const now = new Date();
    const upcoming30Days = getUpcomingChargesWithinDays(
      recurring,
      todayISO,
      30,
      recentTransactions
    )
      .filter((c) => !c.alreadyGenerated)
      .slice(0, MAX_SCHEDULED_BILL_NOTIFS);

    const notifications: Array<{
      id: number;
      title: string;
      body: string;
      schedule: { at: Date };
    }> = [];

    upcoming30Days.forEach((charge, idx) => {
      const [y, m, d] = charge.dueDate.split('-').map(Number);
      if (!y || !m || !d) return;
      const fireAt = new Date(y, m - 1, d - settings.daysAhead, 9, 30, 0);
      // Si el aviso calculado ya pasó pero el cobro es hoy o mañana, avisar a las 09:30 del día de vencimiento
      if (fireAt.getTime() <= now.getTime()) {
        const dueMorning = new Date(y, m - 1, d, 9, 30, 0);
        if (dueMorning.getTime() > now.getTime()) {
          fireAt.setTime(dueMorning.getTime());
        } else {
          return;
        }
      }
      const amountPart = settings.showAmountsInNotification
        ? ` (${formatEUR(charge.amount)})`
        : '';
      const whenPart =
        settings.daysAhead === 1 ? 'mañana' : `en ${settings.daysAhead} días`;
      notifications.push({
        id: NIDO_RECURRING_NOTIF_BASE_ID + idx,
        title: `Cobro próximo en Nido`,
        body: `${charge.concept}${amountPart} vence ${whenPart} (${d}/${String(m).padStart(2, '0')}).`,
        schedule: { at: fireAt },
      });
    });

    // Recordatorio de cuota mensual pendiente (días 1–7 del mes, o día 2 del mes siguiente)
    if (pendingContributionTotal > 0) {
      const dayOfMonth = now.getDate();
      let reminderDate: Date | null = null;
      if (dayOfMonth <= 7) {
        const tomorrowMorning = new Date(
          now.getFullYear(),
          now.getMonth(),
          now.getDate() + 1,
          10,
          0,
          0
        );
        if (tomorrowMorning.getDate() <= 8) {
          reminderDate = tomorrowMorning;
        }
      }
      if (reminderDate && reminderDate.getTime() > now.getTime()) {
        const amountPart = settings.showAmountsInNotification
          ? ` (${formatEUR(pendingContributionTotal)})`
          : '';
        notifications.push({
          id: NIDO_CONTRIBUTION_NOTIF_ID,
          title: 'Cuota mensual pendiente en Nido',
          body: `Te queda una aportación pendiente este mes${amountPart}.`,
          schedule: { at: reminderDate },
        });
      }
    }

    if (notifications.length > 0) {
      await LocalNotifications.schedule({ notifications });
    }
    return notifications.length;
  } catch {
    return 0;
  }
}
