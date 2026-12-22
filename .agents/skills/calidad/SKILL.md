---
name: calidad
description: >-
  Protocolo y workflow de calidad, pruebas unitarias (Vitest), pruebas SQL/RLS (PGlite),
  E2E (Playwright) y trinquetes (ratchets) de CRM Firplak. Úsalo al ejecutar /calidad,
  crear o corregir pruebas, validar un cambio antes de commit/PR, o reducir deuda en baseline.json.
---

# Skill `/calidad` — Workflow de Pruebas y Quality Gate (CRM Firplak)

Este skill guía el uso del harness de calidad en `quality/` y las pruebas unitarias, de base de datos y E2E del repositorio.

## 1. Niveles de verificación

Elige el nivel según el alcance del cambio:

| Nivel | Comando | Cuándo usarlo |
| :--- | :--- | :--- |
| **Enfocado** | `npm run qa:focused -- <archivo(s)>` | Mientras desarrollas o corriges un módulo puntual. Acepta `.test.ts(x)` (Vitest), `.test.mjs` (Node) o `.spec.ts` (Playwright). **Falla si pasas 0 archivos.** |
| **Rápido** | `npm run qa:quick` | Antes de cada commit de lógica/UI. Corre `harness-tests`, `drift`, `safe-change-policy` (incluye `react-hooks/rules-of-hooks`), `type-ratchet`, `lint-ratchet` y `unit-tests`. |
| **Gate completo** | `npm run qa:gate` | Antes de PR o release. Es el **mismo comando** que ejecuta `.github/workflows/quality-gate.yml`: agrega `migration-static`, `db-tests` (`npm run db:test`), `production-build` (`npm run build`) y `e2e-chromium` (`npm run test:e2e`). |
| **Release** | `npm run qa:release` | Entrega a producción. Exige `QA_DIFF_REVIEWED=1`, `QA_CI_REVIEWED=1` y `QA_HUMAN_APPROVED=1`. |

Comandos directos útiles:
- `npm run test:unit`: ejecuta toda la suite Vitest (`tests/unit/` y `src/**/*.test.{ts,tsx}`).
- `npm run db:test`: valida migraciones SQL y RLS sobre PGlite desechable.
- `npm run test:e2e`: ejecuta Playwright sobre modo demo (`PW_CHANNEL=chromium` en CI).
- `npm run qa:drift`: verifica que scripts npm, `quality/stages.mjs`, `docs/quality/procedure-registry.md`, `.agents/skills/calidad/SKILL.md` y CI estén sincronizados.

## 2. Reglas de creación de pruebas

1. **Pruebas unitarias (`tests/unit/*.test.ts(x)` o junto al módulo en `src/`):**
   - Cubre lógica pura de dominio (`src/lib/`), validaciones, cálculos, permisos, formateadores y parsers.
   - Usa el alias `@/` (resuelve a `./src` en `vitest.config.ts`).
   - Cada bug corregido en lógica debe llevar una prueba de regresión que falle sin el fix y pase con el fix.
2. **Pruebas de base de datos (`scripts/test-db.mjs`):**
   - Toda migración nueva en `supabase/migrations/` es append-only (nunca edites ni borres migraciones previas ya versionadas) y debe incluir su prueba en `scripts/test-db.mjs`.
3. **Pruebas E2E (`tests/e2e/*.spec.ts`):**
   - Todo cambio de flujo en interfaz debe verificarse con clics reales en Playwright (`npm run test:e2e`).

## 3. Reglas de trinquete (*Ratchet*) y política de cambio seguro

`quality/baseline.json` congela la deuda existente por identidad exacta (`archivo::regla`, `archivo::TSxxxx`, `archivo::caso`).

- **Nunca debilites controles para pasar el gate:** `safe-change-policy` bloquea nuevos `eslint-disable`, `@ts-ignore`, `@ts-nocheck`, `.skip`, `.only`, `ignoreBuildErrors: true` y nuevas exclusiones.
- **Nunca subas el baseline:** `npm run qa:baseline:update` rechaza cualquier regresión.
- **Cómo reducir el baseline cuando mejoras deuda:**
  1. Previsualiza el candidato: `npm run qa:baseline:update`
  2. Aplica la reducción: `npm run qa:baseline:update -- --apply`
  3. Revisa `git diff -- quality/baseline.json` antes de hacer commit.

## 4. Diagnóstico y estados

Cada corrida guarda logs por etapa y un `summary.json` en `.tmp/qa-results/<runId>/`.
- `VERIFIED`: pasó (exit 0).
- `FAILED`: falló o excedió timeout (exit 124). Revisa `.tmp/qa-results/<runId>/<etapa>.log`.
- `SKIPPED` (exit 77) / `NOT_CONFIGURED` (exit 78): **bloquean** cualquier etapa marcada `required: true`.
- `NOT_RUN`: omitida porque falló una dependencia previa.

## 5. Flujo recomendado al invocar `/calidad`

1. Revisa qué archivos cambiaron (`git status` / `git diff --stat`).
2. Si agregaste o modificaste lógica en `src/lib/`, escribe o amplía la prueba unitaria en `tests/unit/` y ejecuta `npm run qa:focused -- tests/unit/<archivo>.test.ts`.
3. Ejecuta `npm run qa:quick` y corrige cualquier regresión de tipos, lint, hooks o pruebas.
4. Si hubo cambios de migraciones o SQL, ejecuta `npm run db:test` (y `node quality/checks.mjs migrations`).
5. Si hubo cambios de UI o antes de abrir PR, ejecuta `npm run build` y `npm run test:e2e` (o el `npm run qa:gate` completo).
6. Reporta un resumen breve con el estado de cada etapa y la ruta de artefactos `.tmp/qa-results/<runId>/`.
