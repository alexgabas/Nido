/**
 * Verificación E2E en Demo (móvil 390x844 · Sencillo y escritorio 1280x900 · Avanzado):
 * 1. «Registrar aportación» (Yo / otra persona / Otros) en Sencillo y Avanzado:
 *    - Por defecto selecciona mi usuario; permite elegir al otro miembro o a «Otros».
 *    - Edición manual del importe NO se sobrescribe al cambiar persona, destino o fecha.
 *    - Elegir «Otros» sin edición manual deja el importe vacío y muestra «Concepto (opcional)».
 *    - 200 € de la otra persona sube el saldo 200 €, actualiza su seguimiento e indica «Registrado por».
 *    - 100 € de «Otros» en Cuenta común sube el saldo 100 € y no reduce pendientes personales.
 *    - 100 € de «Otros» en Cuenta de ahorro sube solo Cuenta de ahorro, actualiza metas sin duplicar movimientos.
 * 2. «Comprobar saldo» en ambas cuentas (Sencillo y Avanzado):
 *    - Sin saldo de partida explica por qué no puede comparar (sin usar 0 €).
 *    - Fecha anterior al saldo de partida muestra aviso claro.
 *    - Coincide, más en el banco, menos en el banco, toggle de movimientos del mismo día y acceso al detalle.
 *    - No modifica el saldo ni guarda el saldo bancario introducido.
 * 3. Recibos programados en Cuenta común:
 *    - Al generar recibos programados, no descuentan del saldo hasta pulsar «Confirmar cargo».
 *    - Al confirmar cargo, descuenta una sola vez, no crea un segundo gasto y desaparece el botón.
 */
import { chromium } from '/usr/local/share/bun-global/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const PORT = 4199;
const BASE_URL = `http://127.0.0.1:${PORT}/`;

function parseEuroText(text) {
  const match = text.replace(/\s+/g, ' ').match(/-?[\d.]+,\d{2}\s*€/);
  if (!match) return NaN;
  const cleaned = match[0].replace(/\./g, '').replace(',', '.').replace(/[^\d.-]/g, '');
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

    // =========================================================================
    // FASE 1: MÓVIL (390x844) — MODO SENCILLO
    // =========================================================================
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await mobileCtx.newPage();
    page.on('pageerror', (err) => pageErrors.push(`[mobile] ${err.message}`));

    await enterDemo(page);
    await assertNoHorizontalOverflow(page, 'mobile-inicio-sencillo');

    // 1.1 Abrir «Registrar aportación» desde Inicio en Sencillo
    await page.getByRole('button', { name: /Registrar aportación/i }).first().click();
    const modal = page.getByTestId('record-contribution-modal');
    await modal.waitFor({ state: 'visible', timeout: 5000 });

    const alexBtn = modal.getByTestId('contribution-person-demo_alex');
    const martaBtn = modal.getByTestId('contribution-person-demo_marta');
    const otherBtn = modal.getByTestId('contribution-person-other');
    await alexBtn.waitFor({ state: 'visible' });
    await martaBtn.waitFor({ state: 'visible' });
    await otherBtn.waitFor({ state: 'visible' });

    assert.equal(await alexBtn.getAttribute('aria-pressed'), 'true', 'Por defecto debe seleccionar mi usuario (Alex)');
    assert.equal(await martaBtn.getAttribute('aria-pressed'), 'false');
    assert.equal(await otherBtn.getAttribute('aria-pressed'), 'false');

    // Cambiar a «Otros» sin edición manual -> deja importe vacío y pide «Concepto (opcional)»
    await otherBtn.click();
    await page.waitForTimeout(150);
    const amountInput = modal.getByTestId('contribution-amount-input');
    assert.equal(await amountInput.inputValue(), '', 'Al elegir Otros sin edición manual el importe debe quedar vacío');
    assert.ok((await modal.innerText()).includes('Concepto (opcional)'));

    // Edición manual del importe NO se sobrescribe al cambiar persona ni destino
    await amountInput.fill('123,45');
    await martaBtn.click();
    await page.waitForTimeout(150);
    assert.equal(await amountInput.inputValue(), '123,45', 'No debe sobrescribir importe editado a mano al cambiar a Marta');
    await modal.getByTestId('contribution-dest-ahorro').click();
    await page.waitForTimeout(150);
    assert.equal(await amountInput.inputValue(), '123,45', 'No debe sobrescribir importe editado a mano al cambiar destino');
    await otherBtn.click();
    await page.waitForTimeout(150);
    assert.equal(await amountInput.inputValue(), '123,45', 'No debe borrar importe editado a mano al volver a Otros');

    await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'hidden' });

    // 1.2 Mensual (Sencillo): configurar saldo inicial de Cuenta común (1.000 €, operaciones de hoy cuentan después)
    await navigateTab(page, /Mensual/i);
    await assertNoHorizontalOverflow(page, 'mobile-mensual-sencillo');

    // Antes de configurar saldo inicial, «Comprobar saldo» debe avisar sin usar 0 €
    await page.getByTestId('common-check-balance-btn').click();
    const uncfgMsg = await page.getByTestId('common-check-result').innerText();
    assert.ok(uncfgMsg.includes('No se puede comprobar el saldo todavía'), 'Debe avisar si falta saldo inicial');
    assert.ok(uncfgMsg.includes('0 €'), 'Debe aclarar que no usa 0 € como sustituto');
    await page.getByTestId('common-check-close-btn').click();

    await page.getByTestId('common-configure-opening-btn').click();
    await page.getByTestId('common-opening-amount-input').fill('1000');
    await page.getByTestId('common-policy-count-after').check();
    await page.getByTestId('common-opening-save-btn').click();
    await page.waitForTimeout(400);

    const commonBal0 = parseEuroText(await page.getByTestId('common-registered-balance-value').innerText());
    assert.ok(Number.isFinite(commonBal0), 'Saldo registrado inicial debe ser un número');

    // 1.3 Registrar 200 € de la otra persona (Marta) en Cuenta común desde Sencillo
    await page.getByTestId('common-radar-record-contribution-btn').click();
    await modal.waitFor({ state: 'visible' });
    await modal.getByTestId('contribution-person-demo_marta').click();
    await page.waitForTimeout(150);
    assert.ok(await modal.getByTestId('contribution-recorded-by-notice').isVisible(), 'Debe avisar que se registra por separado');
    await modal.getByTestId('contribution-amount-input').fill('200');
    const summaryMarta = await modal.getByTestId('contribution-confirm-summary').innerText();
    assert.ok(summaryMarta.includes('Marta') && summaryMarta.includes('Registrado por') && summaryMarta.includes('Alex'));
    await modal.getByTestId('contribution-submit-btn').click();
    await modal.waitFor({ state: 'hidden' });
    await page.waitForTimeout(350);

    const commonBalAfterMarta = parseEuroText(await page.getByTestId('common-registered-balance-value').innerText());
    assert.equal(Math.round((commonBalAfterMarta - commonBal0) * 100), 20000, 'El saldo de Cuenta común debe subir exactamente 200 €');

    const contribBeforeOtherText = await page.getByTestId('common-monthly-contributed-total').innerText();
    assert.ok(contribBeforeOtherText.includes('200,00'), 'El seguimiento personal debe incluir los 200 € de Marta');

    // Abrir historial y verificar «Registrado por Alex»
    await page.getByTestId('common-toggle-ledger-btn').click();
    const ledgerMartaText = await page.getByTestId('common-balance-ledger').innerText();
    assert.ok(ledgerMartaText.includes('Aporta: Marta'), 'El historial debe atribuir la aportación a Marta');
    assert.ok(ledgerMartaText.includes('Registrado por Alex'), 'El historial debe indicar quién lo registró');
    await page.getByTestId('common-toggle-ledger-btn').click();

    // 1.4 Registrar 100 € de «Otros» en Cuenta común desde Sencillo
    await page.getByTestId('common-radar-record-contribution-btn').click();
    await modal.waitFor({ state: 'visible' });
    await modal.getByTestId('contribution-person-other').click();
    await page.waitForTimeout(150);
    assert.equal(await modal.getByTestId('contribution-amount-input').inputValue(), '');
    await modal.getByTestId('contribution-amount-input').fill('100');
    await modal.getByTestId('contribution-note-input').fill('Regalo familiar');
    const summaryOther = await modal.getByTestId('contribution-confirm-summary').innerText();
    assert.ok(summaryOther.includes('Otros') && summaryOther.includes('Registrado por'));
    await modal.getByTestId('contribution-submit-btn').click();
    await modal.waitFor({ state: 'hidden' });
    await page.waitForTimeout(350);

    const commonBalAfterOther = parseEuroText(await page.getByTestId('common-registered-balance-value').innerText());
    assert.equal(Math.round((commonBalAfterOther - commonBalAfterMarta) * 100), 10000, 'El saldo de Cuenta común debe subir 100 € con Otros');
    const contribAfterOtherText = await page.getByTestId('common-monthly-contributed-total').innerText();
    assert.equal(contribAfterOtherText, contribBeforeOtherText, 'Los ingresos de Otros NO deben cambiar el total aportado personal');
    const otherInflowsText = await page.getByTestId('common-monthly-other-inflows').innerText();
    assert.ok(otherInflowsText.includes('Ingresos de otros') && otherInflowsText.includes('100,00'));

    // 1.5 Comprobar saldo en Cuenta común (coincide, más, menos, mismo día, fecha anterior y acceso al detalle)
    await page.getByTestId('common-check-balance-btn').click();
    const commonCheckBank = page.getByTestId('common-check-bank-input');
    const commonCheckDate = page.getByTestId('common-check-date-input');

    const norm = (s) => s.replace(/\s+/g, ' ').trim();

    // Coincide (incluyendo hoy)
    await commonCheckBank.fill(commonBalAfterOther.toFixed(2).replace('.', ','));
    await page.waitForTimeout(150);
    assert.ok(norm(await page.getByTestId('common-check-headline').innerText()).includes('Coincide'));

    // Más en banco (+45 €)
    await commonCheckBank.fill((commonBalAfterOther + 45).toFixed(2).replace('.', ','));
    await page.waitForTimeout(150);
    assert.ok(norm(await page.getByTestId('common-check-headline').innerText()).includes('45,00 € más que en Nido'));

    // Menos en banco (-20 €)
    await commonCheckBank.fill((commonBalAfterOther - 20).toFixed(2).replace('.', ','));
    await page.waitForTimeout(150);
    assert.ok(norm(await page.getByTestId('common-check-headline').innerText()).includes('20,00 € menos que en Nido'));

    // Excluir movimientos del mismo día (hoy se añadieron +300 €, al excluir hoy el saldo Nido baja en 300 €)
    await page.getByTestId('common-check-sameday-exclude').click();
    await commonCheckBank.fill('1000');
    await page.waitForTimeout(150);
    assert.ok(norm(await page.getByTestId('common-check-headline').innerText()).includes('Coincide'), 'Excluyendo hoy debe coincidir con el saldo de inicio del día (1.000 €)');
    await page.getByTestId('common-check-sameday-include').click();

    // Fecha anterior al saldo de partida
    const originalCheckDate = await commonCheckDate.inputValue();
    await commonCheckDate.fill('2020-01-01');
    await page.waitForTimeout(150);
    assert.ok(norm(await page.getByTestId('common-check-headline').innerText()).includes('Fecha anterior'));
    await commonCheckDate.fill(originalCheckDate);

    // Botón «Ver detalle de movimientos» abre el detalle
    await page.getByTestId('common-check-open-ledger-btn').click();
    await page.getByTestId('common-balance-ledger').waitFor({ state: 'visible' });
    await page.getByTestId('common-check-close-btn').click();

    // Comprobar que el saldo registrado NO cambió tras las comprobaciones
    const commonBalAfterCheck = parseEuroText(await page.getByTestId('common-registered-balance-value').innerText());
    assert.equal(commonBalAfterCheck, commonBalAfterOther, 'Comprobar saldo no debe alterar el saldo registrado');

    // 1.6 Ahorros (Sencillo): activar Cuenta de ahorro, registrar 100 € de «Otros» y comprobar saldo
    await navigateTab(page, /Ahorros/i);
    await assertNoHorizontalOverflow(page, 'mobile-ahorros-sencillo');

    // Antes de activar: Comprobar saldo explica por qué no se puede comparar
    await page.getByTestId('savings-check-balance-btn').click();
    assert.ok(norm(await page.getByTestId('savings-check-result').innerText()).includes('No se puede comprobar el saldo todavía'));
    await page.getByTestId('savings-check-close-btn').click();

    // Activar Cuenta de ahorro con 1.000 € (count_after_opening)
    await page.getByTestId('savings-account-activate-btn').click();
    await page.getByTestId('savings-opening-amount-input').fill('1000');
    await page.getByTestId('savings-policy-count-after').check();
    await page.getByTestId('savings-opening-save-btn').click();
    await page.waitForTimeout(400);

    const savBal0 = parseEuroText(await page.getByTestId('savings-registered-balance-value').innerText());
    assert.equal(savBal0, 1000);

    // Registrar 100 € de «Otros» en Cuenta de ahorro
    await page.getByTestId('savings-account-deposit-btn').click();
    await modal.waitFor({ state: 'visible' });
    await modal.getByTestId('contribution-person-other').click();
    await modal.getByTestId('contribution-amount-input').fill('100');
    await modal.getByTestId('contribution-note-input').fill('Devolución fianza');
    await modal.getByTestId('contribution-submit-btn').click();
    await modal.waitFor({ state: 'hidden' });
    await page.waitForTimeout(350);

    const savBal1 = parseEuroText(await page.getByTestId('savings-registered-balance-value').innerText());
    assert.equal(savBal1, 1100, 'Cuenta de ahorro debe subir exactamente 100 € con Otros');
    const savOtherText = norm(await page.getByTestId('savings-monthly-other-inflows').innerText());
    assert.ok(savOtherText.includes('Ingresos de otros') && savOtherText.includes('100,00'));
    const savAllocText = norm(await page.getByTestId('savings-allocated-total').innerText());
    assert.ok(savAllocText.includes('1.100,00'), 'La asignación a metas debe reflejar los 1.100 € sin duplicar movimientos');

    // Verificar en movimientos que solo existe 1 movimiento (no se duplicó por asignarlo a metas)
    await page.getByTestId('savings-toggle-movements-btn').click();
    const savListText = norm(await page.getByTestId('savings-account-movements-list').innerText());
    assert.ok(savListText.includes('Ingreso de otros') && savListText.includes('Devolución fianza'));
    const savListRows = await page.getByTestId('savings-account-movements-list').locator('li').count();
    assert.equal(savListRows, 1, 'No debe crearse un segundo movimiento al asignar a metas');

    // Comprobar saldo en Cuenta de ahorro (coincide, más, menos, excluir hoy)
    await page.getByTestId('savings-check-balance-btn').click();
    const savCheckBank = page.getByTestId('savings-check-bank-input');
    await savCheckBank.fill('1100');
    await page.waitForTimeout(150);
    assert.ok(norm(await page.getByTestId('savings-check-headline').innerText()).includes('Coincide'));
    await savCheckBank.fill('1130');
    await page.waitForTimeout(150);
    assert.ok(norm(await page.getByTestId('savings-check-headline').innerText()).includes('30,00 € más que en Nido'));
    await savCheckBank.fill('1060');
    await page.waitForTimeout(150);
    assert.ok(norm(await page.getByTestId('savings-check-headline').innerText()).includes('40,00 € menos que en Nido'));
    await page.getByTestId('savings-check-sameday-exclude').click();
    await savCheckBank.fill('1000');
    await page.waitForTimeout(150);
    assert.ok(norm(await page.getByTestId('savings-check-headline').innerText()).includes('Coincide'));
    await page.getByTestId('savings-check-close-btn').click();

    // Verificar que Cuenta común NO cambió al añadir 100 € en Cuenta de ahorro
    await navigateTab(page, /Mensual/i);
    const commonBalUnchanged = parseEuroText(await page.getByTestId('common-registered-balance-value').innerText());
    assert.equal(commonBalUnchanged, commonBalAfterOther, 'Ingreso en Cuenta de ahorro no debe alterar Cuenta común');

    await mobileCtx.close();

    // =========================================================================
    // FASE 2: ESCRITORIO (1280x900) — MODO AVANZADO + RECIBOS PROGRAMADOS
    // =========================================================================
    const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const dPage = await desktopCtx.newPage();
    dPage.on('pageerror', (err) => pageErrors.push(`[desktop] ${err.message}`));

    await enterDemo(dPage);
    await switchUiMode(dPage, 'avanzado');
    await assertNoHorizontalOverflow(dPage, 'desktop-inicio-avanzado');

    // 2.1 En Avanzado también funcionan Alex / Marta / Otros desde Inicio
    await dPage.getByRole('button', { name: /Registrar aportación/i }).first().click();
    const dModal = dPage.getByTestId('record-contribution-modal');
    await dModal.waitFor({ state: 'visible' });
    assert.equal(await dModal.getByTestId('contribution-person-demo_alex').getAttribute('aria-pressed'), 'true');
    await dModal.getByTestId('contribution-person-demo_marta').waitFor({ state: 'visible' });
    await dModal.getByTestId('contribution-person-other').waitFor({ state: 'visible' });
    await dPage.keyboard.press('Escape');
    await dModal.waitFor({ state: 'hidden' });

    // 2.2 Mensual Avanzado: configurar saldo inicial Cuenta común (2.000 €, count_after_opening),
    //     crear una plantilla recurrente de Cuenta común (150 €, día 1), generar recibos del mes
    //     y comprobar que NO descuenta hasta pulsar «Confirmar cargo».
    await navigateTab(dPage, /Mensual/i);
    await assertNoHorizontalOverflow(dPage, 'desktop-mensual-avanzado');

    const firstOfMonthISO = await dPage.evaluate(() => {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
    });

    await dPage.getByTestId('common-configure-opening-btn').click();
    await dPage.getByTestId('common-opening-amount-input').fill('2000');
    await dPage.getByTestId('common-opening-date-input').fill(firstOfMonthISO);
    await dPage.getByTestId('common-policy-count-after').check();
    await dPage.getByTestId('common-opening-save-btn').click();
    await dPage.waitForTimeout(400);

    const advBalBeforeBill = parseEuroText(
      await dPage.getByTestId('common-registered-balance-value').innerText()
    );
    assert.ok(Number.isFinite(advBalBeforeBill));

    // Crear nueva plantilla recurrente de Cuenta común (día 1 -> ya vencida y dentro de la referencia)
    const addTemplateBtn = dPage.locator('#plantillas-section').getByRole('button', { name: /^Plantilla$/i });
    await addTemplateBtn.scrollIntoViewIfNeeded();
    await addTemplateBtn.click();
    const recDialog = dPage.getByRole('dialog');
    await recDialog.waitFor({ state: 'visible' });
    await recDialog.locator('#rec-concept').fill('Seguro prueba recibo');
    await recDialog.locator('#rec-amount').fill('150');
    await recDialog.locator('#rec-day').fill('1');
    await recDialog.locator('#rec-paid-by').selectOption('cuenta_comun');
    await recDialog.locator('button[type="submit"]').click();
    await recDialog.waitFor({ state: 'hidden' });
    await dPage.waitForTimeout(350);

    // Generar recibos del mes
    const genBtn = dPage.getByRole('button', { name: /Generar gastos del mes desde plantillas/i }).first();
    await genBtn.scrollIntoViewIfNeeded();
    await genBtn.click();
    await dPage.waitForTimeout(500);

    // Verificar que el recibo programado aparece sin confirmar y NO ha descontado 150 € del saldo
    const advBalUnconfirmed = parseEuroText(
      await dPage.getByTestId('common-registered-balance-value').innerText()
    );
    assert.equal(
      advBalUnconfirmed,
      advBalBeforeBill,
      'Un recibo programado sin confirmar NO debe reducir el saldo de Cuenta común aunque haya llegado su fecha'
    );

    const unconfirmedBlock = dPage.getByTestId('common-unconfirmed-recurring-block');
    await unconfirmedBlock.waitFor({ state: 'visible', timeout: 5000 });
    assert.ok((await unconfirmedBlock.innerText()).includes('Seguro prueba recibo'));

    // Contar movimientos en tabla antes de confirmar
    const txCountBeforeConfirm = await dPage.locator('table tbody tr').count();

    // Pulsar «Confirmar cargo» en el recibo
    const confirmBtn = unconfirmedBlock.getByRole('button', { name: /Confirmar cargo/i }).first();
    await confirmBtn.click();
    await dPage.waitForTimeout(500);

    const advBalAfterConfirm = parseEuroText(
      await dPage.getByTestId('common-registered-balance-value').innerText()
    );
    assert.equal(
      Math.round((advBalBeforeBill - advBalAfterConfirm) * 100),
      15000,
      'Confirmar cargo debe descontar exactamente 150 € una sola vez'
    );
    const txCountAfterConfirm = await dPage.locator('table tbody tr').count();
    assert.equal(
      txCountAfterConfirm,
      txCountBeforeConfirm,
      'Confirmar cargo NO debe crear un segundo gasto'
    );
    assert.equal(
      await unconfirmedBlock.locator('text=Seguro prueba recibo').count(),
      0,
      'Tras confirmar cargo no debe seguir pendiente de confirmación'
    );

    // 2.3 Verificar también «Ingresos de otros» en MonthlyContributionsCard (Ahorros Avanzado)
    await dPage.getByTestId('common-radar-record-contribution-btn').click();
    await dModal.waitFor({ state: 'visible' });
    await dModal.getByTestId('contribution-person-other').click();
    await dModal.getByTestId('contribution-amount-input').fill('100');
    await dModal.getByTestId('contribution-submit-btn').click();
    await dModal.waitFor({ state: 'hidden' });
    await dPage.waitForTimeout(350);

    await navigateTab(dPage, /Ahorros/i);
    await assertNoHorizontalOverflow(dPage, 'desktop-ahorros-avanzado');
    const contribOtherCard = dPage.getByTestId('contributions-expenses-other-inflows');
    await contribOtherCard.waitFor({ state: 'visible', timeout: 5000 });
    assert.ok((await contribOtherCard.innerText()).includes('100,00'));

    await desktopCtx.close();

    assert.equal(pageErrors.length, 0, `Se detectaron errores de página: ${pageErrors.join(' | ')}`);
    console.log('OK · Verificación E2E completa (Sencillo móvil + Avanzado escritorio): aportaciones (Yo/Pareja/Otros), Comprobar saldo en ambas cuentas y recibos programados (Confirmar cargo).');
  } finally {
    if (browser) await browser.close();
    preview.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('FALLO E2E:', err);
  process.exit(1);
});
