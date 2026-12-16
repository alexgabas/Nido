import React, { useState } from 'react';
import {
  ArrowRight,
  Bell,
  CalendarPlus,
  HelpCircle,
  Landmark,
  Lock,
  PiggyBank,
  Scale,
  Share2,
  SlidersHorizontal,
  Smartphone,
  UserCheck,
  WifiOff,
} from 'lucide-react';
import { OnboardingWalkthrough } from '../components/OnboardingWalkthrough';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { useNido } from '../context/NidoContext';

export const AyudaView: React.FC = () => {
  const { household, uiMode, setActiveTab } = useNido();
  const [walkthroughOpen, setWalkthroughOpen] = useState(false);

  return (
    <div className="space-y-6 max-w-3xl mx-auto">
      <header className="space-y-1">
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
          Ayuda e instalación
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          Cómo funciona Nido en el día a día, los tipos de gasto y cómo instalarla en tu móvil.
        </p>
      </header>

      {/* Cómo se organiza Nido */}
      <section className="rounded-3xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <div className="space-y-0.5">
          <h2 className="font-display text-lg font-bold">Cómo funciona Nido en 3 ideas</h2>
          <p className="text-xs text-slate-600 dark:text-slate-300">
            Lo esencial para entender vuestras cuentas sin complicaciones.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-2xl bg-[#F6F8F8] dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-[#0E5A64] dark:text-[#5EEAD4]">
              <Landmark className="w-4 h-4 shrink-0" />
              <h3 className="text-sm font-bold text-[#0F1F24] dark:text-[#F0F5F6]">Cuenta común</h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Registra vuestros gastos y recibos del mes. Si la usáis con saldo de partida, Nido calcula cuánto deberíais aportar cada mes y el saldo actual.
            </p>
          </div>

          <div className="rounded-2xl bg-[#F6F8F8] dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-[#0E5A64] dark:text-[#5EEAD4]">
              <PiggyBank className="w-4 h-4 shrink-0" />
              <h3 className="text-sm font-bold text-[#0F1F24] dark:text-[#F0F5F6]">Ahorro y metas</h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Una sola cuenta de ahorro compartida cuyo saldo se distribuye visualmente entre vuestras metas (emergencia, viajes...) según prioridad.
            </p>
          </div>

          <div className="rounded-2xl bg-[#F6F8F8] dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 space-y-1.5">
            <div className="flex items-center gap-2 text-[#0E5A64] dark:text-[#5EEAD4]">
              <SlidersHorizontal className="w-4 h-4 shrink-0" />
              <h3 className="text-sm font-bold text-[#0F1F24] dark:text-[#F0F5F6]">Sencillo y Avanzado</h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Cada miembro elige su vista desde su avatar sin cambiar la de su pareja: Sencillo para el día a día y Avanzado para presupuestos, reglas y CSV.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            onClick={() => setActiveTab('mensual')}
            className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
          >
            <span>Ir a Mensual</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('ahorros')}
            className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
          >
            <span>Ir a Ahorros</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
          {uiMode === 'avanzado' && (
            <button
              type="button"
              onClick={() => setActiveTab('ajustes')}
              className="min-h-[44px] px-3.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <span>Abrir Ajustes</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </section>

      {/* Explicación breve de Según reparto / Lo pago y asumo yo / Privado */}
      <section className="rounded-3xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="w-10 h-10 rounded-xl bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4] flex items-center justify-center shrink-0">
            <HelpCircle className="w-5 h-5" />
          </span>
          <div>
            <h2 className="font-display text-lg font-bold">Tipos de gasto en Nido</h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Elige cómo afecta cada apunte a vuestras cuentas y a la privacidad.
            </p>
          </div>
        </div>

        <div className="space-y-3">
          <div className="rounded-2xl bg-[#F6F8F8] dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 flex items-start gap-3">
            <Scale className="w-5 h-5 text-[#0E5A64] dark:text-[#5EEAD4] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="text-sm font-bold">Según reparto</h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                Lo ven los dos, suma al gasto mensual del hogar y se divide según el porcentaje acordado (por defecto, al 50/50, proporcional a vuestros ingresos o personalizado).
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-[#F6F8F8] dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 flex items-start gap-3">
            <UserCheck className="w-5 h-5 text-[#0E5A64] dark:text-[#5EEAD4] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="text-sm font-bold">Lo pago y asumo yo (cuenta en el hogar)</h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                Lo ve tu pareja y suma al presupuesto total del hogar, pero el 100 % te corresponde a ti: no genera compensación para tu pareja. Disponible en «Más opciones» al añadir un gasto.
              </p>
            </div>
          </div>

          <div className="rounded-2xl bg-[#F6F8F8] dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 flex items-start gap-3">
            <Lock className="w-5 h-5 text-[#0E5A64] dark:text-[#5EEAD4] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="text-sm font-bold">Privado (no lo ve mi pareja)</h3>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
                Solo es visible para tu cuenta. Queda excluido del reparto, del saldo entre vosotros, de los totales del hogar y de las exportaciones de tu pareja.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Instalar en el móvil (Android Chrome e iOS Safari) */}
      <section className="rounded-3xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="w-10 h-10 rounded-xl bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4] flex items-center justify-center shrink-0">
            <Smartphone className="w-5 h-5" />
          </span>
          <div>
            <h2 className="font-display text-lg font-bold">Instalar Nido como app (PWA)</h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Ábrela a pantalla completa desde el icono de tu móvil y úsala incluso sin cobertura.
            </p>
          </div>
        </div>

        <PWAInstallButton variant="full" />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div className="rounded-2xl bg-[#F6F8F8] dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 space-y-2">
            <h3 className="font-display text-sm font-bold text-[#0E5A64] dark:text-[#5EEAD4]">
              Android (Google Chrome)
            </h3>
            <ol className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 space-y-1.5 list-decimal list-inside">
              <li>Abre Nido en <strong>Chrome</strong>.</li>
              <li>Pulsa el botón «Instalar app» arriba o toca el menú <strong>⋮</strong> (arriba a la derecha).</li>
              <li>Elige <strong>Instalar aplicación</strong> o <strong>Añadir a pantalla de inicio</strong>.</li>
            </ol>
          </div>

          <div className="rounded-2xl bg-[#F6F8F8] dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 space-y-2">
            <h3 className="font-display text-sm font-bold text-[#0E5A64] dark:text-[#5EEAD4]">
              iPhone / iPad (Safari)
            </h3>
            <ol className="text-xs sm:text-sm text-slate-700 dark:text-slate-200 space-y-1.5 list-decimal list-inside">
              <li>Abre Nido en <strong>Safari</strong> (no dentro de otro navegador).</li>
              <li>Pulsa el botón <strong>Compartir</strong> (icono de cuadrado con flecha hacia arriba).</li>
              <li>Desliza y toca <strong>Añadir a pantalla de inicio</strong>.</li>
            </ol>
          </div>
        </div>

        <div className="rounded-2xl bg-[#0E5A64]/8 dark:bg-[#2AA1AE]/12 px-4 py-3 flex items-start gap-2.5 text-xs text-[#0F1F24] dark:text-[#F0F5F6]">
          <WifiOff className="w-4 h-4 text-[#0E5A64] dark:text-[#5EEAD4] shrink-0 mt-0.5" />
          <span>
            Aunque pierdas la conexión en el metro o en el supermercado, podrás apuntar gastos o marcar productos en la lista de la compra; se sincronizarán al recuperar cobertura. Para cerrar la compra y convertirla en gasto necesitarás conexión.
          </span>
        </div>
      </section>

      {/* Alertas y recordatorios sin costes */}
      <section className="rounded-3xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="w-10 h-10 rounded-xl bg-[#0E5A64]/10 text-[#0E5A64] dark:text-[#5EEAD4] flex items-center justify-center shrink-0">
            <Bell className="w-5 h-5" />
          </span>
          <div>
            <h2 className="font-display text-lg font-bold">Avisos y atajos gratuitos</h2>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Recibe recordatorios en el móvil a coste cero y comparte datos directo a Nido.
            </p>
          </div>
        </div>

        <div className="space-y-3 text-xs sm:text-sm text-slate-600 dark:text-slate-300">
          <div className="rounded-2xl bg-[#0E5A64]/8 dark:bg-[#2AA1AE]/12 border border-[#0E5A64]/20 p-4 space-y-1.5">
            <p className="font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
              1. Bot diario en Telegram (gratis con GitHub Actions)
            </p>
            <p>
              Si activáis los secretos de Telegram en vuestro repositorio, cada mañana recibiréis en vuestro grupo de pareja un único mensaje con cobros de los próximos 3 días, aportaciones pendientes del día 1 al 7, renovaciones o fin de permanencia y aviso si lleváis más de 10 días sin subir CSV.
            </p>
          </div>

          <div className="rounded-2xl bg-[#F6F8F8] dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 flex items-start gap-3">
            <CalendarPlus className="w-5 h-5 text-[#0E5A64] dark:text-[#5EEAD4] shrink-0 mt-0.5" />
            <div className="space-y-2 flex-1">
              <h3 className="text-sm font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
                2. Exportar al calendario (.ics) con renovaciones
              </h3>
              <p>
                En <strong>Mensual → Plan y fijos → Exportar (.ics)</strong> puedes descargar tanto vuestros recibos como las fechas de renovación/permanencia (con alerta 30 días antes) e importarlas en Google Calendar o Apple Calendar.
              </p>
              <button
                type="button"
                onClick={() => setActiveTab('mensual')}
                className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#132025] text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                <span>Abrir Mensual</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="rounded-2xl bg-[#F6F8F8] dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 p-4 space-y-1">
            <p className="text-sm font-bold text-[#0F1F24] dark:text-[#F0F5F6]">
              3. Avisos al abrir Nido y compartir desde Revolut o WhatsApp
            </p>
            <p>
              Al instalar Nido como PWA en Android, podrás usar el menú <strong>Compartir</strong> en el CSV de Revolut o en una lista de WhatsApp y elegir <strong>Nido</strong> para abrirlos directamente dentro de la app. En <strong>Ajustes</strong> (Avanzado) también puedes activar recordatorios locales al abrir la app.
            </p>
          </div>

          {uiMode === 'avanzado' && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setActiveTab('ajustes')}
                className="min-h-[38px] px-3 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold text-[#0E5A64] dark:text-[#5EEAD4] hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0"
              >
                Ir a Ajustes
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Tour en 3 pasos */}
      <section className="rounded-3xl bg-white dark:bg-[#132025] border border-slate-200 dark:border-slate-800 p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="font-display text-base font-bold">Guía rápida e invitación</h2>
          <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
            Repasa en 3 pasos cómo funciona Nido o comparte vuestro código de hogar.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setWalkthroughOpen(true)}
          className="min-h-[44px] px-4 rounded-xl bg-[#0E5A64] hover:bg-[#0A464E] text-white text-sm font-semibold inline-flex items-center justify-center gap-2 shrink-0 transition-colors"
        >
          <Share2 className="w-4 h-4" />
          <span>Ver guía en 3 pasos</span>
        </button>
      </section>

      <OnboardingWalkthrough
        open={walkthroughOpen}
        onClose={() => setWalkthroughOpen(false)}
        inviteCode={household?.inviteCode}
        householdName={household?.name}
        onGoToAjustes={uiMode === 'avanzado' ? () => setActiveTab('ajustes') : undefined}
      />
    </div>
  );
};
