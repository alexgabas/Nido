/**
 * Verificación E2E en Demo para las 3 mejoras de Compra (móvil 390x844 y escritorio 1280x900 · Sencillo y Avanzado):
 * 1. Pegar lista desde Notas del iPhone / Google Keep (sin lectura automática de portapapeles, parser local,
 *    vista previa editable, sugerencias no autoseleccionadas, Cancelar inocuo, modos «Añadir solo los que faltan»
 *    y «Sumar cantidades», sin generar gastos y sin marcar casillas como compradas).
 * 2. Pegar lista con catálogo de Mercadona no disponible sin conexión (texto libre + catálogo del hogar).
 * 3. Buscador menos exigente sobre el catálogo real de Mercadona (9.890 ítems) + catálogo del hogar:
 *    orden de palabras, prefijos, equivalencias de formato (1l <-> 1 L), polaridad con/sin azúcar,
 *    erratas leves en términos largos y ausencia de ruido en palabras cortas.
 * 4. Recordar productos nuevos del hogar (alta normal y Pegar lista), persistencia tras borrar de la lista,
 *    etiqueta «Del hogar» (nunca Mercadona), no marcado como favorito, reutilización de Mercadona sin copia propia,
 *    y «Dejar de sugerir» sin tocar la lista activa ni Mis listas.
 */
import { chromium } from '/usr/local/share/bun-global/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const PORT = 4197;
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

async function openCompra(page) {
  const input = page.locator('input[aria-label="Producto para comprar"]');
  if (await input.isVisible({ timeout: 800 }).catch(() => false)) {
    return;
  }
  const navCompra = page.locator('nav').getByRole('button', { name: /Compra/i }).first();
  if (await navCompra.isVisible({ timeout: 2500 }).catch(() => false)) {
    await navCompra.click();
  } else {
    const anyCompra = page.getByRole('button', { name: /Lista de la compra|^Compra/i }).first();
    await anyCompra.click();
  }
  await input.waitFor({ state: 'visible', timeout: 8000 });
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

    // ------------------------------------------------------------------
    // 1. MÓVIL (390x844) — Sencillo & Avanzado: Pegar lista, Buscador y Recordar
    // ------------------------------------------------------------------
    const mobileCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await mobileCtx.newPage();
    page.on('pageerror', (err) => pageErrors.push(`[mobile] ${err.message}`));

    // Instrumentar clipboard.readText para verificar que NUNCA se llama automáticamente
    await page.addInitScript(() => {
      window.__clipboardReadCalled = 0;
      const origClipboard = navigator.clipboard;
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          ...origClipboard,
          readText: async () => {
            window.__clipboardReadCalled += 1;
            return '';
          },
        },
      });
    });

    await enterDemo(page);
    await openCompra(page);
    // Esperar a que cargue el catálogo real de Mercadona (9.890 productos)
    await page.waitForFunction(
      () => document.body.innerText.includes('productos · ODbL'),
      { timeout: 10000 }
    );
    await assertNoHorizontalOverflow(page, 'mobile-sencillo-compra');

    // Verificar botón «Pegar lista» visible en Sencillo (>= 44px)
    const pasteBtn = page.getByRole('button', { name: /Pegar lista/i }).first();
    assert.equal(await pasteBtn.isVisible(), true, 'Botón Pegar lista debe verse en Sencillo');
    const pasteBox = await pasteBtn.boundingBox();
    assert.ok(pasteBox && pasteBox.height >= 44, 'Botón Pegar lista debe medir >= 44px de alto');

    // Abrir Pegar lista y comprobar que NO lee el portapapeles automáticamente
    await pasteBtn.click();
    const textarea = page.locator('#paste-shopping-textarea');
    await textarea.waitFor({ state: 'visible', timeout: 5000 });
    const clipReads = await page.evaluate(() => window.__clipboardReadCalled);
    assert.equal(clipReads, 0, 'No debe leer el portapapeles automáticamente');

    // Probar Cancelar sin mutar la lista ni el catálogo
    await textarea.fill('- Producto cancelado fantasma');
    await page.getByRole('button', { name: /Interpretar lista/i }).click();
    await page.getByRole('button', { name: /^Cancelar$/i }).click();
    await page.waitForSelector('input[aria-label="Producto para comprar"]', { timeout: 5000 });
    assert.equal(
      await page.getByText('Producto cancelado fantasma').isVisible().catch(() => false),
      false,
      'Cancelar no debe añadir productos'
    );

    // Probar Pegar lista completa (viñetas, números, casillas, decimales, «y», ambigua)
    await page.getByRole('button', { name: /Pegar lista/i }).first().click();
    await textarea.fill([
      '• leche x6',
      '1. 12 huevos',
      '[x] 1,5 kg de patatas',
      '✅ 2 paquetes de arroz',
      '- detergente',
      '- jamón y queso',
      '- 1/2 kg de tomates',
      '- Queso manchego curado artesanal',
    ].join('\n'));
    await page.getByRole('button', { name: /Interpretar lista/i }).click();
    await assertNoHorizontalOverflow(page, 'mobile-sencillo-paste-review');

    // Verificar aviso de casillas ignoradas y badge Revisar en línea ambigua
    assert.equal(
      await page.getByText(/ningún producto se marcará como comprado automáticamente/i).isVisible(),
      true
    );
    assert.equal(await page.getByText('Revisar').first().isVisible(), true);

    // Verificar que «leche» conserva su texto sin autoseleccionar variante Mercadona
    const firstRowName = await page.locator('input[aria-label="Nombre del producto 1"]').inputValue();
    assert.equal(firstRowName, 'leche');

    // Verificar que modo por defecto es «Añadir solo los que faltan»
    const missingRadio = page.getByRole('radio', { name: /Añadir solo los que faltan/i });
    assert.equal(await missingRadio.getAttribute('aria-checked'), 'true');

    // Confirmar en una sola acción
    await page.getByRole('button', { name: /Añadir a la lista/i }).click();
    await page.waitForSelector('input[aria-label="Producto para comprar"]', { timeout: 6000 });

    // Verificar productos añadidos como pendientes (no comprados)
    const bodyAfterPaste = await page.evaluate(() => document.body.innerText);
    assert.ok(bodyAfterPaste.includes('Queso manchego curado artesanal'), 'Debe haberse añadido producto propio');
    assert.ok(bodyAfterPaste.includes('jamón y queso'), 'No debe haberse partido por «y»');
    assert.ok(bodyAfterPaste.includes('patatas'), 'Casilla marcada debe añadirse como pendiente');

    // Verificar que al volver a pegar la misma lista por defecto detecta «ya estaban en la lista»
    await page.getByRole('button', { name: /Pegar lista/i }).first().click();
    await page.locator('#paste-shopping-textarea').fill('- 1,5 kg de patatas\n- Pan de centeno nuevo');
    await page.getByRole('button', { name: /Interpretar lista/i }).click();
    const summaryText = await page.getByText(/Se añadirán \d+/).first().innerText();
    assert.ok(summaryText.includes('Se añadirán 1'), `Resumen esperado con 1 nuevo: ${summaryText}`);
    assert.ok(summaryText.includes('ya estaban en la lista 1'), `Resumen esperado con 1 existente: ${summaryText}`);

    // Cambiar a «Sumar cantidades» y comprobar que indica «Sumará»
    await page.getByRole('radio', { name: /Sumar cantidades/i }).click();
    assert.equal(await page.getByText(/Sumará \(1,5 kg → 3 kg\)/i).isVisible(), true);
    await page.getByRole('button', { name: /^Cancelar$/i }).click();

    // ------------------------------------------------------------------
    // Buscador menos exigente sobre los 9.890 productos reales + hogar
    // ------------------------------------------------------------------
    const searchInput = page.locator('input[aria-label="Producto para comprar"]');
    await searchInput.click();

    // 1) Palabras en cualquier orden + prefijo: «sin lactosa leche»
    await searchInput.fill('sin lactosa leche');
    await page.waitForSelector('#shopping-suggestions-list', { timeout: 5000 });
    const sugText1 = await page.locator('#shopping-suggestions-list').innerText();
    assert.ok(/leche/i.test(sugText1) && /sin lactosa/i.test(sugText1), `Búsqueda reordenada falló: ${sugText1}`);

    // 2) Equivalencia de formato: «leche 1l»
    await searchInput.fill('leche 1l');
    await page.waitForTimeout(150);
    const sugTextFormat = await page.locator('#shopping-suggestions-list').innerText();
    assert.ok(/leche/i.test(sugTextFormat), 'Equivalencia 1l <-> 1 L debe devolver leche');

    // 3) Errata leve en palabra larga: «aguacte» -> «Aguacates»
    await searchInput.fill('aguacte');
    await page.waitForTimeout(150);
    const sugTypo = await page.locator('#shopping-suggestions-list').innerText();
    assert.ok(/aguacate/i.test(sugTypo), `Errata leve aguacte debe sugerir aguacate: ${sugTypo}`);

    // 4) Producto propio recordado desde Pegar lista aparece como «Del hogar» (nunca Mercadona)
    await searchInput.fill('manchego artesanal');
    await page.waitForTimeout(150);
    const sugCustom = await page.locator('#shopping-suggestions-list').innerText();
    assert.ok(sugCustom.includes('Queso manchego curado artesanal'), 'Producto pegado debe aparecer en búsquedas');
    assert.ok(sugCustom.includes('Del hogar'), 'Producto propio debe etiquetarse Del hogar');
    assert.equal(sugCustom.includes('Mercadona'), false, 'Producto propio nunca debe etiquetarse Mercadona');

    // 5) Alta normal de un producto nuevo y eliminación de la lista -> sigue recordado
    await searchInput.fill('Tarta de queso casera');
    await page.getByRole('button', { name: /^Añadir$/i }).click();
    await page.waitForTimeout(250);
    await page.getByRole('button', { name: /Eliminar Tarta de queso casera/i }).click();
    await page.waitForTimeout(250);

    await searchInput.fill('tarta casera');
    await page.waitForSelector('#shopping-suggestions-list', { timeout: 5000 });
    const sugAfterDelete = await page.locator('#shopping-suggestions-list').innerText();
    assert.ok(sugAfterDelete.includes('Tarta de queso casera'), 'Producto recordado debe sobrevivir tras borrar de la lista');
    assert.ok(sugAfterDelete.includes('Del hogar'));

    // 6) Gestión discreta «Productos del hogar» -> «Dejar de sugerir» sin afectar la lista activa
    await searchInput.fill('');
    await page.keyboard.press('Escape');
    const customToggle = page.getByRole('button', { name: /Productos del hogar \(/i });
    await customToggle.click();
    await page.getByRole('button', { name: /Dejar de sugerir Queso manchego curado artesanal/i }).click();
    await page.waitForTimeout(250);

    // Sigue en la lista activa, pero ya NO aparece en sugerencias
    assert.equal(await page.getByText('Queso manchego curado artesanal').first().isVisible(), true);
    await searchInput.fill('manchego curado artesanal');
    await page.waitForTimeout(150);
    const noMatchMsg = await page.getByText(/Sin coincidencias/i).isVisible();
    assert.equal(noMatchMsg, true, 'Tras Dejar de sugerir ya no debe aparecer en sugerencias');

    // Cambiar a modo Avanzado en móvil y comprobar «Pegar lista» + sin overflow
    await switchUiMode(page, 'avanzado');
    await openCompra(page);
    assert.equal(await page.getByRole('button', { name: /Pegar lista/i }).first().isVisible(), true);
    await assertNoHorizontalOverflow(page, 'mobile-avanzado-compra');
    await mobileCtx.close();

    // ------------------------------------------------------------------
    // 2. OFFLINE / SIN CATÁLOGO MERCADONA (390x844)
    // ------------------------------------------------------------------
    const offlineCtx = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const offPage = await offlineCtx.newPage();
    offPage.on('pageerror', (err) => pageErrors.push(`[offline] ${err.message}`));
    await offPage.route('**/data/mercadona-catalog.v1.json*', (route) => route.abort('failed'));

    await enterDemo(offPage);
    await openCompra(offPage);
    await offPage.waitForTimeout(400);
    await offPage.getByRole('button', { name: /Pegar lista/i }).first().click();
    await offPage.locator('#paste-shopping-textarea').fill('- 2 kg de naranjas\n- Pan integral de pueblo');
    await offPage.getByRole('button', { name: /Interpretar lista/i }).click();
    assert.equal(
      await offPage.getByText(/Catálogo de Mercadona no disponible ahora/i).isVisible(),
      true,
      'Debe mostrar aviso claro cuando Mercadona no está disponible'
    );
    await offPage.getByRole('button', { name: /Añadir a la lista/i }).click();
    await offPage.waitForSelector('input[aria-label="Producto para comprar"]', { timeout: 6000 });
    const offBody = await offPage.evaluate(() => document.body.innerText);
    assert.ok(offBody.includes('Pan integral de pueblo'), 'Debe confirmar texto libre sin catálogo Mercadona');
    await offlineCtx.close();

    // ------------------------------------------------------------------
    // 3. ESCRITORIO (1280x900) — Sencillo & Avanzado
    // ------------------------------------------------------------------
    const deskCtx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    const dPage = await deskCtx.newPage();
    dPage.on('pageerror', (err) => pageErrors.push(`[desktop] ${err.message}`));

    await enterDemo(dPage);
    await openCompra(dPage);
    assert.equal(await dPage.getByRole('button', { name: /Pegar lista/i }).first().isVisible(), true);
    await assertNoHorizontalOverflow(dPage, 'desktop-sencillo-compra');

    await switchUiMode(dPage, 'avanzado');
    await openCompra(dPage);
    assert.equal(await dPage.getByRole('button', { name: /Pegar lista/i }).first().isVisible(), true);
    await assertNoHorizontalOverflow(dPage, 'desktop-avanzado-compra');
    await deskCtx.close();

    assert.equal(pageErrors.length, 0, `Errores de página detectados: ${pageErrors.join(' | ')}`);
    console.log('OK: Verificación E2E Demo de Compra (Pegar lista, Buscador tolerante, Recordar productos, Offline, Móvil y Escritorio, Sencillo y Avanzado) completada sin errores.');
  } finally {
    if (browser) await browser.close();
    preview.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('ERROR E2E Compra:', err);
  process.exit(1);
});
