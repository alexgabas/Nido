# Estado de desarrollo de Nido

Última actualización: 2026-12-04

## 1. Resumen ejecutivo

- **Aplicación**: **Nido** (finanzas compartidas del hogar, etapa de mudanza e histórico, presupuestos, planificación mensual, observaciones locales «Qué cambió este mes», asistente de consulta de solo lectura «Pregúntale a Nido», Cuenta común con saldo calculado y reglas de reparto por categoría/plantilla, Cuenta de ahorro compartida con reparto por prioridad sobre metas, resumen «Mis aportaciones del mes» integrado en Inicio con botón unificado «Registrar aportación» Yo/Pareja/Otros, «Comprobar saldo» de solo lectura en ambas cuentas ampliado en Avanzado con **«Revisar extracto CSV»**, confirmación explícita de cargos en recibos programados, simulador mensual en memoria «Simular un mes», cierre de mes guiado, balance anual del hogar, reparto por ingresos rápidos/detallados y lista de la compra compartida). Idioma: español de España (`es-ES`). Moneda: `EUR`.
- **Arquitectura**: SPA React + TypeScript + Vite + Tailwind + PWA offline-first (`vite-plugin-pwa`) + Firebase Auth / Firestore en plan gratuito Spark (coste cero: sin conexión bancaria, sin Cloud Functions, sin Cloud Billing ni APIs externas de IA), con paridad funcional en modo demostración local (`DemoHouseholdRepository`).
- **Proyecto y base de datos objetivo** (verificado en `firebase-applet-config.json`): `projectId = "irontrack-509315"`, `firestoreDatabaseId = "ai-studio-9bf93440-758c-4b3e-8cff-72543716da70"`.
- **Estado actual**: Implementada y verificada la iteración de **«Revisar extracto CSV» dentro de «Comprobar saldo» (Avanzado)**, estrictamente de solo lectura en el dispositivo, compatible con extractos bancarios genéricos y con el formato real de **Revolut** (`Actual` / `Depósito`, reparación de mojibake UTF-8, filas `PENDIENTE` y columna `Saldo`), preservando intacto el importador bancario actual (`BankCsvImportModal.tsx` y `src/domain/csvImport.ts`).

---

## 2. Completado en la iteración actual

### «Revisar extracto CSV» en «Comprobar saldo» — Avanzado (`csvBalanceReview.ts`, `CsvBalanceReviewModal.tsx`, `AccountBalanceCheckPanel.tsx`, `NidoContext.tsx`, `MensualView.tsx`, `AhorrosView.tsx`, `CommonAccountRadarCard.tsx`, `SavingsAccountCard.tsx`, `TransactionsTableSection.tsx`)
- **Acceso solo en Avanzado**: «Comprobar saldo» (tanto en Cuenta común como en Cuenta de ahorro) muestra el botón **«Revisar extracto CSV»** exclusivamente en modo **Avanzado** (`uiMode === 'avanzado'`), permaneciendo oculto en modo **Sencillo**.
- **Procesamiento 100 % en el dispositivo y reutilización del importador**:
  - Reutiliza `detectCsvDelimiter`, `parseCsvMatrix`, `parseBankDateToISO`, `parseBankAmount` y `guessCsvColumns` de `src/domain/csvImport.ts` sin modificar `csvImport.ts` ni `BankCsvImportModal.tsx`.
  - Añade detección opcional de columnas de extracto (`Producto`/`Subcuenta`, `State`/`Estado`, `Saldo`, `Comisión`, `Tipo`, `Signo`/`Movimiento`) y reparación automática de mojibake UTF-8 (p. ej. extractos de Revolut en español: `DescripciÃ³n` → `Descripción`, `DepÃ³sito` → `Depósito`, `El Corte InglÃ©s` → `El Corte Inglés`).
  - En extractos multi-producto como Revolut (`Actual` y `Depósito`), ofrece filtro automático de subcuenta (`Actual` para Cuenta común, `Depósito` para Cuenta de ahorro) al cambiar de cuenta.
  - Muestra una **vista previa** local de fecha, concepto, signo e importe. Si la convención de entradas y salidas no es clara (p. ej. importes todos positivos sin signo ni columna de sentido), **bloquea la comparación hasta que la persona elija la convención**.
- **Comparación conservadora y 4 estados explícitos**:
  - Permite elegir **Cuenta común** o **Cuenta de ahorro**, intervalo (`Desde`–`Hasta`) y tolerancia de fechas (`±0/1/3/5 días`).
  - Busca candidatos por **importe exacto, signo y fecha compatible**; usa el concepto únicamente como pista adicional.
  - Distingue **«Posible coincidencia»**, **«Varias coincidencias»**, **«Solo en el extracto»** y **«Solo en Nido»**.
  - Mediante análisis de componentes bipartitas, nunca empareja un mismo movimiento de Nido con dos filas del CSV ni da por conciliados dos cargos iguales cuando no se sabe cuál corresponde a cuál (ambos quedan en «Varias coincidencias»).
  - **Transferencias entre cuentas**: cada cuenta compara estrictamente el lado que le corresponde (`account === cuenta_comun` o `account === ahorro`), evitando mezclar contrapartidas.
  - **Recibos programados y cargos pendientes**: nunca trata un recibo programado sin confirmar (`chargeConfirmed === false`) como cargo confirmado; si coincide con una salida del CSV lo señala explícitamente como recibo pendiente de confirmar, y si no aparece en el CSV lo muestra en bloque informativo aparte (sin inflar «Solo en Nido»). Los cargos del banco marcados como `PENDIENTE` se muestran aparte en la explicación de diferencia.
  - **Intervalo anterior al saldo de partida**: detecta intervalos total o parcialmente anteriores al saldo de partida y avisa claramente sin atribuir esos movimientos a la diferencia actual.
- **Explicación de la diferencia y honestidad sobre saldos del CSV**:
  - Explica qué parte de la diferencia (`banco - Nido`) cubren los candidatos liquidados, el impacto adicional de filas pendientes en el banco y qué parte queda sin explicar.
  - Si el CSV no incluye columna de saldo, lo indica explícitamente sin inventar ni prometer saldo inicial o final.
- **Estrictamente de solo lectura y navegación al movimiento existente**:
  - Cero escrituras: no crea gastos, no confirma cargos, no ajusta saldos y no guarda el archivo ni sus filas en Firestore, logs, backups ni `localStorage`.
  - Incluye botón **«Ir al movimiento»** en los movimientos existentes de Nido para cerrar el modal y llevar directamente al gasto (Mensual), al historial de Cuenta común o al historial de Cuenta de ahorro resaltando la fila.

---

## 3. Completado previamente (hitos anteriores preservados)

- **«Mis aportaciones del mes» en Inicio (Sencillo y Avanzado)** con botón unificado «Registrar aportación» Yo/Pareja/Otros y aviso discreto días 1–7.
- **«Comprobar saldo» en ambas cuentas y «Confirmar cargo» en recibos programados**, junto con `firestore.rules`.
- **Importador bancario CSV (`BankCsvImportModal.tsx` y `src/domain/csvImport.ts`)**: conservado intacto.

---

## 4. Estado de verificación

| Comprobación | Estado | Evidencia real |
|---|---|---|
| Pruebas unitarias (`npm run test:unit`) | **Verificado mediante prueba ejecutada** | **105/105 en verde** (`src/domain/finance.test.ts`), incluyendo las nuevas pruebas 98–105: dos cargos iguales el mismo día (2v1 y 2v2, sin doble emparejamiento), aportación y transferencias entre cuentas (solo el lado de la cuenta elegida), recibo programado sin confirmar + cargo `PENDIENTE`, falta una fila en cada lado con diferencia parcial y CSV sin columna de saldo, intervalo anterior y parcialmente anterior al saldo de partida, convención de signo ambigua vs columna `Movimiento`, extracto real de Revolut adjunto (`account-statement_2026-11-01_2026-12-04_es_193109_01be9b9f.csv`: mojibake reparado, 50 filas `Actual` + 22 `Depósito`, 3 `PENDIENTE`, transferencia `-200/+200`), y verificación de cero escrituras frente a `DemoHouseholdRepository` + backup |
| Verificación E2E Demo — Revisar extracto CSV (`node scripts/verify_csv_balance_review.mjs`) | **Verificado mediante prueba ejecutada (Chromium headless sobre `vite preview`)** | Móvil `390 × 844` (Sencillo: botón oculto, sin overflow) y escritorio `1280 × 900` + móvil `390 × 844` (Avanzado): convención ambigua bloquea hasta elegir, CSV sintético completo (2 cargos iguales, aportación, recibo programado sin confirmar `Electricidad`, cargo `PENDIENTE`, fila ausente en cada lado, aviso sin columna Saldo), intervalo anterior al saldo de partida, carga del archivo real de Revolut (productos `Actual`/`Depósito`, sin mojibake), navegación «Ir al movimiento», 0 `console.error`/excepciones y verificación estricta de **cero escrituras** (mismo número de gastos, mismo saldo registrado, mismo estado de recibos sin confirmar y claves Nido en `localStorage` intactas sin rastro del CSV) |
| Verificación E2E Demo — Regresión (`node scripts/verify_contributions_check_scheduled.mjs`) | **Verificado mediante prueba ejecutada (Chromium headless sobre `vite preview`)** | Móvil `390 × 844` (Sencillo) y escritorio `1280 × 900` (Avanzado): sin regresiones en aportaciones Yo/Pareja/Otros, «Comprobar saldo» y «Confirmar cargo» |
| Comprobación de tipos, lint y build (`compile_applet` + `lint_applet`) | **Verificado mediante prueba ejecutada** | Build de producción Vite y `tsc --noEmit` (`npm run lint`) con 0 errores |
| Tests de emulador de reglas (`npm run test:rules`) | **No ejecutado en este contenedor** | Sin cambios en `firestore.rules` ni en colecciones Firestore; el contenedor no tiene JVM para lanzar el emulador local |
| Prueba en cuenta real (Google/Firestore) | **Pendiente del usuario** | Falta validar en cuenta real (Avanzado, móvil y escritorio) cargando un extracto CSV real de Revolut en Cuenta común y Cuenta de ahorro y comprobando que los movimientos y saldos permanecen intactos |

---

## 5. Riesgos conocidos y limitaciones

- **Emulador Firestore no disponible en este contenedor**: sin Java local, `npm run test:rules` no puede ejecutarse aquí (esta iteración es estrictamente de lectura y no modifica `firestore.rules`).
- **Coste cero**: 0 nuevas colecciones, 0 escrituras, 0 nuevos listeners permanentes (solo lectura puntual bajo demanda de gastos compartidos si el intervalo de Cuenta común va más atrás del histórico cargado en memoria), sin APIs externas ni IA.

---

## 6. Siguiente paso exacto

1. Probar en **cuenta real** (modo **Avanzado**, escritorio y móvil):
   - Abrir «Comprobar saldo» en Cuenta común, introducir el saldo del banco y pulsar **«Revisar extracto CSV»**.
   - Cargar el extracto CSV real de Revolut, comprobar que se selecciona automáticamente `Actual` (y `Depósito` al cambiar a Cuenta de ahorro), revisar las 4 categorías y probar **«Ir al movimiento»** en una fila existente.
   - Confirmar que no se ha creado ni modificado ningún movimiento, gasto, recibo ni saldo.
2. En un entorno con Java/emulador Firestore, ejecutar `npm run test:rules` cuando corresponda validar la batería completa de reglas.
