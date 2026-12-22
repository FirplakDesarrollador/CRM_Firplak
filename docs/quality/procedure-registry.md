# Registro de procedimientos de calidad (CRM Firplak)

Fuente única de verdad: `quality/stages.mjs`. El chequeo `npm run qa:drift` verifica que esta tabla y `.github/workflows/quality-gate.yml` no diverjan.

## Etapas registradas

<!-- GENERATED-STAGES:START -->
| ID | Nivel | Objetivo | Comando | Requerida | Timeout | Dependencias |
|---|---|---|---|---:|---:|---|
| harness-tests | quick, gate, release | Prueba las reglas de estados, dependencias, trinquetes y artefactos del propio harness. | `node --test quality/qa.test.mjs` | si | 30000 ms | - |
| drift | quick, gate, release | Evita divergencia entre registro, comandos npm, skill /calidad, documentos y CI. | `node quality/checks.mjs drift` | si | 30000 ms | harness-tests |
| safe-change-policy | quick, gate, release | Bloquea nuevas supresiones, pruebas enfocadas/omitidas o violaciones de Rules of Hooks. | `node quality/checks.mjs policy` | si | 60000 ms | drift |
| type-ratchet | quick, gate, release | Impide nuevos errores TypeScript por archivo y codigo estable. | `node quality/checks.mjs type-ratchet` | si | 120000 ms | safe-change-policy |
| lint-ratchet | quick, gate, release | Impide nuevas infracciones ESLint por archivo y regla. | `node quality/checks.mjs lint-ratchet` | si | 180000 ms | safe-change-policy |
| unit-tests | quick, gate, release | Ejecuta las pruebas unitarias Vitest y aplica el trinquete por caso exacto. | `node quality/checks.mjs test-ratchet` | si | 120000 ms | safe-change-policy |
| migration-static | gate, release | Comprueba orden, identidad, historial append-only y evidencia RLS en migraciones. | `node quality/checks.mjs migrations` | si | 30000 ms | drift |
| db-tests | gate, release | Aplica todas las migraciones sobre PGlite desechable y valida contratos SQL/RLS. | `npm run db:test` | si | 180000 ms | migration-static |
| production-build | gate, release | Empaqueta la aplicacion Next.js con el mismo comando usado para entrega. | `npm run build` | si | 600000 ms | type-ratchet, lint-ratchet, unit-tests |
| e2e-chromium | gate, release | Ejecuta la suite E2E de Playwright sobre modo demo conservando trazas e informe. | `npm run test:e2e` | si | 900000 ms | db-tests, production-build |
| diff-review | release | Exige confirmacion humana de que el diff no elimina ni debilita contratos. | `node quality/checks.mjs confirmation QA_DIFF_REVIEWED` | si | 10000 ms | production-build, e2e-chromium |
| ci-review | release | Exige confirmar que el gate remoto correspondiente termino correctamente. | `node quality/checks.mjs confirmation QA_CI_REVIEWED` | si | 10000 ms | diff-review |
| human-approval | release | Exige aprobacion humana final antes de integrar o desplegar. | `node quality/checks.mjs confirmation QA_HUMAN_APPROVED` | si | 10000 ms | ci-review |
<!-- GENERATED-STAGES:END -->
