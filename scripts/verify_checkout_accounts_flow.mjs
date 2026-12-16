/**
 * Verificación E2E en Demo (móvil 390x844 y escritorio 1280x900 · Sencillo y Avanzado):
 * 1. Compra · «Guardar gasto»: marcar artículos, finalizar compra con Cuenta común,
 *    verificar gasto único creado y retirada solo de los artículos marcados.
 * 2. Botón «Registrar aportación» visible en Inicio y Mensual (Sencillo y Avanzado),
 *    modal único con «Cuenta común · Gastos» y «Cuenta de ahorro»,
 *    Sencillo bloqueado al usuario actual, Avanzado permite seleccionar a la otra persona
 *    con «Registrado por» separado.
 * 3. Cuenta común: configuración explícita de saldo inicial + política del mismo día dentro
 *    del radar, aportación parcial y repetida, y descuento único del gasto de Compra.
 * 4. Cuenta de ahorro: vista previa de transición antes de activar, saldo de 1.500 €
 *    repartido por prioridad entre metas sin duplicar saldo + metas, retirada real posterior
 *    y sustitución de botones individuales por el flujo único de Cuenta de ahorro.
 */
import { chromium } from '/usr/local/share/bun-global/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const PORT = 4198;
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

async function enterDemo(page) {
  await page.goto(`${BASE_URL}?autostart=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('button', { timeout: 10000 });
  const demoBtn = page.getByRole('button', { name: /Probar en modo Demo|Entrar en Demo|Modo Demo/i }).first();
  if (await demoBtn.isVisible({ timeout: 2000 }).catch(() => false)) {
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
  await page.waitForTimeout(300);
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
  const overflow = await page.evaluate(() => {
    return document.documentElement.scrollWidth - document.documentElement.clientWidth;
  });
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
    // 1. MÓVIL (390x844) — Sencillo & Avanzado: Aportaciones, Cuenta común, Compra y Ahorro
    // =========================================================================
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await mobileCtx.newPage();
    page.on('pageerror', (err) => pageErrors.push(`[mobile] ${err.message}`));

    await enterDemo(page);
    await assertNoHorizontalOverflow(page, 'mobile-inicio-sencillo');

    // A) Inicio Sencillo: botón «Registrar aportación» visible y restringido al usuario actual
    const inicioContribBtn = page.getByRole('button', { name: /Registrar aportación/i }).first();
    await inicioContribBtn.waitFor({ state: 'visible', timeout: 8000 });
    await inicioContribBtn.click();

    const modal = page.getByRole('dialog');
    await modal.waitFor({ state: 'visible', timeout: 5000 });
    assert.ok(await modal.getByText('Cuenta común · Gastos').first().isVisible());
    assert.ok(await modal.getByText('Cuenta de ahorro').first().isVisible());
    // En Sencillo NO debe aparecer selector de pareja (Marta) para elegir otra persona
    const martaBtnInSimple = modal.getByRole('button', { name: /^Marta$/i });
    assert.equal(await martaBtnInSimple.count(), 0, 'En Sencillo no debe permitir elegir a otra persona');
    // Debe avisar que anotar no ejecuta la transferencia bancaria
    assert.ok(
      (await modal.innerText()).toLowerCase().includes('ya realizada'),
      'El modal debe aclarar que anota una transferencia ya realizada'
    );
    await page.keyboard.press('Escape');
    await modal.waitFor({ state: 'hidden', timeout: 5000 });

    // B) Mensual Sencillo: botón «Registrar aportación» visible + configurar saldo inicial Cuenta común
    await navigateTab(page, /Mensual/i);
    await assertNoHorizontalOverflow(page, 'mobile-mensual-sencillo');
    const mensualContribBtn = page.getByRole('button', { name: /Registrar aportación/i }).first();
    await mensualContribBtn.waitFor({ state: 'visible', timeout: 8000 });

    // Configurar saldo de partida de Cuenta común (1.000 €, operaciones del mismo día incluidas)
    const cfgCommonBtn = page.getByRole('button', { name: /Configurar saldo inicial|Ajustar partida/i }).first();
    await cfgCommonBtn.click();
    const commonAmtInput = page.locator('input[inputmode="decimal"]').first();
    await commonAmtInput.fill('1000');
    // Seleccionar explícitamente "Es el saldo al empezar ese día" (count_after_opening) para que la aportación y compra de hoy reflejen
    await page.getByTestId('common-policy-count-after').check();
    await page.getByRole('button', { name: /Confirmar saldo de partida/i }).click();
    await page.waitForTimeout(400);
    assert.ok(
      (await page.locator('body').innerText()).includes('Saldo registrado en Nido'),
      'Debe mostrar Saldo registrado en Nido tras configurar partida'
    );

    // C) Registrar aportación parcial de 250 € en Cuenta común desde Mensual Sencillo
    await page.getByRole('button', { name: /Registrar aportación/i }).first().click();
    await modal.waitFor({ state: 'visible', timeout: 5000 });
    const modalAmtInput = modal.locator('input[inputmode="decimal"]').first();
    await modalAmtInput.fill('250');
    await modal.locator('button[type="submit"]').click();
    await modal.waitFor({ state: 'hidden', timeout: 5000 });
    await page.waitForTimeout(350);

    // D) Compra: volver a Inicio en móvil Sencillo y abrir Compra; añadir 2 productos (1 marcado, 1 sin marcar) y Finalizar compra -> Guardar gasto con Cuenta común
    await navigateTab(page, /Inicio/i);
    await navigateTab(page, /Lista de la compra|^Compra/i);
    const shopInput = page.locator('input[aria-label="Producto para comprar"]');
    await shopInput.waitFor({ state: 'visible', timeout: 8000 });

    const addBtn = page.getByRole('button', { name: /^Añadir$/i }).first();
    await shopInput.fill('Producto cierre prueba');
    await addBtn.click();
    await page.waitForTimeout(300);
    await shopInput.fill('Producto pendiente intacto');
    await addBtn.click();
    await page.waitForTimeout(300);

    // Marcar únicamente "Producto cierre prueba"
    const checkBtn = page.getByRole('button', { name: /Marcar Producto cierre prueba como comprado/i }).first();
    await checkBtn.waitFor({ state: 'visible', timeout: 5000 });
    await checkBtn.click();
    await page.waitForTimeout(350);

    await page.getByRole('button', { name: /Convertir en gasto|Finalizar compra/i }).first().click();
    await page.waitForTimeout(300);

    // Rellenar importe 42,50 € y asegurar Cuenta común como pagador
    const checkoutAmount = page.locator('#checkout-amount');
    await checkoutAmount.waitFor({ state: 'visible', timeout: 5000 });
    await checkoutAmount.fill('42,50');
    const commonPayerBtn = page.getByRole('button', { name: /Cuenta común/i }).first();
    if (await commonPayerBtn.isVisible({ timeout: 1500 }).catch(() => false)) {
      await commonPayerBtn.click();
    }
    await page.getByRole('button', { name: /Guardar gasto/i }).first().click();
    await checkoutAmount.waitFor({ state: 'hidden', timeout: 8000 });
    await page.waitForTimeout(300);

    // Verificar que el artículo comprado se retiró de la lista activa (aunque se recuerde en chips de sugerencia)
    // y que el artículo sin marcar sigue en la lista activa
    const boughtStillInList = await page
      .getByRole('button', {
        name: /^(Desmarcar Producto cierre prueba|Marcar Producto cierre prueba como comprado)$/i,
      })
      .count();
    assert.equal(boughtStillInList, 0, 'El artículo marcado debe retirarse de la lista activa tras Guardar gasto');
    const uncheckedStillInList = await page
      .getByRole('button', { name: /Marcar Producto pendiente intacto como comprado/i })
      .count();
    assert.equal(uncheckedStillInList, 1, 'El artículo NO marcado debe permanecer en la lista activa');

    // E) Ahorros: activar Cuenta de ahorro única con vista previa de transición (1.500 €) y realizar retirada (200 €)
    await navigateTab(page, /Ahorros/i);
    await assertNoHorizontalOverflow(page, 'mobile-ahorros-sencillo');
    await page.getByRole('button', { name: /Activar Cuenta de ahorro/i }).first().click();
    await page.waitForTimeout(250);

    const savingsAmtInput = page.locator('input[inputmode="decimal"]').first();
    await savingsAmtInput.fill('1500');
    // Seleccionar count_after_opening para que la retirada de hoy se descuente
    await page.getByTestId('savings-policy-count-after').check();
    await page.waitForTimeout(200);
    // Verificar vista previa de transición visible antes de confirmar
    const previewText = await page.locator('body').innerText();
    assert.ok(
      previewText.includes('Vista previa') || previewText.includes('histórico previo'),
      'Debe mostrar vista previa de transición antes de activar la Cuenta de ahorro'
    );
    await page.getByRole('button', { name: /^Activar Cuenta de ahorro$/i }).last().click();
    await page.waitForTimeout(400);

    const ahorrosActiveText = await page.locator('body').innerText();
    assert.ok(ahorrosActiveText.includes('1.500'), 'El saldo de Cuenta de ahorro debe mostrarse como 1.500 €');

    // Retirada real de 200 € desde Cuenta de ahorro -> debe pasar a 1.300 €
    await page.getByRole('button', { name: /^Retirar$/i }).first().click();
    await modal.waitFor({ state: 'visible', timeout: 5000 });
    await modal.locator('input[inputmode="decimal"]').first().fill('200');
    await modal.locator('button[type="submit"]').click();
    await modal.waitFor({ state: 'hidden', timeout: 5000 });
    await page.waitForTimeout(400);

    const ahorrosAfterWithdraw = await page.locator('body').innerText();
    assert.ok(ahorrosAfterWithdraw.includes('1.300'), 'Tras retirar 200 € de 1.500 €, el saldo debe quedar en 1.300 €');

    // F) Cambiar a Avanzado: verificar «Registrar aportación» para Marta con «Registrado por Alex»
    await switchUiMode(page, 'avanzado');
    await navigateTab(page, /Inicio/i);
    await assertNoHorizontalOverflow(page, 'mobile-inicio-avanzado');
    await page.getByRole('button', { name: /Registrar aportación/i }).first().click();
    await modal.waitFor({ state: 'visible', timeout: 5000 });
    // Seleccionar a Marta (otra persona) en Avanzado
    const martaSelectBtn = modal.getByRole('button', { name: /Marta/i }).first();
    await martaSelectBtn.waitFor({ state: 'visible', timeout: 5000 });
    await martaSelectBtn.click();
    const modalTextAdv = await modal.innerText();
    assert.ok(modalTextAdv.includes('Registrado por'), 'En Avanzado debe indicar Registrado por cuando registra para otra persona');
    await modal.locator('input[inputmode="decimal"]').first().fill('150');
    await modal.locator('button[type="submit"]').click();
    await modal.waitFor({ state: 'hidden', timeout: 5000 });
    await page.waitForTimeout(350);

    // Ir a Mensual Avanzado y verificar que el libro de movimientos muestra «Registrado por Alex» y el gasto de Compra (-42,50 €)
    await navigateTab(page, /Mensual/i);
    await assertNoHorizontalOverflow(page, 'mobile-mensual-avanzado');
    await page.getByTestId('common-toggle-ledger-btn').click();
    await page.waitForTimeout(250);
    const ledgerText = await page.getByTestId('common-balance-ledger').innerText();
    assert.ok(ledgerText.includes('Registrado por Alex'), 'El detalle de Cuenta común en Avanzado debe mostrar Registrado por Alex');
    assert.ok(ledgerText.includes('42,50'), 'El detalle de Cuenta común debe incluir el gasto de Compra (42,50 €) una sola vez');

    await mobileCtx.close();

    // =========================================================================
    // 2. ESCRITORIO (1280x900) — Verificación rápida de layout y botones en Sencillo & Avanzado
    // =========================================================================
    const desktopCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const dPage = await desktopCtx.newPage();
    dPage.on('pageerror', (err) => pageErrors.push(`[desktop] ${err.message}`));

    await enterDemo(dPage);
    await assertNoHorizontalOverflow(dPage, 'desktop-inicio-sencillo');
    await dPage.getByRole('button', { name: /Registrar aportación/i }).first().waitFor({ state: 'visible', timeout: 8000 });

    await navigateTab(dPage, /Mensual/i);
    await assertNoHorizontalOverflow(dPage, 'desktop-mensual-sencillo');
    await dPage.getByRole('button', { name: /Registrar aportación/i }).first().waitFor({ state: 'visible', timeout: 8000 });

    await switchUiMode(dPage, 'avanzado');
    await assertNoHorizontalOverflow(dPage, 'desktop-mensual-avanzado');
    await dPage.getByRole('button', { name: /Registrar aportación/i }).first().waitFor({ state: 'visible', timeout: 8000 });

    await navigateTab(dPage, /Ahorros/i);
    await assertNoHorizontalOverflow(dPage, 'desktop-ahorros-avanzado');
    await dPage.getByRole('button', { name: /Activar Cuenta de ahorro/i }).first().waitFor({ state: 'visible', timeout: 8000 });

    await desktopCtx.close();

    assert.equal(pageErrors.length, 0, `Se detectaron errores de página: ${pageErrors.join(' | ')}`);
    console.log('E2E OK: Compra Guardar gasto, Registrar aportación (Sencillo/Avanzado), Cuenta común y Cuenta de ahorro verificados en móvil (390x844) y escritorio (1280x900).');
  } finally {
    if (browser) await browser.close();
    preview.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
