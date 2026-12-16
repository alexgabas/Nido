/**
 * Verificación E2E en Demo para «Revisar extracto CSV» (Avanzado, estrictamente lectura):
 * 1. En modo Sencillo (390x844), «Comprobar saldo» NO muestra «Revisar extracto CSV».
 * 2. En modo Avanzado (1280x900 y 390x844), «Comprobar saldo» abre «Revisar extracto CSV».
 * 3. Convención de signo ambigua (importes sin signo): bloquea resultados hasta elegir convención.
 * 4. CSV sintético combinado:
 *    - Dos cargos iguales el mismo día -> «Varias coincidencias» (sin emparejar doble).
 *    - Una aportación -> «Posible coincidencia».
 *    - Un recibo programado sin confirmar + un cargo PENDIENTE en el CSV -> tratados con honestidad.
 *    - Una fila que falta en cada lado -> «Solo en el extracto» y «Solo en Nido».
 *    - Explicación de parte cubierta y parte sin explicar + aviso honesto de ausencia de columna Saldo.
 * 5. Intervalo anterior al saldo de partida -> aviso claro sin explicar el saldo actual.
 * 6. Extracto real de Revolut adjunto (mojibake reparado, productos Actual/Depósito, 3 PENDIENTE, cambio a Cuenta de ahorro).
 * 7. Navegación «Ir al movimiento» y comprobación estricta de CERO escrituras (saldo, movimientos, recibos y localStorage intactos).
 */
import { chromium } from '/usr/local/share/bun-global/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';

const PORT = 4198;
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const REVOLUT_CSV_PATH = path.resolve(
  process.cwd(),
  'public/assets/aistudio/account-statement_2026-11-01_2026-12-04_es_193109_01be9b9f.csv'
);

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

async function enterDemo(page) {
  await page.goto(`${BASE_URL}?autostart=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('button', { timeout: 10000 });
  const demoBtn = page.getByRole('button', { name: /Probar en modo Demo|Entrar en Demo|Modo Demo/i }).first();
  if (await demoBtn.isVisible({ timeout: 2500 }).catch(() => false)) {
    await demoBtn.click();
  }
  await page.waitForSelector('text=Este mes lleváis', { timeout: 12000 });
}

async function switchUiMode(page, targetMode) {
  await page.getByRole('button', { name: /Menú de cuenta|Alex/i }).first().click();
  if (targetMode === 'avanzado') {
    await page.getByRole('button', { name: /Cambiar a Avanzado|Modo Avanzado|Avanzado/i }).first().click();
  } else {
    await page.getByRole('button', { name: /Cambiar a Sencillo|Modo Sencillo|Sencillo/i }).first().click();
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(350);
}

async function navigateTab(page, labelRegex) {
  const navBtns = page.locator('nav').getByRole('button', { name: labelRegex });
  const count = await navBtns.count();
  for (let i = 0; i < count; i += 1) {
    const candidate = navBtns.nth(i);
    if (await candidate.isVisible().catch(() => false)) {
      await candidate.click();
      await page.waitForTimeout(350);
      return;
    }
  }
  await page.getByRole('button', { name: labelRegex }).first().click();
  await page.waitForTimeout(350);
}

async function assertNoHorizontalOverflow(page, label) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  assert.ok(overflow <= 2, `[${label}] Overflow horizontal detectado: ${overflow}px`);
}

async function run() {
  const preview = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], {
    stdio: 'ignore',
    detached: false,
  });

  let browser;
  try {
    await waitForServer(BASE_URL);
    browser = await chromium.launch({ headless: true });

    // =========================================================================
    // 1. MODO SENCILLO (390x844): NO debe mostrar «Revisar extracto CSV»
    // =========================================================================
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const mobilePage = await mobileCtx.newPage();
    const mobileErrors = [];
    mobilePage.on('pageerror', (err) => mobileErrors.push(err.message));
    mobilePage.on('console', (msg) => {
      if (msg.type() === 'error') mobileErrors.push(msg.text());
    });

    await enterDemo(mobilePage);
    await navigateTab(mobilePage, /Cuenta común|Gastos/i);
    await mobilePage.waitForSelector('[data-testid="common-check-balance-btn"]', { timeout: 10000 });
    await mobilePage.getByTestId('common-check-balance-btn').click();
    await mobilePage.waitForSelector('[data-testid="common-check-balance-panel"]', { timeout: 5000 });
    const csvBtnCountSencillo = await mobilePage.getByTestId('common-open-csv-review-btn').count();
    assert.equal(csvBtnCountSencillo, 0, 'En modo Sencillo NO debe aparecer «Revisar extracto CSV»');
    await assertNoHorizontalOverflow(mobilePage, 'sencillo-check-panel');
    await mobileCtx.close();

    // =========================================================================
    // 2. MODO AVANZADO (1280x900): Flujo completo con CSV sintéticos y Revolut
    // =========================================================================
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    await enterDemo(page);
    await switchUiMode(page, 'avanzado');
    await navigateTab(page, /Mensual/i);
    await page.waitForSelector('[data-testid="common-check-balance-btn"]', { timeout: 10000 });

    // Configurar saldo de partida en Cuenta común (1.000,00 € a fecha de hoy con operaciones de hoy incluidas después)
    await page.getByTestId('common-configure-opening-btn').click();
    await page.getByTestId('common-opening-amount-input').fill('1000');
    const openingDateInput = page.locator('[data-testid="common-opening-date-input"], input[type="date"]').first();
    if (await openingDateInput.isVisible().catch(() => false)) {
      await openingDateInput.fill('2026-12-01');
    }
    await page.getByTestId('common-policy-count-after').check();
    await page.getByTestId('common-opening-save-btn').click();
    await page.waitForTimeout(450);

    // Registrar una aportación de 350 € (2026-12-02) en Cuenta común
    await page.getByTestId('common-radar-record-contribution-btn').click();
    const contribDialog = page.locator('[role="dialog"]').last();
    await contribDialog.waitFor({ state: 'visible', timeout: 5000 });
    await contribDialog.getByTestId('contribution-amount-input').fill('350');
    const contribDateInput = contribDialog.locator('input[type="date"]').first();
    if (await contribDateInput.isVisible().catch(() => false)) {
      await contribDateInput.fill('2026-12-02');
    }
    await contribDialog.getByTestId('contribution-submit-btn').click();
    await contribDialog.waitFor({ state: 'hidden', timeout: 5000 });
    await page.waitForTimeout(400);

    // Añadir 2 gastos pagados con Cuenta común:
    // - Café doble (4,50 €, 2026-12-03) -> para probar 2 cargos iguales en CSV vs 1 en Nido
    // - Panadería barrio (12,30 €, 2026-12-03) -> quedará en «Solo en Nido»
    const addCommonExpense = async (concept, amount, date) => {
      await page.getByRole('button', { name: /\+ Añadir gasto|Añadir gasto/i }).first().click();
      await page.waitForTimeout(250);
      const modal = page.locator('[role="dialog"]').last();
      await modal.waitFor({ state: 'visible', timeout: 5000 });
      await modal.locator('input[placeholder="0,00"]').first().fill(amount);
      await modal.locator('input[placeholder*="Compra"]').first().fill(concept);
      await modal.locator('input[type="date"]').first().fill(date);
      const paidBySelect = modal.locator('select').filter({ hasText: /Cuenta común/i }).first();
      if (await paidBySelect.isVisible().catch(() => false)) {
        await paidBySelect.selectOption('cuenta_comun');
      } else {
        const ccBtn = modal.getByRole('button', { name: /Cuenta común/i }).first();
        if (await ccBtn.isVisible().catch(() => false)) await ccBtn.click();
      }
      await modal.locator('button[type="submit"]').first().click();
      await modal.waitFor({ state: 'hidden', timeout: 5000 });
      await page.waitForTimeout(350);
    };

    await addCommonExpense('Café doble', '4.50', '2026-12-03');
    await addCommonExpense('Panadería barrio', '12.30', '2026-12-03');

    // Generar recibos programados pendientes del mes (Electricidad 68 € con cuenta_comun quedará sin confirmar)
    const genRecBtn = page.getByRole('button', { name: /Generar gastos del mes desde plantillas/i }).first();
    if (await genRecBtn.isVisible({ timeout: 2500 }).catch(() => false)) {
      await genRecBtn.scrollIntoViewIfNeeded();
      await genRecBtn.click();
      await page.waitForTimeout(500);
    }

    // --- CAPTURAR ESTADO ANTES DE ABRIR «REVISAR EXTRACTO CSV» (verificación cero escrituras) ---
    const beforeState = await page.evaluate(() => {
      const txRows = document.querySelectorAll('[data-testid^="tx-row-"]').length;
      const balanceText = document.querySelector('[data-testid="common-registered-balance-value"]')?.textContent ?? '';
      const bodyText = document.body.innerText;
      const storageKeys = Object.keys(localStorage).sort();
      const storageSnap = {};
      for (const k of storageKeys) storageSnap[k] = localStorage.getItem(k);
      return { txRows, balanceText, storageSnap, hasConfirmBtn: /Confirmar cargo/i.test(bodyText) };
    });
    assert.equal(beforeState.hasConfirmBtn, true, 'Debe existir al menos un recibo programado sin confirmar antes de revisar el CSV');

    // Abrir «Comprobar saldo» en Cuenta común
    await page.getByTestId('common-check-balance-btn').click();
    await page.waitForSelector('[data-testid="common-check-balance-panel"]', { timeout: 5000 });
    await page.getByTestId('common-check-date-input').fill('2026-12-15');
    // Introducir saldo bancario que tenga una diferencia clara respecto a Nido
    await page.getByTestId('common-check-bank-input').fill('1250');
    await page.waitForTimeout(250);

    // Abrir «Revisar extracto CSV»
    await page.getByTestId('common-open-csv-review-btn').click();
    await page.waitForSelector('[data-testid="csv-balance-review-modal"]', { timeout: 5000 });
    await assertNoHorizontalOverflow(page, 'avanzado-csv-modal-empty');

    // --- ESCENARIO A: Convención de signo ambigua (todo positivo sin signos) ---
    const ambiguousCsv = [
      'Fecha;Concepto;Importe',
      '2026-12-02;Transferencia Alex;350,00',
      '2026-12-03;Café doble;4,50',
    ].join('\n');
    await page.getByTestId('csv-review-textarea').fill(ambiguousCsv);
    await page.waitForTimeout(300);

    await page.waitForSelector('[data-testid="csv-sign-convention-prompt"]', { timeout: 5000 });
    assert.equal(
      await page.getByTestId('csv-review-results').count(),
      0,
      'Con convención de signo ambigua NO debe comparar hasta que la persona elija'
    );
    await page.getByTestId('csv-sign-option-all_outflow').click();
    await page.waitForSelector('[data-testid="csv-review-results"]', { timeout: 5000 });

    // --- ESCENARIO B: CSV sintético con 2 cargos iguales, 1 aportación, 1 recibo pendiente, 1 cargo PENDIENTE, 1 falta en cada lado ---
    const syntheticCsv = [
      'Fecha,Concepto,Importe,State',
      '2026-12-02,Aportación Alex,+350.00,COMPLETADO',
      '2026-12-03,Café doble,-4.50,COMPLETADO',
      '2026-12-03,Café doble,-4.50,COMPLETADO',
      '2026-12-04,Farmacia guardia,-22.00,COMPLETADO',
      '2026-12-04,Cena pendiente,-19.00,PENDIENTE',
      '2026-12-12,Electricidad,-68.00,COMPLETADO',
    ].join('\n');
    await page.getByTestId('csv-review-textarea').fill(syntheticCsv);
    await page.getByTestId('csv-review-start-date').fill('2026-12-01');
    await page.getByTestId('csv-review-end-date').fill('2026-12-15');
    await page.waitForTimeout(350);

    // Verificar tabla de vista previa + las 4 categorías + aviso honesto sin columna Saldo
    await page.waitForSelector('[data-testid="csv-review-preview-table"]', { timeout: 5000 });
    await page.waitForSelector('[data-testid="csv-review-diff-summary"]', { timeout: 5000 });
    const balanceNote = await page.getByTestId('csv-review-balance-col-note').innerText();
    assert.match(balanceNote, /no incluye una columna de saldo/i);

    await page.waitForSelector('[data-testid="csv-section-solo-extracto"]', { timeout: 5000 });
    await page.waitForSelector('[data-testid="csv-section-solo-nido"]', { timeout: 5000 });
    await page.waitForSelector('[data-testid="csv-section-varias-coincidencias"]', { timeout: 5000 });
    await page.waitForSelector('[data-testid="csv-section-posible-coincidencia"]', { timeout: 5000 });

    const variasText = await page.getByTestId('csv-section-varias-coincidencias').innerText();
    assert.match(variasText, /Café doble/i);
    const soloExtractoText = await page.getByTestId('csv-section-solo-extracto').innerText();
    assert.match(soloExtractoText, /Farmacia guardia/i);
    assert.match(soloExtractoText, /Cena pendiente/i);
    assert.match(soloExtractoText, /Pendiente en el banco/i);
    const soloNidoText = await page.getByTestId('csv-section-solo-nido').innerText();
    assert.match(soloNidoText, /Panadería barrio/i);
    const posiblesText = await page.getByTestId('csv-section-posible-coincidencia').innerText();
    assert.match(posiblesText, /Aportación Alex/i);
    assert.match(posiblesText, /Electricidad/i);
    assert.match(posiblesText, /Recibo programado sin confirmar/i);

    // --- ESCENARIO C: Intervalo anterior al saldo de partida ---
    await page.getByTestId('csv-review-start-date').fill('2026-11-01');
    await page.getByTestId('csv-review-end-date').fill('2026-11-20');
    await page.waitForTimeout(300);
    await page.waitForSelector('[data-testid="csv-review-opening-notice"]', { timeout: 5000 });
    const openingNoticeText = await page.getByTestId('csv-review-opening-notice').innerText();
    assert.match(openingNoticeText, /anterior al saldo de partida/i);

    // --- ESCENARIO D: Cargar el extracto real de Revolut adjunto ---
    await page.getByTestId('csv-review-file-input').setInputFiles(REVOLUT_CSV_PATH);
    await page.waitForTimeout(500);
    await page.waitForSelector('[data-testid="csv-review-product-filter-box"]', { timeout: 5000 });
    const selectedProductCommon = await page.getByTestId('csv-review-product-select').inputValue();
    assert.equal(selectedProductCommon, 'Actual', 'Para Cuenta común debe seleccionar automáticamente Producto=Actual');

    const previewTextRevolut = await page.getByTestId('csv-review-preview-table').innerText();
    assert.ok(!previewTextRevolut.includes('Ã³') && !previewTextRevolut.includes('Ã©'), 'No debe quedar mojibake UTF-8');

    // Cambiar a Cuenta de ahorro dentro del modal -> debe seleccionar automáticamente Depósito
    await page.getByTestId('csv-review-account-savings').click();
    await page.waitForTimeout(350);
    const selectedProductSavings = await page.getByTestId('csv-review-product-select').inputValue();
    assert.equal(selectedProductSavings, 'Depósito', 'Para Cuenta de ahorro debe seleccionar automáticamente Producto=Depósito');

    // Verificar sin overflow horizontal también en móvil 390x844 con el modal abierto
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    await assertNoHorizontalOverflow(page, 'avanzado-csv-modal-revolut-mobile');
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForTimeout(200);

    // --- ESCENARIO E: Volver a Cuenta común, cargar sintético y usar «Ir al movimiento» ---
    await page.getByTestId('csv-review-account-common').click();
    await page.waitForTimeout(250);
    await page.getByTestId('csv-review-textarea').fill(syntheticCsv);
    await page.getByTestId('csv-review-start-date').fill('2026-12-01');
    await page.getByTestId('csv-review-end-date').fill('2026-12-15');
    await page.waitForTimeout(350);

    const goBtn = page.locator('[data-testid="csv-section-solo-nido"] [data-testid^="csv-review-go-nido-"]').first();
    await goBtn.click();
    await page.waitForTimeout(450);

    // El modal debe cerrarse al navegar al movimiento existente y mostrar «Panadería barrio»
    assert.equal(await page.getByTestId('csv-balance-review-modal').count(), 0, 'El modal debe cerrarse al ir al movimiento');
    const filteredText = await page.evaluate(() => document.body.innerText);
    assert.match(filteredText, /Panadería barrio/i, 'Tras «Ir al movimiento» debe mostrarse el movimiento buscado');

    // Limpiar el filtro aplicado por la navegación («Solo Cuenta común» / búsqueda) para comparar el total real de movimientos
    const resetFilterBtn = page.getByRole('button', { name: /Limpiar filtros|Quitar filtros|Ver todos|Todos/i }).first();
    if (await resetFilterBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
      await resetFilterBtn.click();
      await page.waitForTimeout(250);
    }
    const searchInputs = page.locator('input[type="search"], input[placeholder*="Buscar"]');
    const searchCount = await searchInputs.count();
    for (let i = 0; i < searchCount; i += 1) {
      const inp = searchInputs.nth(i);
      if (await inp.isVisible().catch(() => false)) {
        const val = await inp.inputValue();
        if (val) await inp.fill('');
      }
    }
    const paidByFilterSelect = page.locator('select[aria-label="Filtrar por pagador"]').first();
    if (await paidByFilterSelect.isVisible().catch(() => false)) {
      await paidByFilterSelect.selectOption({ index: 0 });
    }
    await page.waitForTimeout(300);

    // --- COMPROBACIÓN ESTRICTA DE CERO ESCRITURAS ---
    const afterState = await page.evaluate(() => {
      const txRows = document.querySelectorAll('[data-testid^="tx-row-"]').length;
      const balanceText = document.querySelector('[data-testid="common-registered-balance-value"]')?.textContent ?? '';
      const bodyText = document.body.innerText;
      const storageKeys = Object.keys(localStorage).sort();
      const storageSnap = {};
      for (const k of storageKeys) storageSnap[k] = localStorage.getItem(k);
      const allStorageValues = Object.values(storageSnap).join('\n');
      return {
        txRows,
        balanceText,
        storageSnap,
        hasConfirmBtn: /Confirmar cargo/i.test(bodyText),
        leakedCsv: /Farmacia guardia|Cena pendiente|Revolut|Le Regent/i.test(allStorageValues),
      };
    });

    assert.equal(afterState.txRows, beforeState.txRows, 'No debe crear ni borrar gastos al revisar CSV');
    assert.equal(afterState.balanceText, beforeState.balanceText, 'No debe modificar el saldo registrado al revisar CSV');
    assert.equal(afterState.hasConfirmBtn, beforeState.hasConfirmBtn, 'No debe confirmar recibos programados automáticamente');
    assert.equal(afterState.leakedCsv, false, 'No debe guardar filas ni datos del CSV en localStorage');
    const allKeys = new Set([...Object.keys(beforeState.storageSnap), ...Object.keys(afterState.storageSnap)]);
    for (const k of allKeys) {
      if (k.startsWith('firestore_sequence_number_') || k.startsWith('firebase:')) continue;
      assert.equal(
        afterState.storageSnap[k],
        beforeState.storageSnap[k],
        `La clave de localStorage "${k}" no debe cambiar al revisar CSV`
      );
    }

    assert.equal(mobileErrors.length, 0, `Errores en móvil: ${mobileErrors.join('; ')}`);
    assert.equal(errors.length, 0, `Errores en escritorio: ${errors.join('; ')}`);

    await ctx.close();
    console.log('OK: verify_csv_balance_review completado (Sencillo oculto, Avanzado completo, sintéticos, Revolut real, navegación y cero escrituras)');
  } finally {
    if (browser) await browser.close();
    preview.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('FALLO verify_csv_balance_review:', err);
  process.exit(1);
});
