/**
 * Verificación E2E en Demo para «Simular un mes»:
 * - Acceso exclusivo dentro del bloque Cuenta común de Mensual en modo Avanzado
 *   (no aparece en Sencillo ni en Inicio).
 * - Recorrido completo en escritorio (1280x900) y móvil (390x844):
 *   1. Ejemplo real en Demo por defecto (cambio de recibo pendiente + ahorro simulado sin plan previo).
 *   2. Categoría variable en Cuenta común: recálculo de margen sin doble conteo + distinción 0 € vs vacío.
 *   3. Mes cerrado: no permite simular y ofrece botón «Ir al mes actual» que abre el mes actual abierto.
 *   4. Cero botón «Aplicar a mis cuentas», Restablecer y Cerrar sin guardar, y 0 escrituras en almacenamiento.
 *   5. Cero pageerror y cero desbordamiento horizontal móvil.
 */
import { chromium } from '/usr/local/share/bun-global/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const PORT = 4192;
const BASE_URL = `http://127.0.0.1:${PORT}/`;

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Servidor preview no respondió en ${timeoutMs} ms`);
}

async function run() {
  const preview = spawn(
    process.execPath,
    ['./node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--host', '127.0.0.1', '--strictPort'],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  await waitForServer(BASE_URL);
  const browser = await chromium.launch({ headless: true });

  try {
    // ─── PARTE 1: ESCRITORIO (1280x900) · VERIFICAR ACCESO Y EJEMPLO REAL EN DEMO ───
    const desktopCtx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      locale: 'es-ES',
    });
    const dPage = await desktopCtx.newPage();
    const desktopErrors = [];
    dPage.on('pageerror', (err) => desktopErrors.push(err.message));

    await dPage.goto(`${BASE_URL}?autostart=1`, { waitUntil: 'domcontentloaded' });
    await dPage.waitForSelector('text=Este mes lleváis', { timeout: 10000 });

    // En Inicio (Sencillo) NO debe existir «Simular un mes»
    assert.equal(await dPage.getByRole('button', { name: /Simular un mes/i }).count(), 0);

    // En Mensual (Sencillo) NO debe existir «Simular un mes»
    await dPage.getByRole('button', { name: /Mensual/i }).first().click();
    await dPage.waitForSelector('text=Cuenta común', { timeout: 8000 });
    assert.equal(await dPage.getByTestId('open-month-simulator-btn').count(), 0);

    // Cambiar a Modo Avanzado (desde menú de cuenta)
    await dPage.getByRole('button', { name: /Menú de cuenta|Alex/i }).first().click();
    await dPage.getByRole('button', { name: /Cambiar a Avanzado|Modo Avanzado|Avanzado/i }).first().click();
    await dPage.keyboard.press('Escape');
    await dPage.waitForSelector('[data-testid="open-month-simulator-btn"]', { timeout: 8000 });

    // Comprobar que en Inicio (Avanzado) tampoco aparece «Simular un mes»
    await dPage.getByRole('button', { name: /^Inicio$/i }).first().click();
    await dPage.waitForTimeout(300);
    assert.equal(await dPage.getByTestId('open-month-simulator-btn').count(), 0);

    // Volver a Mensual (Avanzado)
    await dPage.getByRole('button', { name: /^Mensual$/i }).first().click();
    await dPage.waitForSelector('[data-testid="open-month-simulator-btn"]', { timeout: 8000 });

    // Snapshot de localStorage ANTES de abrir el simulador (para garantizar 0 escrituras)
    const demoStateBefore = await dPage.evaluate(() => localStorage.getItem('nido_demo_state_v1'));
    assert.ok(demoStateBefore, 'Debe existir estado Demo en localStorage');

    // Abrir «Simular un mes»
    await dPage.getByTestId('open-month-simulator-btn').click();
    await dPage.waitForSelector('[data-testid="simulate-month-modal"]', { timeout: 5000 });

    // No debe existir ningún botón "Aplicar a mis cuentas"
    assert.equal(await dPage.getByRole('button', { name: /Aplicar a mis cuentas/i }).count(), 0);

    // Leer situación actual visible en Demo
    const baseExpTotal = (await dPage.getByTestId('sim-expenses-current-total').textContent())?.trim();
    const baseExpA = (await dPage.getByTestId('sim-expenses-current-a').textContent())?.trim();
    const baseExpB = (await dPage.getByTestId('sim-expenses-current-b').textContent())?.trim();
    const baseSavTotal = (await dPage.getByTestId('sim-savings-current-total').textContent())?.trim();
    const firstPendingOption = await dPage
      .locator('[data-testid="sim-recurring-select"] option')
      .first()
      .textContent();

    assert.equal(baseSavTotal, 'Sin plan de ahorro', `Esperado "Sin plan de ahorro", obtenido: ${baseSavTotal}`);

    // Simular: subir Electricidad (primera partida pendiente en Demo, 68 €) a 108 € (+40 €) y ahorro 300 €
    await dPage.getByTestId('sim-recurring-amount-input').fill('108');
    await dPage.getByTestId('sim-savings-target-input').fill('300');

    const simExpTotal = (await dPage.getByTestId('sim-expenses-sim-total').textContent())?.trim();
    const simExpA = (await dPage.getByTestId('sim-expenses-sim-a').textContent())?.trim();
    const simExpB = (await dPage.getByTestId('sim-expenses-sim-b').textContent())?.trim();
    const simExpDeltaTotal = (await dPage.getByTestId('sim-expenses-delta-total').textContent())?.trim();
    const simExpDeltaA = (await dPage.getByTestId('sim-expenses-delta-a').textContent())?.trim();
    const simExpDeltaB = (await dPage.getByTestId('sim-expenses-delta-b').textContent())?.trim();

    const simSavTotal = (await dPage.getByTestId('sim-savings-sim-total').textContent())?.trim();
    const simSavA = (await dPage.getByTestId('sim-savings-sim-a').textContent())?.trim();
    const simSavB = (await dPage.getByTestId('sim-savings-sim-b').textContent())?.trim();
    const simSavDeltaTotal = (await dPage.getByTestId('sim-savings-delta-total').textContent())?.trim();
    const simSavDeltaA = (await dPage.getByTestId('sim-savings-delta-a').textContent())?.trim();
    const simSavDeltaB = (await dPage.getByTestId('sim-savings-delta-b').textContent())?.trim();

    console.log('DEMO_EXAMPLE_DESKTOP:', JSON.stringify({
      firstPendingOption: firstPendingOption?.trim(),
      expenses: {
        current: { total: baseExpTotal, a: baseExpA, b: baseExpB },
        simulated: { total: simExpTotal, a: simExpA, b: simExpB },
        delta: { total: simExpDeltaTotal, a: simExpDeltaA, b: simExpDeltaB },
      },
      savings: {
        current: { total: baseSavTotal },
        simulated: { total: simSavTotal, a: simSavA, b: simSavB },
        delta: { total: simSavDeltaTotal, a: simSavDeltaA, b: simSavDeltaB },
      },
    }));

    assert.ok(simExpDeltaTotal?.includes('+40,00'), `Delta gastos esperado +40,00 €, obtenido: ${simExpDeltaTotal}`);
    assert.ok(simSavTotal?.includes('300,00'), `Ahorro simulado esperado 300,00 €, obtenido: ${simSavTotal}`);
    assert.ok(simSavA?.includes('165,00'), `Ahorro Alex (55%) esperado 165,00 €, obtenido: ${simSavA}`);
    assert.ok(simSavB?.includes('135,00'), `Ahorro Marta (45%) esperado 135,00 €, obtenido: ${simSavB}`);

    // Restablecer y verificar vuelta exacta a 0,00 €
    await dPage.getByTestId('sim-reset-btn').click();
    assert.equal((await dPage.getByTestId('sim-expenses-delta-total').textContent())?.trim(), '0,00 €');
    assert.equal((await dPage.getByTestId('sim-savings-delta-total').textContent())?.trim(), '0,00 €');
    assert.equal((await dPage.getByTestId('sim-savings-sim-total').textContent())?.trim(), 'Sin plan de ahorro');

    // Cerrar sin guardar y comprobar 0 escrituras en localStorage
    await dPage.getByTestId('sim-close-btn').click();
    await dPage.waitForSelector('[data-testid="simulate-month-modal"]', { state: 'detached', timeout: 5000 });

    const demoStateAfter = await dPage.evaluate(() => localStorage.getItem('nido_demo_state_v1'));
    assert.equal(demoStateAfter, demoStateBefore, 'El simulador no debe escribir ni modificar nada en Demo');
    assert.deepEqual(desktopErrors, [], `Errores JS en escritorio: ${desktopErrors.join('; ')}`);
    await desktopCtx.close();

    // ─── PARTE 2: MÓVIL (390x844) · PRESUPUESTO VARIABLE (0 VS VACÍO) Y MES CERRADO ───
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: 'es-ES',
    });
    const mPage = await mobileCtx.newPage();
    const mobileErrors = [];
    mPage.on('pageerror', (err) => mobileErrors.push(err.message));

    await mPage.goto(`${BASE_URL}?autostart=1`, { waitUntil: 'domcontentloaded' });
    await mPage.waitForSelector('text=Este mes lleváis', { timeout: 10000 });

    // Preparar Demo en Avanzado con Supermercado como categoría variable de Cuenta común
    // y el mes anterior cerrado para verificar el guardia de mes cerrado
    await mPage.evaluate(() => {
      const raw = localStorage.getItem('nido_demo_state_v1');
      if (!raw) throw new Error('No se encontró nido_demo_state_v1');
      const state = JSON.parse(raw);
      const now = new Date();
      const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const prevMonthKey = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
      state.household.commonAccountPlannedCategories = ['supermercado'];
      state.members = state.members.map((m) =>
        m.uid === 'demo_alex' ? { ...m, uiMode: 'avanzado' } : m
      );
      if (!state.monthClosures.some((c) => c.monthKey === prevMonthKey)) {
        state.monthClosures.push({
          monthKey: prevMonthKey,
          totalSpent: 1200,
          paidA: 600,
          paidB: 600,
          paidComun: 0,
          shareA: 660,
          shareB: 540,
          balanceA: -60,
          settlementText: 'Alex debe 60,00 € a Marta',
          closedBy: 'demo_alex',
          closedAt: new Date().toISOString(),
        });
      }
      localStorage.setItem('nido_demo_state_v1', JSON.stringify(state));
    });

    await mPage.reload({ waitUntil: 'domcontentloaded' });
    await mPage.locator('nav[aria-label="Navegación inferior móvil"] button', { hasText: 'Mensual' }).click();
    await mPage.waitForSelector('[data-testid="open-month-simulator-btn"]', { timeout: 8000 });

    // Abrir simulador en móvil y probar presupuesto variable (subir +100 €, luego 0 €, luego vacío)
    await mPage.getByTestId('open-month-simulator-btn').click();
    await mPage.waitForSelector('[data-testid="sim-variable-limit-input"]', { timeout: 5000 });

    // Comprobar cero desbordamiento horizontal en móvil y objetivo táctil >= 44px
    const mobileMetrics = await mPage.evaluate(() => {
      const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
      const closeBtn = document.querySelector('[data-testid="sim-close-btn"]');
      const resetBtn = document.querySelector('[data-testid="sim-reset-btn"]');
      const inputEl = document.querySelector('[data-testid="sim-variable-limit-input"]');
      return {
        overflow,
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        closeH: closeBtn ? closeBtn.getBoundingClientRect().height : 0,
        resetH: resetBtn ? resetBtn.getBoundingClientRect().height : 0,
        inputH: inputEl ? inputEl.getBoundingClientRect().height : 0,
      };
    });
    assert.equal(mobileMetrics.overflow, false, `Desbordamiento móvil: ${JSON.stringify(mobileMetrics)}`);
    assert.ok(mobileMetrics.closeH >= 44, `Botón cerrar < 44px: ${mobileMetrics.closeH}`);
    assert.ok(mobileMetrics.resetH >= 44, `Botón restablecer < 44px: ${mobileMetrics.resetH}`);
    assert.ok(mobileMetrics.inputH >= 44, `Input variable < 44px: ${mobileMetrics.inputH}`);

    // Subir límite de Supermercado de 350 € a 450 € -> delta gastos exactamente +100,00 € (sin doble conteo)
    await mPage.getByTestId('sim-variable-limit-input').fill('450');
    const varDeltaPlus = (await mPage.getByTestId('sim-expenses-delta-total').textContent())?.trim();
    assert.ok(varDeltaPlus?.includes('+100,00'), `Subir límite +100 € debe dar +100,00 €, obtenido: ${varDeltaPlus}`);

    // Poner explícitamente 0 € -> margen simulado pasa a 0,00 €
    await mPage.getByTestId('sim-variable-limit-input').fill('0');
    const marginAtZero = ((await mPage.getByTestId('sim-variable-margin-preview').textContent()) ?? '')
      .replace(/\u00A0/g, ' ')
      .trim();
    assert.ok(marginAtZero.endsWith('0,00 €'), `Con límite 0 €, el margen simulado debe ser 0,00 €, obtenido: ${marginAtZero}`);

    // Vaciar campo -> vuelve al límite actual (delta 0,00 €)
    await mPage.getByTestId('sim-variable-limit-input').fill('');
    const deltaAfterClear = ((await mPage.getByTestId('sim-expenses-delta-total').textContent()) ?? '')
      .replace(/\u00A0/g, ' ')
      .trim();
    assert.equal(deltaAfterClear, '0,00 €');

    // Cerrar simulador, ir al mes anterior (cerrado) y abrir «Simular un mes»
    await mPage.getByTestId('sim-close-btn').click();
    await mPage.getByRole('button', { name: 'Mes anterior' }).click();
    await mPage.waitForSelector('text=Mes cerrado.', { timeout: 5000 });

    await mPage.getByTestId('open-month-simulator-btn').click();
    await mPage.waitForSelector('[data-testid="simulate-closed-month-guard"]', { timeout: 5000 });
    assert.equal(await mPage.locator('[data-testid="sim-recurring-amount-input"]').count(), 0);

    // Pulsar «Ir al mes actual» -> salta al mes actual abierto y muestra el simulador operativo
    await mPage.getByTestId('simulate-go-current-month').click();
    await mPage.waitForSelector('[data-testid="sim-savings-target-input"]', { timeout: 5000 });
    assert.equal(await mPage.locator('[data-testid="simulate-closed-month-guard"]').count(), 0);

    assert.deepEqual(mobileErrors, [], `Errores JS en móvil: ${mobileErrors.join('; ')}`);
    await mobileCtx.close();

    console.log('ALL_SIMULATOR_E2E_CHECKS_PASSED');
  } finally {
    await browser.close();
    preview.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('VERIFY_MONTH_SIMULATOR_FAILED:', err);
  process.exit(1);
});
