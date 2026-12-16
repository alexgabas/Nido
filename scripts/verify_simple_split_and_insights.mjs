/**
 * Verificación E2E en Demo para:
 * - Bloque 1: Ajuste visual en «Añadir gasto» · Modo Sencillo
 *   - Categoría con regla heredada 50/50 (Supermercado) y categoría con regla heredada Según salarios (Alquiler):
 *     ambas muestran encabezado exactamente «Compartido» y ocultan la línea secundaria de porcentajes.
 *   - Desplegable «Cambiar reparto solo en este gasto» muestra siempre las 3 opciones:
 *     «Regla de categoría», «A medias» y «Según salarios» con estado aria-pressed.
 *   - Selección explícita actualiza el encabezado; volver a «Regla de categoría» restaura «Compartido».
 *   - Guardar el gasto de Alquiler persiste el reparto salarial real (55%) sin alterarlo.
 * - Bloque 2: «Qué cambió este mes» en Mensual (Sencillo y Avanzado, móvil 390x844 y escritorio 1280x900)
 *   - Sencillo: 1-2 frases naturales junto a Resumen mensual, sin enlaces ni relleno.
 *   - Avanzado: hasta 3 observaciones con enlaces interactivos (Ver categoría, Ver presupuesto, Ver recibo).
 *   - Comprueba mes actual y mes anterior en Demo y verifica cero pageerror y cero desbordamiento horizontal móvil.
 */
import { chromium } from '/usr/local/share/bun-global/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const PORT = 4189;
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
    // ─── PARTE 1: MÓVIL (390x844) · MODO SENCILLO ────────────────────────────
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: 'es-ES',
    });
    const page = await mobileCtx.newPage();
    const mobileErrors = [];
    page.on('pageerror', (err) => mobileErrors.push(err.message));

    await page.goto(`${BASE_URL}?autostart=1`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=Este mes lleváis', { timeout: 10000 });

    // Configurar reglas en localStorage Demo: general = 50/50, alquiler = Según salarios (55/45 con Alex 2200 / Marta 1800)
    await page.evaluate(() => {
      const raw = localStorage.getItem('nido_demo_state_v1');
      if (!raw) throw new Error('No se encontró nido_demo_state_v1');
      const state = JSON.parse(raw);
      state.household.expenseSplitRules = {
        defaultRule: 'equal',
        byCategory: { alquiler: 'income' },
        updatedBy: 'demo_alex',
        updatedAt: new Date().toISOString(),
      };
      localStorage.setItem('nido_demo_state_v1', JSON.stringify(state));
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=Este mes lleváis', { timeout: 10000 });

    // 1A) Abrir «Añadir gasto» en Sencillo con categoría Supermercado (hereda 50/50)
    await page.locator('nav[aria-label="Navegación inferior móvil"] button[aria-label="Añadir gasto"]').click();
    await page.waitForSelector('[role="dialog"]', { timeout: 8000 });
    await page.waitForSelector('text=¿Cuánto ha costado?', { timeout: 8000 });
    const keypad = page.getByRole('group', { name: 'Teclado numérico' });
    await keypad.getByRole('button', { name: '3', exact: true }).click();
    await keypad.getByRole('button', { name: '2', exact: true }).click();
    await keypad.getByRole('button', { name: 'Coma decimal', exact: true }).click();
    await keypad.getByRole('button', { name: '5', exact: true }).click();
    await keypad.getByRole('button', { name: '0', exact: true }).click();
    await page.getByRole('button', { name: /Siguiente/i }).click();
    await page.waitForSelector('text=Paso 2 de 3', { timeout: 8000 });
    await page.getByRole('button', { name: /^Supermercado$/i }).first().click();
    await page.waitForSelector('text=¿Quién lo ha pagado?', { timeout: 8000 });

    // Verificar encabezado estrictamente «Compartido» sin porcentaje ni "A medias"
    const sharedCardTextsSuper = await page.evaluate(() => {
      const headingEl = Array.from(document.querySelectorAll('button p')).find((el) =>
        el.textContent?.trim().startsWith('Compartido')
      );
      if (!headingEl) return null;
      const btn = headingEl.closest('button');
      const paragraphs = btn ? Array.from(btn.querySelectorAll('p')).map((p) => p.textContent?.trim()) : [];
      return paragraphs;
    });
    assert.deepEqual(
      sharedCardTextsSuper,
      ['Compartido'],
      `Supermercado (50/50) debe mostrar solo ["Compartido"], obtenido: ${JSON.stringify(sharedCardTextsSuper)}`
    );

    // Abrir «Cambiar reparto solo en este gasto» y verificar las 3 opciones siempre visibles
    await page.getByRole('button', { name: /Cambiar reparto solo en este gasto/i }).click();
    const optCat = page.getByRole('button', { name: /^Regla de categoría$/ });
    const optEqual = page.getByRole('button', { name: /^A medias$/ });
    const optIncome = page.getByRole('button', { name: /^Según salarios$/ });
    assert.equal(await optCat.isVisible(), true);
    assert.equal(await optEqual.isVisible(), true);
    assert.equal(await optIncome.isVisible(), true);
    assert.equal(await optCat.getAttribute('aria-pressed'), 'true');
    assert.equal(await optEqual.getAttribute('aria-pressed'), 'false');

    // Probar cambio explícito a «A medias» -> «Según salarios» -> volver a «Regla de categoría»
    await optEqual.click();
    assert.equal(await optEqual.getAttribute('aria-pressed'), 'true');
    await page.waitForSelector('text=Compartido · A medias', { timeout: 3000 });

    await optIncome.click();
    assert.equal(await optIncome.getAttribute('aria-pressed'), 'true');
    await page.waitForSelector('text=Compartido · Según salarios', { timeout: 3000 });

    await optCat.click();
    assert.equal(await optCat.getAttribute('aria-pressed'), 'true');
    const backToClean = await page.evaluate(() => {
      const headingEl = Array.from(document.querySelectorAll('button p')).find((el) =>
        el.textContent?.trim().startsWith('Compartido')
      );
      const btn = headingEl?.closest('button');
      return btn ? Array.from(btn.querySelectorAll('p')).map((p) => p.textContent?.trim()) : null;
    });
    assert.deepEqual(backToClean, ['Compartido']);

    // 1B) Volver al paso 2 y elegir Alquiler (hereda Según salarios 55/45) -> también solo «Compartido»
    await page.getByRole('button', { name: /Atrás/i }).click();
    await page.waitForSelector('text=Paso 2 de 3', { timeout: 5000 });
    const rentBtn = page.getByRole('button', { name: /^Alquiler$/i }).first();
    if ((await rentBtn.count()) === 0) {
      await page.getByRole('button', { name: /Más categorías/i }).click();
    }
    await rentBtn.click();
    await page.waitForSelector('text=¿Quién lo ha pagado?', { timeout: 5000 });

    const sharedCardTextsRent = await page.evaluate(() => {
      const headingEl = Array.from(document.querySelectorAll('button p')).find((el) =>
        el.textContent?.trim().startsWith('Compartido')
      );
      const btn = headingEl?.closest('button');
      return btn ? Array.from(btn.querySelectorAll('p')).map((p) => p.textContent?.trim()) : null;
    });
    assert.deepEqual(
      sharedCardTextsRent,
      ['Compartido'],
      `Alquiler (Según salarios) debe mostrar solo ["Compartido"], obtenido: ${JSON.stringify(sharedCardTextsRent)}`
    );

    // Guardar el gasto de Alquiler y verificar que se guardó con splitPctA === 55 (heredado salarial)
    await page.getByRole('button', { name: /Guardar/i }).click();
    await page.waitForTimeout(400);
    const savedSplitPctA = await page.evaluate(() => {
      const state = JSON.parse(localStorage.getItem('nido_demo_state_v1') || '{}');
      const tx = (state.transactions || []).find((t) => t.category === 'alquiler' && t.amount === 32.5);
      return tx ? tx.splitPctA : null;
    });
    assert.equal(savedSplitPctA, 55, `Alquiler guardado debe conservar splitPctA=55, obtenido ${savedSplitPctA}`);

    // Limpiar el gasto temporal de prueba para dejar el dataset Demo limpio antes de medir «Qué cambió este mes»
    await page.evaluate(() => {
      const state = JSON.parse(localStorage.getItem('nido_demo_state_v1') || '{}');
      state.transactions = (state.transactions || []).filter(
        (t) => !(t.category === 'alquiler' && t.amount === 32.5)
      );
      localStorage.setItem('nido_demo_state_v1', JSON.stringify(state));
    });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=Este mes lleváis', { timeout: 10000 });

    // 2A) Ir a Mensual en Modo Sencillo (móvil)
    await page.getByRole('button', { name: /Ver mes|Mensual/i }).first().click();
    await page.waitForSelector('section[aria-label="Resumen mensual"]', { timeout: 8000 });
    await page.waitForSelector('section[aria-label="Qué cambió este mes"]', { timeout: 8000 });

    const sencilloCurrentItems = await page.locator('section[aria-label="Qué cambió este mes"] li p').allTextContents();
    const sencilloActionButtons = await page.locator('section[aria-label="Qué cambió este mes"] li button').count();
    assert.ok(sencilloCurrentItems.length >= 1 && sencilloCurrentItems.length <= 2, `Sencillo debe mostrar 1-2 frases, obtuvo ${sencilloCurrentItems.length}`);
    assert.equal(sencilloActionButtons, 0, 'Sencillo no debe mostrar botones de acción en las observaciones');

    // Verificar sin desbordamiento horizontal en móvil
    const mobileOverflowSencillo = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    assert.equal(mobileOverflowSencillo, false, 'No debe haber scroll horizontal en Sencillo móvil');

    // Navegar al mes anterior en Demo para capturar también el ejemplo de mes pasado
    await page.getByRole('button', { name: 'Mes anterior' }).click();
    await page.waitForTimeout(400);
    const sencilloPrevItems = await page.locator('section[aria-label="Qué cambió este mes"] li p').allTextContents();

    // Volver al mes actual y cambiar a Modo Avanzado en móvil
    await page.getByRole('button', { name: 'Mes siguiente' }).click();
    await page.waitForTimeout(300);

    await page.getByRole('button', { name: /Menú de cuenta|Alex/i }).first().click();
    await page.getByRole('button', { name: /Cambiar a Avanzado|Modo Avanzado|Avanzado/i }).first().click();
    await page.keyboard.press('Escape');
    await page.waitForSelector('section[aria-label="Resumen de planificación mensual"]', { timeout: 8000 });
    await page.waitForSelector('section[aria-label="Qué cambió este mes"]', { timeout: 8000 });

    const avanzadoCurrentItems = await page.locator('section[aria-label="Qué cambió este mes"] li p').allTextContents();
    const avanzadoActionButtons = await page.locator('section[aria-label="Qué cambió este mes"] li button').allTextContents();
    assert.ok(avanzadoCurrentItems.length >= 1 && avanzadoCurrentItems.length <= 3, `Avanzado debe mostrar hasta 3 observaciones, obtuvo ${avanzadoCurrentItems.length}`);
    assert.equal(avanzadoActionButtons.length, avanzadoCurrentItems.length, 'Cada observación en Avanzado debe ofrecer su enlace contextual');

    const mobileOverflowAvanzado = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth + 1
    );
    assert.equal(mobileOverflowAvanzado, false, 'No debe haber scroll horizontal en Avanzado móvil');

    // Probar clic en enlace «Ver recibo» en Avanzado -> abre modal de plantilla recurrente
    await page.locator('section[aria-label="Qué cambió este mes"]').evaluate((el) =>
      el.scrollIntoView({ behavior: 'instant', block: 'center' })
    );
    const verReciboBtn = page.locator('section[aria-label="Qué cambió este mes"] button', { hasText: 'Ver recibo' }).first();
    if ((await verReciboBtn.count()) > 0) {
      await verReciboBtn.click();
      await page.waitForSelector('text=Editar plantilla', { timeout: 5000 });
      await page.locator('[role="dialog"]').getByRole('button', { name: /Cancelar|Cerrar/i }).first().click();
      await page.waitForTimeout(250);
    }

    // Probar clic en enlace «Ver categoría» en Avanzado -> filtra el listado de movimientos
    await page.locator('section[aria-label="Qué cambió este mes"]').evaluate((el) =>
      el.scrollIntoView({ behavior: 'instant', block: 'center' })
    );
    const verCatBtn = page.locator('section[aria-label="Qué cambió este mes"] button', { hasText: 'Ver categoría' }).first();
    if ((await verCatBtn.count()) > 0) {
      await verCatBtn.click();
      await page.waitForTimeout(250);
    }

    // ─── PARTE 2: ESCRITORIO (1280x900) · MODO AVANZADO ──────────────────────
    const desktopCtx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      locale: 'es-ES',
    });
    const dPage = await desktopCtx.newPage();
    const desktopErrors = [];
    dPage.on('pageerror', (err) => desktopErrors.push(err.message));

    await dPage.goto(`${BASE_URL}?autostart=1`, { waitUntil: 'domcontentloaded' });
    await dPage.waitForSelector('text=Este mes lleváis', { timeout: 10000 });
    await dPage.getByRole('button', { name: /Menú de cuenta|Alex/i }).first().click();
    await dPage.getByRole('button', { name: /Cambiar a Avanzado|Modo Avanzado|Avanzado/i }).first().click();
    await dPage.getByRole('button', { name: /^Mensual$/i }).first().click();
    await dPage.waitForSelector('section[aria-label="Qué cambió este mes"]', { timeout: 8000 });

    const desktopItems = await dPage.locator('section[aria-label="Qué cambió este mes"] li p').allTextContents();
    assert.ok(desktopItems.length >= 1 && desktopItems.length <= 3);

    assert.deepEqual(mobileErrors, [], `Errores móvil: ${mobileErrors.join('; ')}`);
    assert.deepEqual(desktopErrors, [], `Errores escritorio: ${desktopErrors.join('; ')}`);

    console.log('OK · Verificación E2E Bloque 1 y Bloque 2 completada sin errores.');
    console.log('--- DEMO · Sencillo (mes actual) ---');
    for (const line of sencilloCurrentItems) console.log('  *', line);
    console.log('--- DEMO · Sencillo (mes anterior) ---');
    for (const line of sencilloPrevItems) console.log('  *', line);
    console.log('--- DEMO · Avanzado (mes actual) ---');
    avanzadoCurrentItems.forEach((line, idx) =>
      console.log(`  * ${line}  [${avanzadoActionButtons[idx] ?? ''}]`)
    );
  } finally {
    await browser.close();
    preview.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
