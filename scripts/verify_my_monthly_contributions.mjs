/**
 * Verificación E2E en Demo — «Mis aportaciones del mes» en Inicio (móvil 390x844 · Sencillo y Avanzado):
 * 1. Bloque integrado dentro de «Registrar aportación» en Inicio (Sencillo y Avanzado) sin overflow horizontal.
 * 2. Dos filas: «Cuenta común · Gastos» y «Cuenta de ahorro», con Previsto, Aportado y estado.
 * 3. Aviso discreto a principio de mes (días 1-7) mencionando solo las cuentas con previsión y pendiente > 0.
 * 4. Apertura directa del formulario desde cada fila con destino y mi usuario seleccionados y pendiente precargado,
 *    conservando cambio de cuenta/persona/Otros y protección de importe editado manualmente.
 * 5. Actualización inmediata tras guardar:
 *    - Aportación propia reduce mi pendiente.
 *    - Ingreso de «Otros» y aportación de la otra persona NO reducen mi pendiente.
 *    - Configurar plan de ahorro muestra previsión en Cuenta de ahorro y permite abrir el modal desde esa fila.
 *    - Aportar por encima de lo previsto muestra «Completado · X € por encima de lo previsto» (nunca negativo).
 *    - Al completar ambas cuentas, desaparece el aviso discreto pero «Registrar aportación» sigue visible.
 */
import { chromium } from '/usr/local/share/bun-global/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const PORT = 4198;
const BASE_URL = `http://127.0.0.1:${PORT}/`;

function parseEuroAmount(text) {
  const match = text.replace(/\s+/g, ' ').match(/-?[\d.]+,\d{2}\s*€/);
  if (!match) return NaN;
  const cleaned = match[0].replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, '');
  return Number(cleaned);
}

function parseInputAmount(val) {
  const cleaned = String(val || '').replace(/\./g, '').replace(',', '.').trim();
  return Number(cleaned);
}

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
  await page.waitForSelector('[data-testid="inicio-my-contributions-block"]', { timeout: 12000 });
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
      await page.waitForTimeout(400);
      return;
    }
  }
  await page.getByRole('button', { name: labelRegex }).first().click();
  await page.waitForTimeout(400);
}

async function assertNoHorizontalOverflow(page, label) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  assert.ok(overflow <= 2, `[${label}] Overflow horizontal detectado: ${overflow}px`);
}

async function run() {
  const preview = spawn(
    process.execPath,
    ['./node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--host', '127.0.0.1', '--strictPort'],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  let browser;
  const pageErrors = [];

  try {
    await waitForServer(BASE_URL);
    browser = await chromium.launch({ headless: true });

    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await mobileCtx.newPage();
    page.on('pageerror', (err) => pageErrors.push(`[mobile] ${err.message}`));

    // 1) Inicio móvil (390x844) en Modo Sencillo
    await enterDemo(page);
    await assertNoHorizontalOverflow(page, 'mobile-inicio-sencillo');

    const block = page.getByTestId('inicio-my-contributions-block');
    await block.waitFor({ state: 'visible', timeout: 5000 });
    assert.ok(
      await page.getByTestId('inicio-sencillo-record-contribution-btn').isVisible(),
      'El botón Registrar aportación debe estar visible en Inicio Sencillo'
    );

    const commonRow = block.getByTestId('my-contrib-row-cuenta_comun');
    const savingsRow = block.getByTestId('my-contrib-row-ahorro');
    assert.ok(await commonRow.isVisible(), 'Debe mostrarse la fila Cuenta común · Gastos');
    assert.ok(await savingsRow.isVisible(), 'Debe mostrarse la fila Cuenta de ahorro');

    const initialCommonStatus = (await block.getByTestId('my-contrib-status-cuenta_comun').innerText()).trim();
    const initialSavingsStatus = (await block.getByTestId('my-contrib-status-ahorro').innerText()).trim();
    console.log('Estado inicial Sencillo:', { initialCommonStatus, initialSavingsStatus });

    assert.match(initialCommonStatus, /Te quedan/i, 'Cuenta común en Demo debe iniciar con pendiente positivo');
    const initialCommonPending = parseEuroAmount(initialCommonStatus);
    assert.ok(initialCommonPending > 150, `Pendiente inicial esperado > 150 €, recibido ${initialCommonPending}`);

    // Verificar aviso discreto si estamos en días 1..7 en fecha local del entorno
    const localDay = new Date().getDate();
    if (localDay >= 1 && localDay <= 7) {
      const notice = block.getByTestId('inicio-early-month-notice');
      await notice.waitFor({ state: 'visible', timeout: 3000 });
      const noticeText = (await notice.innerText()).trim();
      assert.match(noticeText, /para gastos/i, 'El aviso de principio de mes debe mencionar gastos');
      console.log('Aviso discreto inicial (día ' + localDay + '):', noticeText);
    }

    // 2) Abrir formulario directamente desde la fila «Cuenta común · Gastos»
    await commonRow.click();
    const modal = page.getByTestId('record-contribution-modal');
    await modal.waitFor({ state: 'visible', timeout: 5000 });

    const amountInput = modal.getByTestId('contribution-amount-input');
    await page.waitForTimeout(250);
    const prefilledCommon = parseInputAmount(await amountInput.inputValue());
    assert.ok(
      Math.abs(prefilledCommon - initialCommonPending) < 0.02,
      `El modal debe precargar el pendiente de Cuenta común (${initialCommonPending}), recibido ${prefilledCommon}`
    );

    // Probar que cambiar manualmente el importe NO se sobrescribe al cambiar persona/cuenta
    await amountInput.fill('100');
    await modal.getByTestId('contribution-person-demo_marta').click();
    await page.waitForTimeout(150);
    assert.equal(await amountInput.inputValue(), '100', 'No debe sobrescribir el importe editado manualmente');

    // Volver a mi usuario (Alex) y guardar 100 € en Cuenta común
    await modal.getByTestId('contribution-person-demo_alex').click();
    await page.waitForTimeout(150);
    assert.equal(await amountInput.inputValue(), '100', 'Debe conservar 100 al volver a mi usuario');
    await modal.getByTestId('contribution-submit-btn').click();
    await modal.waitFor({ state: 'hidden', timeout: 5000 });

    const afterOwn100Status = (await block.getByTestId('my-contrib-status-cuenta_comun').innerText()).trim();
    const afterOwn100Pending = parseEuroAmount(afterOwn100Status);
    assert.ok(
      Math.abs(afterOwn100Pending - (initialCommonPending - 100)) < 0.02,
      `Tras aportar 100 €, el pendiente debe bajar en 100 € (${initialCommonPending - 100}), recibido ${afterOwn100Pending}`
    );

    // 3) Registrar 100 € de «Otros» en Cuenta común -> NO debe reducir mi pendiente
    await page.getByTestId('inicio-sencillo-record-contribution-btn').click();
    await modal.waitFor({ state: 'visible', timeout: 5000 });
    await modal.getByTestId('contribution-person-other').click();
    await page.waitForTimeout(150);
    assert.equal(await amountInput.inputValue(), '', 'Al elegir Otros sin edición manual el importe debe quedar vacío');
    await amountInput.fill('100');
    await modal.getByTestId('contribution-submit-btn').click();
    await modal.waitFor({ state: 'hidden', timeout: 5000 });

    const afterOther100Pending = parseEuroAmount(
      (await block.getByTestId('my-contrib-status-cuenta_comun').innerText()).trim()
    );
    assert.ok(
      Math.abs(afterOther100Pending - afterOwn100Pending) < 0.02,
      `Ingreso de Otros NO debe reducir mi pendiente (${afterOwn100Pending}), recibido ${afterOther100Pending}`
    );

    // 4) Registrar 50 € de Marta (otra persona) en Cuenta común -> NO debe reducir mi pendiente
    await page.getByTestId('inicio-sencillo-record-contribution-btn').click();
    await modal.waitFor({ state: 'visible', timeout: 5000 });
    await modal.getByTestId('contribution-person-demo_marta').click();
    await page.waitForTimeout(150);
    await amountInput.fill('50');
    await modal.getByTestId('contribution-submit-btn').click();
    await modal.waitFor({ state: 'hidden', timeout: 5000 });

    const afterPartner50Pending = parseEuroAmount(
      (await block.getByTestId('my-contrib-status-cuenta_comun').innerText()).trim()
    );
    assert.ok(
      Math.abs(afterPartner50Pending - afterOwn100Pending) < 0.02,
      `Aportación de Marta NO debe reducir mi pendiente (${afterOwn100Pending}), recibido ${afterPartner50Pending}`
    );

    // 5) Cuenta de ahorro: comprobar estado inicial «Sin previsión», luego activar Cuenta de ahorro y plan de ahorro
    const currentSavingsStatus = (await block.getByTestId('my-contrib-status-ahorro').innerText()).trim();
    assert.equal(currentSavingsStatus, 'Sin previsión', 'Demo debe iniciar sin plan de ahorro configurado');

    await navigateTab(page, /^Ahorros$/i);

    // Activar Cuenta de ahorro con saldo inicial (como en una cuenta real ya configurada)
    await page.getByTestId('savings-account-activate-btn').click();
    await page.getByTestId('savings-opening-amount-input').fill('2000');
    await page.getByTestId('savings-policy-count-after').check();
    await page.getByTestId('savings-opening-save-btn').click();
    await page.waitForTimeout(350);

    // Configurar plan de ahorro mensual de 240 € (al 55% en Demo -> 132 € para Alex)
    const editPlanBtn = page.getByRole('button', { name: /Editar plan|Definir plan|Configurar plan/i }).first();
    if (await editPlanBtn.isVisible({ timeout: 3000 }).catch(() => false)) {
      await editPlanBtn.click();
      await page.waitForTimeout(200);
    }
    const planAmountInput = page.locator('input[inputmode="decimal"]').first();
    if (await planAmountInput.isVisible({ timeout: 3000 }).catch(() => false)) {
      await planAmountInput.fill('240');
      await page.getByRole('button', { name: /Guardar plan/i }).first().click();
      await page.waitForTimeout(400);
    }

    await navigateTab(page, /^Inicio$/i);
    await block.waitFor({ state: 'visible', timeout: 5000 });

    const savingsStatusWithPlan = (await block.getByTestId('my-contrib-status-ahorro').innerText()).trim();
    console.log('Estado ahorro con plan:', savingsStatusWithPlan);
    assert.match(savingsStatusWithPlan, /Te quedan/i, 'Cuenta de ahorro con plan debe mostrar pendiente positivo');
    const savingsPending = parseEuroAmount(savingsStatusWithPlan);
    assert.ok(savingsPending > 0, `Pendiente de ahorro debe ser > 0, recibido ${savingsPending}`);

    // Abrir modal directamente desde la fila «Cuenta de ahorro» y aportar con exceso (+30 €)
    await block.getByTestId('my-contrib-row-ahorro').click();
    await modal.waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(250);
    const prefilledSavings = parseInputAmount(await amountInput.inputValue());
    assert.ok(
      Math.abs(prefilledSavings - savingsPending) < 0.02,
      `El modal desde fila ahorro debe precargar ${savingsPending}, recibido ${prefilledSavings}`
    );

    const excessTotal = (savingsPending + 30).toFixed(2).replace('.', ',');
    await amountInput.fill(excessTotal);
    await modal.getByTestId('contribution-submit-btn').click();
    await modal.waitFor({ state: 'hidden', timeout: 5000 });

    const savingsExcessStatus = (await block.getByTestId('my-contrib-status-ahorro').innerText()).trim();
    assert.match(
      savingsExcessStatus,
      /Completado\s*·\s*30,00\s*€ por encima de lo previsto/i,
      `Exceso de 30 € en ahorro debe mostrarse sin pendiente negativo, recibido: "${savingsExcessStatus}"`
    );

    // 6) Cambiar a Modo Avanzado en móvil (390x844) y verificar paridad + completar gastos -> desaparece aviso
    await switchUiMode(page, 'avanzado');
    await block.waitFor({ state: 'visible', timeout: 5000 });
    await assertNoHorizontalOverflow(page, 'mobile-inicio-avanzado');
    assert.ok(
      await page.getByTestId('inicio-avanzado-record-contribution-btn').isVisible(),
      'El botón Registrar aportación debe estar visible en Inicio Avanzado'
    );

    const avanzadoSavingsStatus = (await block.getByTestId('my-contrib-status-ahorro').innerText()).trim();
    assert.match(avanzadoSavingsStatus, /Completado\s*·\s*30,00\s*€ por encima de lo previsto/i);

    // Completar exactamente el pendiente de Cuenta común abriendo desde la fila en Avanzado
    await block.getByTestId('my-contrib-row-cuenta_comun').click();
    await modal.waitFor({ state: 'visible', timeout: 5000 });
    await page.waitForTimeout(250);
    await modal.getByTestId('contribution-submit-btn').click();
    await modal.waitFor({ state: 'hidden', timeout: 5000 });

    const completedCommonStatus = (await block.getByTestId('my-contrib-status-cuenta_comun').innerText()).trim();
    assert.equal(completedCommonStatus, 'Completado', 'Al cubrir exactamente la previsión debe mostrar Completado');

    // Al estar ambas completadas, el aviso discreto NO debe mostrarse, pero el botón Registrar aportación sigue visible
    assert.equal(
      await block.getByTestId('inicio-early-month-notice').count(),
      0,
      'El aviso discreto debe desaparecer cuando no queda nada pendiente'
    );
    assert.ok(
      await page.getByTestId('inicio-avanzado-record-contribution-btn').isVisible(),
      'Registrar aportación debe seguir visible aunque todo esté completado'
    );

    assert.equal(pageErrors.length, 0, `Errores de página detectados: ${pageErrors.join(' | ')}`);
    console.log('✅ E2E «Mis aportaciones del mes» (móvil Sencillo y Avanzado) completado sin errores.');
  } finally {
    if (browser) await browser.close();
    preview.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('❌ E2E fallido:', err);
  process.exit(1);
});
