/**
 * Verificación E2E en Demo para Reglas de reparto de gastos por categoría y plantilla:
 * 1) Escritorio (1280x900) + Avanzado:
 *    - Ajustes -> Ingresos y reparto -> «Reglas de reparto de gastos»
 *    - Propuesta rápida «Alquiler según salarios y resto a medias» con vista previa + confirmación explícita
 *    - Mensual -> Radar Cuenta común muestra desglose por partida con reglas aplicadas y suma reconciliada
 *    - Plantillas periódicas (incluso Cuenta común) permiten elegir «Según la categoría / A medias / Según salarios»
 *    - Añadir gasto actualiza la regla aplicada al cambiar categoría (Supermercado 50/50 vs Alquiler Según salarios)
 *    - Ahorros -> «Cuánto pone cada uno» muestra gastos con reglas/desglose y ahorro separado según ingresos
 * 2) Móvil (390x844) + Sencillo:
 *    - Mensual -> botón desplegable «Ver detalle por partida» en Cuenta común
 *    - Ahorros -> dos cifras separadas + desplegable «Ver detalle por partida»
 *    - Cero errores de página (pageerror).
 */
import { chromium } from '/usr/local/share/bun-global/node_modules/playwright/index.mjs';
import { spawn } from 'node:child_process';

const PORT = 4187;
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
    // ─── PARTE 1: ESCRITORIO (1280x900) + AVANZADO ──────────────────────────
    const desktopCtx = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      locale: 'es-ES',
    });
    const page = await desktopCtx.newPage();
    const desktopErrors = [];
    page.on('pageerror', (err) => desktopErrors.push(err.message));

    await page.goto(`${BASE_URL}?autostart=1`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('text=Este mes lleváis', { timeout: 10000 });

    // Cambiar a Modo Avanzado desde el menú de avatar o botón de modo
    await page.getByRole('button', { name: /Menú de cuenta|Alex|Ajustes/i }).first().click();
    const switchAdv = page.getByRole('button', { name: /Cambiar a Avanzado|Modo Avanzado|Avanzado/i }).first();
    if (await switchAdv.isVisible().catch(() => false)) {
      await switchAdv.click();
    }

    // Ir a Ajustes
    const ajustesBtn = page.getByRole('button', { name: /Ajustes/i }).first();
    if (!(await ajustesBtn.isVisible().catch(() => false))) {
      await page.getByRole('button', { name: /Menú de cuenta|Alex/i }).first().click();
    }
    await page.getByRole('button', { name: /Ajustes/i }).first().click();

    const rulesSection = page.locator('[data-testid="expense-split-rules-section"]');
    await rulesSection.waitFor({ state: 'visible', timeout: 8000 });

    // Abrir vista previa de la configuración rápida (sin mutar aún)
    await page.locator('[data-testid="open-rent-preset-preview"]').click();
    const previewBox = page.locator('[data-testid="rent-preset-preview"]');
    await previewBox.waitFor({ state: 'visible', timeout: 5000 });
    const previewText = await previewBox.innerText();
    if (!/A medias \(50\/50\)/i.test(previewText) || !/Alquiler/i.test(previewText)) {
      throw new Error(`Vista previa incompleta: ${previewText}`);
    }

    // Confirmar explícitamente y guardar
    await page.locator('[data-testid="confirm-rent-preset"]').click();
    await rulesSection.getByText('Reglas activas').waitFor({ state: 'visible', timeout: 5000 });

    // Ir a Mensual (Avanzado)
    await page.getByRole('button', { name: /^Mensual$/i }).first().click();
    const radarBox = page.locator('[data-testid="advanced-radar-contribution-box"]');
    await radarBox.waitFor({ state: 'visible', timeout: 8000 });
    const breakdownList = radarBox.locator('[data-testid="common-account-breakdown-list"]');
    await breakdownList.waitFor({ state: 'visible', timeout: 5000 });
    const breakdownText = await breakdownList.innerText();
    if (!/Suma reconciliada/i.test(breakdownText)) {
      throw new Error(`Falta suma reconciliada en desglose de Mensual: ${breakdownText}`);
    }

    // Editar primera plantilla periódica (Cuenta común) y verificar selector de regla
    const firstEditTemplateBtn = page.locator('#plantillas-section button[aria-label^="Editar plantilla"]').first();
    await firstEditTemplateBtn.waitFor({ state: 'visible', timeout: 6000 });
    await firstEditTemplateBtn.click();
    const recRuleSelect = page.locator('[data-testid="rec-split-rule-select"]');
    await recRuleSelect.waitFor({ state: 'visible', timeout: 5000 });
    await recRuleSelect.selectOption('income');
    await page.locator('[role="dialog"]').getByRole('button', { name: /^Guardar$/i }).click();
    await recRuleSelect.waitFor({ state: 'hidden', timeout: 5000 });

    // Abrir «Añadir gasto» en Avanzado y comprobar cambio de regla al elegir Alquiler vs Supermercado
    await page.getByRole('button', { name: /Añadir gasto/i }).first().click();
    const dialog = page.locator('[role="dialog"]');
    await dialog.waitFor({ state: 'visible', timeout: 5000 });
    const alquilerBtn = dialog.getByRole('button', { name: /^Alquiler$/i }).first();
    if (!(await alquilerBtn.isVisible().catch(() => false))) {
      const moreCatsBtn = dialog.getByRole('button', { name: /Más categorías/i }).first();
      if (await moreCatsBtn.isVisible().catch(() => false)) {
        await moreCatsBtn.click();
      }
    }
    await alquilerBtn.click();
    const modalTextAlq = await dialog.innerText();
    if (!/Según salarios/i.test(modalTextAlq)) {
      throw new Error(`Al elegir Alquiler en Añadir gasto debía aplicarse Según salarios: ${modalTextAlq}`);
    }
    await dialog.getByRole('button', { name: /^Supermercado$/i }).first().click();
    const modalTextSup = await dialog.innerText();
    if (!/A medias \(50\/50\)/i.test(modalTextSup)) {
      throw new Error(`Al elegir Supermercado en Añadir gasto debía aplicarse A medias (50/50): ${modalTextSup}`);
    }
    await dialog.getByRole('button', { name: /Cerrar/i }).first().click();

    // Ir a Ahorros (Avanzado) y comprobar separación gastos vs ahorro + desglose
    await page.getByRole('button', { name: /^Ahorros$/i }).first().click();
    const contribCard = page.locator('[data-testid="monthly-contributions-card"]');
    await contribCard.waitFor({ state: 'visible', timeout: 8000 });
    await contribCard.locator('[data-testid="common-account-breakdown-list"]').waitFor({ state: 'visible', timeout: 5000 });
    const savingsText = await contribCard.locator('[data-testid="contribution-savings-block"]').innerText();
    if (!/Aportación prevista para ahorro/i.test(savingsText)) {
      throw new Error(`Falta bloque de ahorro separado: ${savingsText}`);
    }

    if (desktopErrors.length > 0) {
      throw new Error(`Errores en escritorio Avanzado: ${desktopErrors.join('; ')}`);
    }
    await desktopCtx.close();

    // ─── PARTE 2: MÓVIL (390x844) + MODO SENCILLO ───────────────────────────
    const mobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      locale: 'es-ES',
    });
    const mPage = await mobileCtx.newPage();
    const mobileErrors = [];
    mPage.on('pageerror', (err) => mobileErrors.push(err.message));

    await mPage.goto(`${BASE_URL}?autostart=1`, { waitUntil: 'domcontentloaded' });
    await mPage.waitForSelector('text=Este mes lleváis', { timeout: 10000 });

    // Cambiar momentáneamente a Avanzado para configurar Ajustes -> Reglas de reparto y volver a Sencillo
    await mPage.getByRole('button', { name: /Menú de /i }).first().click();
    await mPage.getByRole('button', { name: 'Avanzado', exact: true }).click();
    await mPage.getByRole('button', { name: /Ajustes del hogar/i }).click();
    await mPage.locator('[data-testid="open-rent-preset-preview"]').click();
    await mPage.locator('[data-testid="confirm-rent-preset"]').click();
    await mPage.locator('[data-testid="expense-split-rules-section"]').getByText('Reglas activas').waitFor({ state: 'visible', timeout: 5000 });

    // Volver a Modo Sencillo
    await mPage.getByRole('button', { name: /Menú de /i }).first().click();
    await mPage.getByRole('button', { name: 'Sencillo', exact: true }).click();
    await mPage.keyboard.press('Escape');

    // Ir a Inicio -> Mensual en Sencillo y desplegar «Ver detalle por partida»
    await mPage.locator('nav').getByRole('button', { name: /Inicio/i }).first().click();
    await mPage.getByRole('button', { name: /Mensual/i }).first().click();
    const simpleToggle = mPage.locator('[data-testid="simple-radar-toggle-breakdown"]');
    await simpleToggle.waitFor({ state: 'visible', timeout: 8000 });
    await simpleToggle.click();
    await mPage.locator('[data-testid="common-account-breakdown-list"]').first().waitFor({ state: 'visible', timeout: 5000 });

    // Ir a Ahorros en Sencillo y desplegar «Ver detalle por partida»
    await mPage.locator('nav').getByRole('button', { name: /Ahorros/i }).first().click();
    const contribToggle = mPage.locator('[data-testid="contributions-toggle-expense-breakdown"]');
    await contribToggle.waitFor({ state: 'visible', timeout: 8000 });
    await contribToggle.click();
    await mPage.locator('[data-testid="monthly-contributions-card"] [data-testid="common-account-breakdown-list"]').waitFor({ state: 'visible', timeout: 5000 });

    if (mobileErrors.length > 0) {
      throw new Error(`Errores en móvil Sencillo: ${mobileErrors.join('; ')}`);
    }
    await mobileCtx.close();

    console.log('EXPENSE_SPLIT_RULES_E2E_PASS');
  } finally {
    await browser.close();
    preview.kill('SIGTERM');
  }
}

run().catch((err) => {
  console.error('EXPENSE_SPLIT_RULES_E2E_FAIL:', err);
  process.exit(1);
});
