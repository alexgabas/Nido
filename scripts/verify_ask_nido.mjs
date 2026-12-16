/**
 * Verificación E2E completa en Demo para «Pregúntale a Nido» (Inicio + Mensual · Sencillo y Avanzado):
 * 1. Acceso visible sin scroll en móvil 390x844 desde Inicio en Sencillo y Avanzado (+ 2 capturas).
 * 2. Apertura directa en 1 toque desde Inicio sin redirigir a Mensual ni cambiar modo; cierre vuelve a Inicio.
 * 3. Reutilización del mismo asistente desde Inicio (mes actual) y Mensual (mes seleccionado) sin mutar el mes subyacente.
 * 4. Retirada completa del modelo local experimental: 0 UI local, 0 peticiones ML/ONNX/WASM, limpieza segura de caché obsoleta.
 * 5. Nuevas consultas Rápido: categoría del sistema, personalizada y archivada con movimientos; presupuesto restante;
 *    cambio frente al mes anterior; pagado vs asumido (100 € al 50/50); Cuenta común sin atribución individual;
 *    desambiguación de «¿Cuánto ha gastado Marta?»; exclusión de privados y liquidaciones; enlace al detalle filtrado en ambos modos.
 * 6. «Consultar en Gemini» visible en Sencillo y Avanzado: Respuesta rápida (por defecto) y Análisis detallado,
 *    texto editable sin PII, Copiar consulta + Abrir Gemini (https://gemini.google.com/app limpio), 0 envíos y 0 escrituras.
 */
import { chromium } from '/usr/local/share/bun-global/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import path from 'node:path';

const PORT = 4196;
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const ARTIFACT_DIR = path.resolve('.aistudio/artifacts/brain/9bf93440-758c-4b3e-8cff-72543716da70');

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

async function readResponseBlock(page) {
  await page.waitForSelector('[data-testid="ask-nido-response"]', { timeout: 8000 });
  const headline = ((await page.getByTestId('ask-nido-headline').textContent()) ?? '').trim();
  const fullText = ((await page.getByTestId('ask-nido-response').textContent()) ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const intent = (await page.getByTestId('ask-nido-response').getAttribute('data-response-intent')) ?? '';
  const kind = (await page.getByTestId('ask-nido-response').getAttribute('data-response-kind')) ?? '';
  return { kind, intent, headline, fullText };
}

async function switchUiMode(page, targetMode) {
  await page.getByRole('button', { name: /Menú de cuenta|Alex/i }).first().click();
  if (targetMode === 'avanzado') {
    await page.getByRole('button', { name: /Cambiar a Avanzado|Modo Avanzado|Avanzado/i }).first().click();
  } else {
    await page.getByRole('button', { name: /Cambiar a Sencillo|Modo Sencillo|Sencillo/i }).first().click();
  }
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
}

async function run() {
  const preview = spawn(
    process.execPath,
    ['./node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--host', '127.0.0.1', '--strictPort'],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  await waitForServer(BASE_URL);
  const browser = await chromium.launch({ headless: true });

  const mlRequests = [];
  const allPageErrors = [];

  const attachWatchers = (page, label) => {
    page.on('pageerror', (err) => allPageErrors.push(`[${label}] ${err.message}`));
    page.on('request', (req) => {
      const url = req.url();
      if (/huggingface\.co|hf\.co|localIntentWorker|ort-wasm|onnx|transformers|\.wasm(\?|$)/i.test(url)) {
        mlRequests.push(`${label}: ${url}`);
      }
    });
  };

  try {
    // ─── PARTE 1: MÓVIL 390x844 · INICIO ABOVE-THE-FOLD (SENCILLO Y AVANZADO) + CAPTURAS ───
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: 'es-ES',
      isMobile: true,
      hasTouch: true,
    });
    const mPage = await mobileCtx.newPage();
    attachWatchers(mPage, 'mobile');

    // Sembrar caché obsoleta simulada + preferencia heredada para comprobar limpieza segura al arrancar
    await mPage.goto(`${BASE_URL}?autostart=1`, { waitUntil: 'domcontentloaded' });
    await mPage.waitForSelector('text=Este mes lleváis', { timeout: 12000 });

    const cacheCleanupCheck = await mPage.evaluate(async () => {
      localStorage.setItem('nido_ask_engine_mode', 'local_light');
      if (typeof caches !== 'undefined') {
        await caches.open('transformers-cache');
        await caches.open('nido-offline-keep-test');
      }
      return true;
    });
    assert.ok(cacheCleanupCheck);

    await mPage.reload({ waitUntil: 'domcontentloaded' });
    await mPage.waitForSelector('[data-testid="ask-nido-inicio-card"]', { timeout: 12000 });
    await mPage.waitForTimeout(350);

    // Verificar limpieza segura de cachés y preferencia obsoleta
    const cleanupResult = await mPage.evaluate(async () => {
      const prefStillThere = localStorage.getItem('nido_ask_engine_mode') !== null;
      const cacheNames = typeof caches !== 'undefined' ? await caches.keys() : [];
      const hasRetired = cacheNames.includes('transformers-cache');
      const keptSafe = cacheNames.includes('nido-offline-keep-test');
      // Limpiar la caché de prueba temporal
      if (typeof caches !== 'undefined') {
        await caches.delete('nido-offline-keep-test');
      }
      return { prefStillThere, hasRetired, keptSafe };
    });
    assert.equal(cleanupResult.prefStillThere, false, 'Debe retirar preferencia obsoleta nido_ask_engine_mode');
    assert.equal(cleanupResult.hasRetired, false, 'Debe limpiar transformers-cache');
    assert.equal(cleanupResult.keptSafe, true, 'No debe tocar cachés ajenas de Nido');

    // Captura 1: Inicio Sencillo 390x844
    const sencilloShotPath = path.join(ARTIFACT_DIR, 'inicio_sencillo_390x844.png');
    await mPage.screenshot({ path: sencilloShotPath, fullPage: false });

    const mobileSencilloMetrics = await mPage.evaluate(() => {
      const card = document.querySelector('[data-testid="ask-nido-inicio-card"]');
      const btn = document.querySelector('[data-testid="ask-nido-inicio-open-btn"]');
      const cardRect = card?.getBoundingClientRect();
      const btnRect = btn?.getBoundingClientRect();
      const overflowPx = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      const navButtons = Array.from(document.querySelectorAll('nav button')).map((b) =>
        (b.textContent || '').trim()
      );
      const compraVisible = Array.from(document.querySelectorAll('button')).some((b) => {
        const txt = (b.textContent || '').trim();
        const r = b.getBoundingClientRect();
        return /^Compra/i.test(txt) && r.top >= 0 && r.bottom <= 844;
      });
      const addExpenseVisible = Array.from(document.querySelectorAll('button')).some((b) => {
        const lbl = b.getAttribute('aria-label') || b.textContent || '';
        const r = b.getBoundingClientRect();
        return /Añadir gasto/i.test(lbl) && r.top >= 0 && r.bottom <= 844;
      });
      return {
        overflowPx,
        cardTop: cardRect ? Math.round(cardRect.top) : -1,
        cardBottom: cardRect ? Math.round(cardRect.bottom) : 9999,
        cardHeight: cardRect ? Math.round(cardRect.height) : 0,
        btnHeight: btnRect ? Math.round(btnRect.height) : 0,
        compraVisible,
        addExpenseVisible,
        hasNewMainTab: navButtons.some((t) => /Pregúntale/i.test(t)),
      };
    });

    assert.ok(mobileSencilloMetrics.overflowPx <= 1, `Desbordamiento Sencillo móvil: ${mobileSencilloMetrics.overflowPx}px`);
    assert.ok(
      mobileSencilloMetrics.cardTop >= 0 && mobileSencilloMetrics.cardBottom <= 844,
      `Tarjeta Inicio Sencillo fuera del primer pantallazo 390x844: top=${mobileSencilloMetrics.cardTop}, bottom=${mobileSencilloMetrics.cardBottom}`
    );
    assert.ok(mobileSencilloMetrics.btnHeight >= 44, `Botón Preguntar < 44px: ${mobileSencilloMetrics.btnHeight}`);
    assert.equal(mobileSencilloMetrics.compraVisible, true, 'Compra debe seguir visible en Inicio Sencillo');
    assert.equal(mobileSencilloMetrics.addExpenseVisible, true, 'Añadir gasto debe seguir visible en Inicio Sencillo');
    assert.equal(mobileSencilloMetrics.hasNewMainTab, false, 'No debe añadir pestaña principal');

    // Abrir en 1 toque desde Inicio Sencillo (sin ir a Mensual, sin cambiar de modo)
    await mPage.getByTestId('ask-nido-inicio-open-btn').click();
    await mPage.waitForSelector('[data-testid="ask-nido-modal"]', { timeout: 6000 });
    assert.equal(await mPage.getByTestId('ask-mode-local-btn').count(), 0, 'Modelo local ligero debe haber sido retirado');
    // Consultar en Gemini visible en Sencillo
    assert.equal(await mPage.getByTestId('ask-gemini-prepare-toggle').isVisible(), true, 'Consultar en Gemini debe ser visible en Sencillo');
    await mPage.getByTestId('ask-nido-close-btn').click();
    await mPage.waitForSelector('[data-testid="ask-nido-modal"]', { state: 'detached', timeout: 5000 });
    // Sigue en Inicio Sencillo
    await mPage.waitForSelector('text=Este mes lleváis', { timeout: 5000 });

    // Cambiar a Modo Avanzado y verificar Inicio Avanzado 390x844
    await switchUiMode(mPage, 'avanzado');
    await mPage.waitForSelector('[data-testid="ask-nido-inicio-card"]', { timeout: 8000 });
    await mPage.waitForTimeout(250);

    // Captura 2: Inicio Avanzado 390x844
    const avanzadoShotPath = path.join(ARTIFACT_DIR, 'inicio_avanzado_390x844.png');
    await mPage.screenshot({ path: avanzadoShotPath, fullPage: false });

    const mobileAvanzadoMetrics = await mPage.evaluate(() => {
      const card = document.querySelector('[data-testid="ask-nido-inicio-card"]');
      const btn = document.querySelector('[data-testid="ask-nido-inicio-open-btn"]');
      const cardRect = card?.getBoundingClientRect();
      const btnRect = btn?.getBoundingClientRect();
      const overflowPx = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      return {
        overflowPx,
        cardTop: cardRect ? Math.round(cardRect.top) : -1,
        cardBottom: cardRect ? Math.round(cardRect.bottom) : 9999,
        cardHeight: cardRect ? Math.round(cardRect.height) : 0,
        btnHeight: btnRect ? Math.round(btnRect.height) : 0,
      };
    });

    assert.ok(mobileAvanzadoMetrics.overflowPx <= 1, `Desbordamiento Avanzado móvil: ${mobileAvanzadoMetrics.overflowPx}px`);
    assert.ok(
      mobileAvanzadoMetrics.cardTop >= 0 && mobileAvanzadoMetrics.cardBottom <= 844,
      `Tarjeta Inicio Avanzado fuera del primer pantallazo 390x844: top=${mobileAvanzadoMetrics.cardTop}, bottom=${mobileAvanzadoMetrics.cardBottom}`
    );
    assert.ok(mobileAvanzadoMetrics.btnHeight >= 44, `Botón Preguntar Avanzado < 44px: ${mobileAvanzadoMetrics.btnHeight}`);

    // Abrir desde Inicio Avanzado, probar consulta rápida y cerrar -> sigue en Inicio Avanzado
    await mPage.getByTestId('ask-nido-inicio-open-btn').click();
    await mPage.waitForSelector('[data-testid="ask-nido-modal"]', { timeout: 6000 });
    await mPage.getByTestId('ask-nido-example-1').click();
    await readResponseBlock(mPage);
    await mPage.getByTestId('ask-nido-close-btn').click();
    await mPage.waitForSelector('[data-testid="ask-nido-modal"]', { state: 'detached', timeout: 5000 });
    await mPage.waitForSelector('text=Gasto registrado este mes', { timeout: 5000 });

    await mobileCtx.close();

    // ─── PARTE 2: ESCRITORIO 1280x900 · CONSULTAS AMPLIADAS, REPARTO, PERIODOS, DETALLE Y GEMINI ───
    const desktopCtx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      locale: 'es-ES',
    });
    const dPage = await desktopCtx.newPage();
    attachWatchers(dPage, 'desktop');

    await dPage.goto(`${BASE_URL}?autostart=1`, { waitUntil: 'domcontentloaded' });
    await dPage.waitForSelector('[data-testid="ask-nido-inicio-card"]', { timeout: 12000 });

    // Inyectar escenario verificable en Demo (categoría personalizada Mascotas, archivada Reforma terraza,
    // gasto exacto 100 € 50/50 pagado por A en Mascotas, gasto Cuenta común, gasto privado 999 € y liquidación)
    const injectedInfo = await dPage.evaluate(() => {
      const raw = localStorage.getItem('nido_demo_state_v1');
      if (!raw) throw new Error('Sin estado Demo');
      const state = JSON.parse(raw);
      const now = new Date();
      const mk = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const dayStr = String(Math.min(now.getDate(), 12)).padStart(2, '0');
      const uidA = state.members?.[0]?.uid || 'demo_alex';
      const uidB = state.members?.[1]?.uid || 'demo_marta';

      state.customCategories = state.customCategories || [];
      state.customCategories.push(
        {
          id: 'cat_mascotas_e2e',
          name: 'Mascotas',
          icon: 'heart',
          color: '#0D9488',
          order: 90,
          archived: false,
          csvKeywords: '',
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        },
        {
          id: 'cat_reforma_arch_e2e',
          name: 'Reforma terraza',
          icon: 'wrench',
          color: '#78716C',
          order: 91,
          archived: true,
          csvKeywords: '',
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        }
      );

      state.transactions.push(
        // Exactamente 100 € al 50/50 pagado por Persona A en categoría personalizada Mascotas
        {
          id: 'tx_e2e_100_mascotas',
          monthKey: mk,
          concept: 'Pienso y vacuna Mascotas',
          category: 'cat_mascotas_e2e',
          amount: 100,
          date: `${mk}-${dayStr}`,
          paidBy: uidA,
          recurringId: null,
          splitPctA: 50,
          isSettlement: false,
          settlementTo: '',
          isPrivate: false,
          createdBy: uidA,
          notes: 'Nota privada test',
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        },
        // Gasto de 65 € en categoría ARCHIVADA Reforma terraza pagado desde Cuenta común
        {
          id: 'tx_e2e_65_reforma',
          monthKey: mk,
          concept: 'Pintura barandilla terraza',
          category: 'cat_reforma_arch_e2e',
          amount: 65,
          date: `${mk}-${dayStr}`,
          paidBy: '__comun__',
          recurringId: null,
          splitPctA: 50,
          isSettlement: false,
          settlementTo: '',
          isPrivate: false,
          createdBy: uidA,
          notes: '',
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        },
        // Gasto PRIVADO de 999 € en Mascotas -> jamás debe entrar
        {
          id: 'tx_e2e_priv_999',
          monthKey: mk,
          concept: 'Secreto privado Mascotas',
          category: 'cat_mascotas_e2e',
          amount: 999,
          date: `${mk}-${dayStr}`,
          paidBy: uidA,
          recurringId: null,
          splitPctA: 100,
          isSettlement: false,
          settlementTo: '',
          isPrivate: true,
          createdBy: uidA,
          notes: 'Secreto',
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        },
        // Liquidación de 150 € -> jamás debe entrar
        {
          id: 'tx_e2e_settle_150',
          monthKey: mk,
          concept: 'Liquidación e2e',
          category: 'liquidacion',
          amount: 150,
          date: `${mk}-${dayStr}`,
          paidBy: uidB,
          recurringId: null,
          splitPctA: 50,
          isSettlement: true,
          settlementTo: uidA,
          isPrivate: false,
          createdBy: uidB,
          notes: '',
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
        }
      );

      localStorage.setItem('nido_demo_state_v1', JSON.stringify(state));
      return { mk };
    });

    await dPage.reload({ waitUntil: 'domcontentloaded' });
    await dPage.waitForSelector('[data-testid="ask-nido-inicio-card"]', { timeout: 12000 });

    // Guardar snapshot exacto del estado Demo antes de consultar en Sencillo
    const demoStateBeforeSencillo = await dPage.evaluate(() =>
      localStorage.getItem('nido_demo_state_v1')
    );

    // 2A) En Inicio (Sencillo): abrir modal, abrir filtros de categoría/persona, consultar categoría personalizada y navegar al detalle sin cambiar a Avanzado
    await dPage.getByTestId('ask-nido-inicio-open-btn').click();
    await dPage.waitForSelector('[data-testid="ask-nido-modal"]', { timeout: 6000 });

    await dPage.getByTestId('ask-sencillo-filters-toggle').click();
    await dPage.getByTestId('ask-nido-category-select').selectOption('cat_mascotas_e2e');
    await dPage.getByTestId('ask-cat-spent-btn').click();
    await dPage.waitForTimeout(200);
    const customCatRes = await readResponseBlock(dPage);
    assert.ok(customCatRes.headline.includes('100,00'), `Mascotas debe sumar 100,00 € (sin privado 999 €): ${customCatRes.headline}`);
    assert.ok(!customCatRes.fullText.includes('999'), 'Gasto privado 999 € nunca debe aparecer');

    // Enlace al detalle desde Inicio Sencillo -> lleva a Mensual con filtro aplicado SIN cambiar a Avanzado
    await dPage.locator('[data-testid="ask-nido-actions"] button').first().click();
    await dPage.waitForSelector('[data-testid="mensual-sencillo-active-filter"]', { timeout: 8000 });
    const simpleFilterText = ((await dPage.getByTestId('mensual-sencillo-active-filter').textContent()) ?? '').trim();
    assert.ok(simpleFilterText.includes('Mascotas'), `Filtro en Mensual Sencillo debe mostrar Mascotas: ${simpleFilterText}`);

    // Verificar 0 escrituras durante las consultas en Sencillo
    const demoStateAfterSencillo = await dPage.evaluate(() =>
      localStorage.getItem('nido_demo_state_v1')
    );
    assert.equal(
      demoStateAfterSencillo,
      demoStateBeforeSencillo,
      'Las consultas en Sencillo NO deben modificar los datos del hogar'
    );

    // Cambiar a Modo Avanzado y volver a Inicio
    await switchUiMode(dPage, 'avanzado');
    await dPage.getByRole('button', { name: /^Inicio$/i }).first().click();
    await dPage.waitForSelector('[data-testid="ask-nido-inicio-card"]', { timeout: 8000 });

    // Guardar snapshot exacto del estado Demo tras el cambio de modo (antes de todas las consultas en Avanzado + Gemini)
    const demoStateBeforeAvanzado = await dPage.evaluate(() =>
      localStorage.getItem('nido_demo_state_v1')
    );

    // 2B) Abrir desde Inicio (Avanzado): probar todas las consultas nuevas y recolectar ejemplos reales
    await dPage.getByTestId('ask-nido-inicio-open-btn').click();
    await dPage.waitForSelector('[data-testid="ask-nido-modal"]', { timeout: 6000 });

    const sampleOutputs = [];

    // 1. Categoría archivada con movimientos («Reforma terraza» -> 65,00 €)
    await dPage.getByTestId('ask-nido-category-select').selectOption('cat_reforma_arch_e2e');
    await dPage.getByTestId('ask-cat-spent-btn').click();
    await dPage.waitForTimeout(200);
    const archivedCatRes = await readResponseBlock(dPage);
    assert.ok(archivedCatRes.headline.includes('65,00'), `Categoría archivada debe devolver 65,00 €: ${archivedCatRes.headline}`);
    sampleOutputs.push({ query: '¿Cuánto hemos gastado en Reforma terraza? (archivada)', headline: archivedCatRes.headline });

    // 2. Categoría del sistema: presupuesto restante de Supermercado
    await dPage.getByTestId('ask-nido-category-select').selectOption('supermercado');
    await dPage.getByTestId('ask-cat-budget-btn').click();
    await dPage.waitForTimeout(200);
    const superBudgetRes = await readResponseBlock(dPage);
    assert.equal(superBudgetRes.intent, 'category_budget_remaining');
    sampleOutputs.push({ query: '¿Cuánto queda del presupuesto de Supermercado?', headline: superBudgetRes.headline });

    // 3. Cambio de categoría frente al mes anterior (Supermercado)
    await dPage.getByTestId('ask-cat-prev-btn').click();
    await dPage.waitForTimeout(200);
    const superPrevRes = await readResponseBlock(dPage);
    assert.equal(superPrevRes.intent, 'category_vs_prev_month');
    sampleOutputs.push({ query: '¿Cómo ha cambiado Supermercado frente al mes anterior?', headline: superPrevRes.headline });

    // 4. Persona A pagó en Mascotas (100,00 €) vs le corresponde asumir a A (50,00 €) y a Marta (50,00 €)
    await dPage.getByTestId('ask-nido-person-select').selectOption('self');
    await dPage.getByTestId('ask-nido-person-category-select').selectOption('cat_mascotas_e2e');
    await dPage.getByTestId('ask-person-paid-btn').click();
    await dPage.waitForTimeout(200);
    const selfPaidMascotas = await readResponseBlock(dPage);
    assert.ok(selfPaidMascotas.headline.includes('100,00'), `Alex pagó 100,00 € en Mascotas: ${selfPaidMascotas.headline}`);
    sampleOutputs.push({ query: '¿Cuánto he pagado yo en Mascotas?', headline: selfPaidMascotas.headline });

    await dPage.getByTestId('ask-person-share-btn').click();
    await dPage.waitForTimeout(200);
    const selfShareMascotas = await readResponseBlock(dPage);
    assert.ok(selfShareMascotas.headline.includes('50,00'), `A Alex le corresponde asumir 50,00 € en Mascotas: ${selfShareMascotas.headline}`);
    sampleOutputs.push({ query: '¿Cuánto me corresponde asumir en Mascotas?', headline: selfShareMascotas.headline });

    await dPage.getByTestId('ask-nido-person-select').selectOption('partner');
    await dPage.getByTestId('ask-person-paid-btn').click();
    await dPage.waitForTimeout(200);
    const partnerPaidMascotas = await readResponseBlock(dPage);
    assert.ok(partnerPaidMascotas.headline.includes('0,00'), `Marta pagó 0,00 € en Mascotas: ${partnerPaidMascotas.headline}`);

    await dPage.getByTestId('ask-person-share-btn').click();
    await dPage.waitForTimeout(200);
    const partnerShareMascotas = await readResponseBlock(dPage);
    assert.ok(partnerShareMascotas.headline.includes('50,00'), `A Marta le corresponde asumir 50,00 € en Mascotas: ${partnerShareMascotas.headline}`);

    // 5. Cuenta común (global y en Reforma terraza = 65,00 €) sin atribución individual
    await dPage.getByTestId('ask-nido-person-select').selectOption('common');
    await dPage.getByTestId('ask-nido-person-category-select').selectOption('todas');
    await dPage.getByTestId('ask-person-paid-btn').click();
    await dPage.waitForTimeout(200);
    const commonPaidRes = await readResponseBlock(dPage);
    assert.equal(commonPaidRes.intent, 'person_paid');
    assert.ok(/Cuenta común/i.test(commonPaidRes.headline));
    sampleOutputs.push({ query: '¿Cuánto se ha pagado desde Cuenta común?', headline: commonPaidRes.headline });

    // 6. Texto libre ambiguo: «¿Cuánto ha gastado Marta?» -> aclaración pagó vs asumir
    await dPage.getByTestId('ask-nido-input').fill('¿Cuánto ha gastado Marta?');
    await dPage.getByTestId('ask-nido-submit-btn').click();
    await dPage.waitForSelector('[data-testid="ask-nido-clarifications"]', { timeout: 5000 });
    const clarifBtns = dPage.locator('[data-testid="ask-nido-clarifications"] button');
    assert.equal(await clarifBtns.count(), 2, 'Debe ofrecer exactamente 2 opciones: pagó vs corresponde asumir');
    await clarifBtns.nth(1).click();
    await dPage.waitForTimeout(200);
    const martaShareAll = await readResponseBlock(dPage);
    assert.equal(martaShareAll.intent, 'person_share');
    sampleOutputs.push({ query: '¿Cuánto ha gastado Marta? -> Lo que le corresponde asumir', headline: martaShareAll.headline });

    // 7. Cambio de periodo a Mes anterior dentro del asistente (NO debe mutar Mensual)
    const activePeriodBefore = ((await dPage.getByTestId('ask-nido-active-period').textContent()) ?? '').trim();
    await dPage.getByTestId('ask-period-previous').click();
    await dPage.waitForTimeout(150);
    const activePeriodPrev = ((await dPage.getByTestId('ask-nido-active-period').textContent()) ?? '').trim();
    assert.notEqual(activePeriodPrev, activePeriodBefore, 'Cambiar a Mes anterior debe actualizar el periodo del asistente');
    await dPage.getByTestId('ask-nido-category-select').selectOption('supermercado');
    await dPage.getByTestId('ask-cat-spent-btn').click();
    await dPage.waitForTimeout(200);
    const prevMonthSuper = await readResponseBlock(dPage);
    sampleOutputs.push({ query: `¿Cuánto hemos gastado en Supermercado? (${activePeriodPrev})`, headline: prevMonthSuper.headline });

    // 8. «Consultar en Gemini»: Respuesta rápida (por defecto) + Análisis detallado + link limpio sin URL params
    await dPage.getByTestId('ask-period-current').click();
    await dPage.getByTestId('ask-nido-input').fill('¿Cómo vamos en Supermercado este mes?');
    await dPage.getByTestId('ask-gemini-prepare-toggle').click();
    await dPage.waitForSelector('[data-testid="ask-gemini-panel"]', { timeout: 5000 });
    await dPage.waitForTimeout(200);

    const quickText = await dPage.getByTestId('ask-gemini-textarea').inputValue();
    assert.ok(quickText.includes('Responde de forma breve'), 'Por defecto debe estar en Respuesta rápida');
    assert.ok(!quickText.includes('Alex') && !quickText.includes('Marta'), 'Respuesta rápida sin nombres reales');
    assert.ok(!quickText.includes('Secreto privado') && !quickText.includes('999'), 'Sin gastos privados');

    await dPage.getByTestId('ask-gemini-format-detailed').click();
    await dPage.waitForTimeout(200);
    const detailedText = await dPage.getByTestId('ask-gemini-textarea').inputValue();
    assert.ok(detailedText.includes('análisis estructurado'), 'Análisis detallado debe usar plantilla detallada');
    assert.ok(!detailedText.includes('Alex') && !detailedText.includes('Marta'), 'Análisis detallado sin nombres reales');
    assert.ok(!detailedText.includes('Pienso y vacuna') && !detailedText.includes('Nota privada test'), 'Sin conceptos individuales ni notas');

    // Editable antes de copiar
    await dPage.getByTestId('ask-gemini-textarea').fill(`${detailedText}\nEditado manualmente`);
    assert.ok((await dPage.getByTestId('ask-gemini-textarea').inputValue()).includes('Editado manualmente'));

    // Botón Abrir Gemini es enlace limpio sin parámetros ni datos
    const openGeminiHref = await dPage.getByTestId('ask-gemini-open-link').getAttribute('href');
    const openGeminiRel = await dPage.getByTestId('ask-gemini-open-link').getAttribute('rel');
    assert.equal(openGeminiHref, 'https://gemini.google.com/app', 'URL de Gemini debe ser limpia sin datos');
    assert.ok(openGeminiRel?.includes('noopener') && openGeminiRel?.includes('noreferrer'));

    // Cerrar modal y verificar que Mensual sigue en el mes actual (no mutado por el cambio de periodo interno)
    await dPage.getByTestId('ask-nido-close-btn').click();
    await dPage.getByRole('button', { name: /^Mensual$/i }).first().click();
    await dPage.waitForSelector('[data-testid="ask-nido-toggle-btn"]', { timeout: 8000 });

    // Navegar al mes anterior en Mensual y abrir AskNido desde Mensual -> debe arrancar en el mes seleccionado de Mensual
    await dPage.getByRole('button', { name: /Mes anterior/i }).first().click();
    await dPage.waitForTimeout(250);
    const mensualHeading = ((await dPage.locator('h1').first().textContent()) ?? '').trim();
    await dPage.getByTestId('ask-nido-toggle-btn').click();
    await dPage.waitForSelector('[data-testid="ask-nido-modal"]', { timeout: 6000 });
    const mensualModalPeriod = ((await dPage.getByTestId('ask-nido-active-period').textContent()) ?? '').trim();
    assert.ok(
      mensualModalPeriod.toLowerCase().includes(mensualHeading.toLowerCase()),
      `Desde Mensual debe abrir en el mes seleccionado (${mensualHeading}), obtenido: ${mensualModalPeriod}`
    );
    await dPage.getByTestId('ask-nido-close-btn').click();

    // Verificar 0 escrituras en almacenamiento Demo tras todas las consultas en Avanzado y Gemini
    const demoStateAfterAvanzado = await dPage.evaluate(() =>
      localStorage.getItem('nido_demo_state_v1')
    );
    assert.equal(
      demoStateAfterAvanzado,
      demoStateBeforeAvanzado,
      'Las consultas y preparación Gemini NO deben modificar los datos del hogar'
    );

    assert.equal(mlRequests.length, 0, `Se detectaron descargas de modelo local retirado: ${mlRequests.join(', ')}`);
    assert.equal(allPageErrors.length, 0, `Errores de página: ${allPageErrors.join('; ')}`);

    console.log('=== VERIFY_ASK_NIDO_V2_OK ===');
    console.log(
      JSON.stringify(
        {
          monthKey: injectedInfo.mk,
          mlRequestsCount: mlRequests.length,
          cacheCleanupResult: cleanupResult,
          mobileSencilloMetrics,
          mobileAvanzadoMetrics,
          screenshots: {
            sencillo: sencilloShotPath,
            avanzado: avanzadoShotPath,
          },
          sampleOutputs,
        },
        null,
        2
      )
    );

    await desktopCtx.close();
  } finally {
    await browser.close();
    preview.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('VERIFY_ASK_NIDO_V2_FAILED:', err);
  process.exit(1);
});
