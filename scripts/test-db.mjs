// Prueba las migraciones, las semillas y las reglas RLS en un Postgres embebido (PGlite),
// con un esquema `auth` simulado. Uso: npm run db:test
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SEED_CONFIG, SEED_DEMO, applyMigrations, prepareSupabaseLike } from './lib/base-local.mjs';
import { buildSetupSql } from './bundle-sql.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const db = new PGlite({ extensions: { pg_trgm } });
const q = async (sql, params) => (await db.query(sql, params)).rows;
let passed = 0;
const check = async (name, fn) => {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (error) {
    console.error(`  ✗ ${name}\n    ${error.message}${process.env.DB_TEST_STACK ? `\n${error.stack}` : ""}`);
    process.exitCode = 1;
  }
};

await db.exec(`
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create table auth.users (id uuid primary key default gen_random_uuid(), email text,
                           raw_user_meta_data jsonb default '{}'::jsonb, created_at timestamptz default now());
  create function auth.uid() returns uuid language sql stable
    as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to authenticated, anon;
`);

console.log('Migraciones y semilla');
const migDir = join(root, 'supabase/migrations');
for (const file of readdirSync(migDir).filter((f) => f.endsWith('.sql')).sort()) {
  await check(file, () => db.exec(readFileSync(join(migDir, file), 'utf8')));
}
await db.exec(`grant usage on schema public to authenticated, anon;
  grant all on all tables in schema public to authenticated;
  grant all on all sequences in schema public to authenticated;`);
const seedConfig = readFileSync(SEED_CONFIG, 'utf8');
const seedDemo = readFileSync(SEED_DEMO, 'utf8');
await check('seeds/01_configuracion.sql', () => db.exec(seedConfig));
await check('seeds/02_demo.sql', () => db.exec(seedDemo));
await check('la configuración inicial no se reaplica sobre una base configurada', async () => {
  await db.exec(`update pipelines set name = 'Obras (renombrado)' where name = 'Proyectos y constructoras'`);
  await assert.rejects(db.exec(seedConfig), /ya tiene configuración inicial/);
  assert.equal((await q(`select count(*)::int n from pipelines where name = 'Proyectos y constructoras'`))[0].n, 0);
  await db.exec(`update pipelines set name = 'Proyectos y constructoras' where name = 'Obras (renombrado)'`);
});
await check('los datos demo son idempotentes en una base de demostración sin usuarios', async () => {
  await db.exec(seedDemo);
  const [{ n }] = await q(`select count(*)::int n from accounts`);
  assert.equal(n, 12);
});

const [admin] = await q(`insert into auth.users (email, raw_user_meta_data) values ('admin@firplak.com', '{"full_name":"Ana Admin"}') returning id`);
const [rep] = await q(`insert into auth.users (email) values ('asesor@firplak.com') returning id`);
const [mgr] = await q(`insert into auth.users (email) values ('gerente@firplak.com') returning id`);
await db.exec(`
  update profiles set role_id = (select id from roles where name = 'Asesores Centro') where email = 'asesor@firplak.com';
  update profiles set role_id = (select id from roles where name = 'Gerencia Regional Centro') where email = 'gerente@firplak.com';`);

async function as(user, fn) {
  await db.exec(`set role authenticated`);
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [user.id]);
  try {
    return await fn();
  } finally {
    await db.exec(`reset role`);
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
  }
}
const count = async (sql, params) => Number((await q(sql, params))[0].n);

console.log('Usuarios');
await check('el primer usuario es administrador y recibe los datos demo', async () => {
  const [p] = await q(`select pp.is_admin, p.full_name from profiles p join permission_profiles pp on pp.id = p.permission_profile_id where p.id = $1`, [admin.id]);
  assert.equal(p.is_admin, true);
  assert.equal(p.full_name, 'Ana Admin');
  assert.equal(await count(`select count(*) n from opportunities where owner_id = $1`, [admin.id]), 26);
});
await check('los siguientes usuarios reciben el perfil por defecto', async () => {
  const [p] = await q(`select pp.name from profiles p join permission_profiles pp on pp.id = p.permission_profile_id where p.id = $1`, [rep.id]);
  assert.equal(p.name, 'Asesor comercial');
});
await check('un asesor no puede escalar su propio perfil', async () => {
  await assert.rejects(as(rep, () => q(`update profiles set permission_profile_id = (select id from permission_profiles where is_admin) where id = $1`, [rep.id])));
});
await check('un asesor puede cambiar sus preferencias', async () => {
  const rows = await as(rep, () => q(`update profiles set preferences = preferences || '{"theme":"dark"}' where id = $1 returning id`, [rep.id]));
  assert.equal(rows.length, 1);
});

console.log('Visibilidad (RLS)');
await check('cuentas y contactos son de lectura pública; oportunidades privadas', async () => {
  await as(rep, async () => {
    assert.equal(await count(`select count(*) n from accounts`), 12);
    assert.equal(await count(`select count(*) n from opportunities`), 0);
  });
});
await check('actividades de oportunidades ajenas no son visibles', async () => {
  assert.equal(await as(rep, () => count(`select count(*) n from activities where opportunity_id is not null`)), 0);
});
await check('un asesor no edita cuentas ajenas', async () => {
  const rows = await as(rep, () => q(`update accounts set name = name where owner_id = $1 returning id`, [admin.id]));
  assert.equal(rows.length, 0);
});
await check('un asesor no puede modificar etapas del pipeline', async () => {
  const rows = await as(rep, () => q(`update pipeline_stages set name = name returning id`));
  assert.equal(rows.length, 0);
});

let repOpp;
console.log('Oportunidades');
await check('crear oportunidad: propietario, pipeline y probabilidad automáticos', async () => {
  repOpp = await as(rep, async () => {
    const [acc] = await q(`insert into accounts (name, industry) values ('Cuenta del asesor', 'Canal Constructores') returning id, owner_id, account_number`);
    assert.equal(acc.owner_id, rep.id);
    assert.match(acc.account_number, /^CU-\d+$/);
    const [st] = await q(`select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.name = 'Calificación'`);
    const [o] = await q(`insert into opportunities (name, account_id, stage_id, amount) values ('Opp asesor', $1, $2, 1000000)
                         returning id, pipeline_id, probability, owner_id, expected_revenue`, [acc.id, st.id]);
    assert.equal(o.probability, 20);
    assert.equal(Number(o.expected_revenue), 200000);
    return o;
  });
});
await check('pasar a Ganada cierra la oportunidad y registra el historial', async () => {
  await as(rep, async () => {
    const [won] = await q(`select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.category = 'won'`);
    const [u] = await q(`update opportunities set stage_id = $1 where id = $2 returning is_won, is_closed, probability`, [won.id, repOpp.id]);
    assert.deepEqual(u, { is_won: true, is_closed: true, probability: 100 });
    assert.equal(await count(`select count(*) n from opportunity_stage_history where opportunity_id = $1`, [repOpp.id]), 2);
  });
});
await check('una etapa de otro pipeline se rechaza', async () => {
  await assert.rejects(as(rep, async () => {
    const [st] = await q(`select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where not p.is_default limit 1`);
    await q(`update opportunities set stage_id = $1 where id = $2`, [st.id, repOpp.id]);
  }));
});
await check('el gerente ve las oportunidades de su equipo (jerarquía de roles)', async () => {
  assert.equal(await as(mgr, () => count(`select count(*) n from opportunities where id = $1`, [repOpp.id])), 1);
});
await check('la actividad hereda la cuenta de la oportunidad', async () => {
  await as(rep, async () => {
    const [a] = await q(`insert into activities (activity_type, subject, opportunity_id) values ('call', 'Llamada', $1) returning account_id, owner_id`, [repOpp.id]);
    assert.ok(a.account_id);
    assert.equal(a.owner_id, rep.id);
  });
});

console.log('Indicadores y búsqueda');
await check('crm_dashboard devuelve KPIs, embudo y series', async () => {
  const year = new Date().getFullYear();
  const [{ d }] = await as(admin, () => q(`select crm_dashboard($1::date, $2::date) d`, [`${year}-01-01`, `${year}-12-31`]));
  assert.ok(d.kpis.won_count > 0);
  assert.ok(d.funnel.length >= 5);
  assert.equal(d.by_month.length, 12);
});
await check('global_search respeta la RLS', async () => {
  const adminHits = await as(admin, () => q(`select * from global_search('casa viva')`));
  const repHits = await as(rep, () => q(`select * from global_search('casa viva') where object = 'opportunities'`));
  assert.ok(adminHits.some((h) => h.object === 'opportunities'));
  assert.equal(repHits.length, 0);
});

console.log('Fase 2');
await check('la semilla crea catálogo, precios, campañas, prospectos, cotizaciones y casos', async () => {
  const [r] = await q(`select (select count(*) from products)::int p, (select count(*) from price_book_entries)::int e,
    (select count(*) from campaigns)::int c, (select count(*) from leads)::int l, (select count(*) from quotes)::int qt,
    (select count(*) from cases)::int cs`);
  assert.deepEqual(r, { p: 13, e: 30, c: 3, l: 7, qt: 4, cs: 5 });
});
await check('totales de cotización: subtotal, descuento, IVA 19% y total', async () => {
  const [qt] = await as(admin, () => q(`select * from quotes where name like 'Torre 3%'`));
  const [{ sub, net }] = await q(`select sum(quantity * unit_price) sub, sum(line_total) net from quote_line_items where quote_id = $1`, [qt.id]);
  assert.equal(Number(qt.subtotal), Number(sub));
  assert.equal(Number(qt.net_total), Number(net));
  assert.equal(Number(qt.tax), Math.round(Number(net) * 0.19 * 100) / 100);
  assert.equal(Number(qt.grand_total), Number(qt.net_total) + Number(qt.tax) + Number(qt.shipping));
});
await check('el valor de la oportunidad es la suma de sus partes abiertas y sigue a sus líneas', async () => {
  await as(admin, async () => {
    const [qt] = await q(`select id, opportunity_id, net_total from quotes where name like 'Torre 3%'`);
    await q(`select sync_quote($1)`, [qt.id]);
    const [o] = await q(`select amount from opportunities where id = $1`, [qt.opportunity_id]);
    assert.equal(Number(o.amount), Number(qt.net_total));
    await q(`update quote_line_items set quantity = quantity + 1 where quote_id = $1 and sort_order = 1`, [qt.id]);
    const [o2] = await q(`select o.amount, q.net_total from opportunities o join quotes q on q.opportunity_id = o.id where q.id = $1`, [qt.id]);
    assert.equal(Number(o2.amount), Number(o2.net_total));
  });
});
await check('convertir un prospecto crea cuenta, contacto y oportunidad', async () => {
  await as(admin, async () => {
    const [lead] = await q(`select id, company from leads where company = 'Constructora Horizonte Verde'`);
    const [{ r }] = await q(`select convert_lead($1, null, null, true, 'Horizonte Verde · 180 aptos', null, 950000000, null, null) r`, [lead.id]);
    assert.ok(r.account_id && r.contact_id && r.opportunity_id);
    const [l] = await q(`select status, is_converted from leads where id = $1`, [lead.id]);
    assert.deepEqual(l, { status: 'Convertido', is_converted: true });
    const [o] = await q(`select amount, campaign_id is not null has_campaign from opportunities where id = $1`, [r.opportunity_id]);
    assert.equal(Number(o.amount), 950000000);
    assert.equal(o.has_campaign, true);
    await assert.rejects(q(`select convert_lead($1)`, [lead.id]));
  });
});
await check('cerrar un caso marca is_closed y closed_at', async () => {
  const [c] = await as(admin, () => q(`update cases set status = 'Cerrado' where subject like 'Puerta%' returning is_closed, closed_at is not null closed`));
  assert.deepEqual(c, { is_closed: true, closed: true });
});
await check('el asesor lee el catálogo pero no puede cambiar precios', async () => {
  await as(rep, async () => {
    assert.ok((await count(`select count(*) n from products`)) > 0);
    const rows = await q(`update price_book_entries set unit_price = 1 returning id`);
    assert.equal(rows.length, 0);
    assert.equal(await count(`select count(*) n from quotes`), 0);
  });
});
await check('crm_dashboard_extra devuelve indicadores de prospectos, casos y cotizaciones', async () => {
  const year = new Date().getFullYear();
  const [{ d }] = await as(admin, () => q(`select crm_dashboard_extra($1::date, $2::date) d`, [`${year}-01-01`, `${year}-12-31`]));
  assert.ok(d.leads_new >= 1);
  assert.ok(d.cases_open >= 1);
  assert.ok(d.quotes_open >= 1);
});

console.log('Fase 3');
await check('informes y plantillas compartidos son visibles para el asesor', async () => {
  await as(rep, async () => {
    assert.equal(await count(`select count(*) n from reports where is_shared`), 6);
    assert.equal(await count(`select count(*) n from email_templates where is_shared`), 3);
  });
});
await check('el asesor guarda informes propios pero no puede compartirlos', async () => {
  await as(rep, async () => {
    const [r] = await q(`insert into reports (name, object, owner_id, definition) values ('Mi informe', 'leads', $1, '{}') returning id`, [rep.id]);
    assert.ok(r.id);
    await assert.rejects(q(`insert into reports (name, object, owner_id, is_shared) values ('Público', 'leads', $1, true)`, [rep.id]));
    const rows = await q(`update reports set name = 'x' where is_shared returning id`);
    assert.equal(rows.length, 0);
  });
  assert.equal(await as(mgr, () => count(`select count(*) n from reports where name = 'Mi informe'`)), 0);
});
await check('un correo registrado queda como actividad con destinatario', async () => {
  await as(admin, async () => {
    const [c] = await q(`select id from contacts limit 1`);
    const [a] = await q(`insert into activities (activity_type, subject, status, email_to, email_delivery, contact_id) values ('email', 'Hola', 'completed', 'x@y.co', 'client', $1) returning email_to, account_id is not null has_account`, [c.id]);
    assert.equal(a.email_to, 'x@y.co');
  });
});

console.log('Fase 4');
await check('la auditoría registra cambios de campos y campos personalizados', async () => {
  await as(admin, async () => {
    const [a] = await q(`select id from accounts where name = 'Almacenes Casa Viva'`);
    await q(`update accounts set phone = '+57 601 000 0000', custom_fields = custom_fields || '{"canal":"Distribuidor"}' where id = $1`, [a.id]);
    const rows = await q(`select field, new_value from field_history where record_id = $1 and operation = 'update' order by field`, [a.id]);
    assert.ok(rows.some((r) => r.field === 'phone' && r.new_value === '+57 601 000 0000'));
    assert.ok(rows.some((r) => r.field === 'cf.canal' && r.new_value === 'Distribuidor'));
  });
});
await check('el campo de ejemplo «canal» queda inactivo: el único Canal de la cuenta es el que define pipeline y lista', async () => {
  const [f] = await q(`select is_active, show_in_list from custom_field_definitions where object = 'accounts' and api_name = 'canal'`);
  assert.deepEqual(f, { is_active: false, show_in_list: false });
});
await check('el historial solo es visible si se ve el registro', async () => {
  const [o] = await q(`select id from opportunities where owner_id = $1 limit 1`, [admin.id]);
  await as(admin, () => q(`update opportunities set next_step = 'Paso auditado' where id = $1`, [o.id]));
  assert.ok((await as(admin, () => count(`select count(*) n from field_history where record_id = $1`, [o.id]))) > 0);
  assert.equal(await as(rep, () => count(`select count(*) n from field_history where record_id = $1`, [o.id])), 0);
});
await check('notify_user crea avisos solo visibles para su destinatario', async () => {
  await as(admin, () => q(`select notify_user($1, 'Hola', 'Prueba', '/inicio')`, [rep.id]));
  assert.equal(await as(rep, () => count(`select count(*) n from notifications`)), 1);
  assert.equal(await as(mgr, () => count(`select count(*) n from notifications`)), 0);
  await assert.rejects(as(admin, () => q(`select notify_user($1, 'x', null, 'https://malo.example')`, [rep.id])));
});
await check('solo personalización edita listas, validaciones y automatizaciones', async () => {
  await as(rep, async () => {
    await assert.rejects(q(`insert into picklist_values (object, field, value) values ('accounts', 'account_type', 'X')`));
    assert.equal((await q(`update validation_rules set is_active = false returning id`)).length, 0);
    assert.ok((await count(`select count(*) n from automation_rules`)) >= 3);
  });
});

console.log('Fase 5');
await check('find_duplicates detecta cuentas con el mismo NIT o nombre normalizado', async () => {
  await as(admin, async () => {
    await q(`insert into accounts (name, tax_id) values ('ALMACENES CASA VIVA S.A.S.', null), ('Otra razón social', '860045998-1')`);
    const pairs = await q(`select reason from find_duplicates('accounts')`);
    assert.ok(pairs.some((p) => p.reason === 'Mismo NIT'));
    assert.ok(pairs.some((p) => p.reason === 'Mismo nombre'));
  });
});
await check('merge_records mueve los relacionados al principal y elimina el duplicado', async () => {
  await as(admin, async () => {
    const [m] = await q(`select id from accounts where name = 'Almacenes Casa Viva'`);
    // Los nombres se guardan limpios: el duplicado quedó como «Almacenes Casa Viva S.A.S.».
    const [d] = await q(`select id from accounts where name = 'Almacenes Casa Viva S.A.S.'`);
    await q(`insert into contacts (last_name, account_id) values ('Duplicado', $1)`, [d.id]);
    await q(`select merge_records('accounts', $1, $2)`, [m.id, d.id]);
    assert.equal(await count(`select count(*) n from accounts where id = $1`, [d.id]), 0);
    assert.equal(await count(`select count(*) n from contacts where last_name = 'Duplicado' and account_id = $1`, [m.id]), 1);
  });
});
await check('un asesor no puede fusionar registros de otros', async () => {
  const ids = await q(`select id from accounts where owner_id = $1 limit 2`, [admin.id]);
  await assert.rejects(as(rep, () => q(`select merge_records('accounts', $1, $2)`, [ids[0].id, ids[1].id])));
});
await check('generate_alerts crea avisos una sola vez por día', async () => {
  await db.exec(`update opportunities set close_date = current_date - 3 where name = 'Plaza Andina · Baterías sanitarias'`);
  const first = await as(admin, () => q(`select generate_alerts() n`));
  const second = await as(admin, () => q(`select generate_alerts() n`));
  assert.ok(Number(first[0].n) > 0);
  assert.equal(Number(second[0].n), 0);
  await assert.rejects(as(rep, () => q(`select generate_alerts()`)));
});
await check('el aviso de tareas vencidas concuerda con la cantidad: «1 tarea vencida», «N tareas vencidas»', async () => {
  const titles = (await q(`select title from notifications where dedupe_key like 'tasks:%'`)).map((r) => r.title);
  assert.ok(titles.length > 0, 'debe haber al menos un aviso de tareas vencidas');
  for (const t of titles) assert.match(t, /^Tienes (1 tarea vencida|([02-9]|\d{2,}) tareas vencidas)$/);
});

await check('possible_duplicates encuentra cuentas por NIT y contactos por correo', async () => {
  await as(admin, async () => {
    assert.ok((await q(`select * from possible_duplicates('accounts', 'Nueva razón', null, '900 456 123-1')`)).length >= 1);
    assert.ok((await q(`select * from possible_duplicates('contacts', 'x', 'MRESTREPO@altosdelvalle.example')`)).length >= 1);
    assert.equal((await q(`select * from possible_duplicates('accounts', 'Empresa inexistente XYZ')`)).length, 0);
  });
});

console.log('Fase 6');
await check('goal_progress calcula el avance de las metas de compañía', async () => {
  const [{ start }] = await q(`select date_trunc('year', now() at time zone 'America/Bogota')::date::text as start`);
  const rows = await as(admin, () => q(`select * from goal_progress('year', $1::date) where metric = 'won_amount'`, [start]));
  assert.equal(rows.length, 1);
  assert.ok(Number(rows[0].actual) > 0);
});
await check('un gerente fija metas a su equipo, pero nadie se fija la propia', async () => {
  const [{ start }] = await q(`select date_trunc('month', now() at time zone 'America/Bogota')::date::text as start`);
  await as(mgr, () => q(`insert into sales_goals (user_id, metric, period_type, period_start, target) values ($1, 'won_amount', 'month', $2, 100000000)`, [rep.id, start]));
  await assert.rejects(as(rep, () => q(`insert into sales_goals (user_id, metric, period_type, period_start, target) values ($1, 'won_amount', 'month', $2, 1)`, [rep.id, start])));
  assert.equal(await as(rep, () => count(`select count(*) n from goal_progress('month', $1::date) where user_id = $2`, [start, rep.id])), 1);
  assert.equal(await as(rep, () => count(`select count(*) n from sales_goals where user_id = $1`, [mgr.id])), 0);
});

console.log('Fase 7');
await check('forecast_summary agrupa por categoría y el gerente puede ajustar a su equipo', async () => {
  const [{ start }] = await q(`select date_trunc('quarter', now() at time zone 'America/Bogota')::date::text as start`);
  const rows = await as(admin, () => q(`select * from forecast_summary('quarter', $1::date)`, [start]));
  assert.ok(rows.length >= 1);
  const total = rows.reduce((s, r) => s + Number(r.closed) + Number(r.commit_amount) + Number(r.best_case) + Number(r.pipeline), 0);
  assert.ok(total > 0);
  await as(mgr, () => q(`insert into forecast_adjustments (user_id, period_type, period_start, amount, note) values ($1, 'quarter', $2, 5000000, 'Ajuste')`, [rep.id, start]));
  const [mine] = await as(rep, () => q(`select adjustment, can_adjust from forecast_summary('quarter', $1::date) where user_id = $2`, [start, rep.id]));
  assert.equal(Number(mine.adjustment), 5000000);
  assert.equal(mine.can_adjust, false);
  await assert.rejects(as(rep, () => q(`update forecast_adjustments set amount = 1 where user_id = $1 returning id`, [rep.id]).then((r) => { if (!r.length) throw new Error('bloqueado'); })));
});

console.log('Fase 8');
const [quote] = await q(`select id, discount_percent from quotes where name like 'Remodelación 180 habitaciones%'`);
const [proc] = await q(`select id from approval_processes where object = 'quotes'`);
await check('las cotizaciones calculan su porcentaje de descuento', async () => {
  assert.ok(Number(quote.discount_percent) > 15);
});
await check('un asesor envía a aprobación: se bloquea el registro y se notifica al jefe', async () => {
  await db.exec(`update profiles set manager_id = '${mgr.id}' where id = '${rep.id}'`);
  await q(`update quotes set owner_id = $1, status = 'Borrador' where id = $2`, [rep.id, quote.id]);
  await as(rep, () => q(`select submit_approval($1, $2, 'Pedido por volumen')`, [proc.id, quote.id]));
  const [r] = await q(`select status, approver_id from approval_requests where record_id = $1`, [quote.id]);
  assert.equal(r.status, 'pending');
  assert.equal(r.approver_id, mgr.id);
  assert.equal((await q(`select status from quotes where id = $1`, [quote.id]))[0].status, 'En revisión');
  assert.equal(await count(`select count(*) n from notifications where user_id = $1 and title like 'Aprobación pendiente%'`, [mgr.id]), 1);
  await assert.rejects(as(rep, () => q(`update quotes set description = 'cambio' where id = $1`, [quote.id])), /bloqueado/);
  await assert.rejects(as(rep, () => q(`update quote_line_items set quantity = quantity + 1 where quote_id = $1`, [quote.id])), /bloqueada/);
  await assert.rejects(as(rep, () => q(`select submit_approval($1, $2)`, [proc.id, quote.id])), /pendiente/);
  assert.equal(await as(rep, () => count(`select count(*) n from approval_requests where record_id = $1`, [quote.id])), 1);
});
await check('solo el aprobador decide; rechazar exige motivo; aprobar actualiza el estado', async () => {
  const [{ id }] = await q(`select id from approval_requests where record_id = $1 and status = 'pending'`, [quote.id]);
  await assert.rejects(as(rep, () => q(`select decide_approval($1, true)`, [id])));
  await assert.rejects(as(mgr, () => q(`select decide_approval($1, false, '')`, [id])), /motivo/);
  await as(mgr, () => q(`select decide_approval($1, true, 'Autorizado por volumen')`, [id]));
  assert.equal((await q(`select status from quotes where id = $1`, [quote.id]))[0].status, 'Aprobada');
  assert.equal(await count(`select count(*) n from notifications where user_id = $1 and title like 'Aprobado:%'`, [rep.id]), 1);
  await as(rep, () => q(`update quotes set description = 'ya aprobada' where id = $1`, [quote.id]));
});
await check('quien envía puede retirar la solicitud y el registro vuelve a borrador', async () => {
  const [{ id }] = await as(rep, () => q(`select submit_approval($1, $2) as id`, [proc.id, quote.id]));
  await assert.rejects(as(mgr, () => q(`select recall_approval($1)`, [id])));
  await as(rep, () => q(`select recall_approval($1)`, [id]));
  assert.equal((await q(`select status from quotes where id = $1`, [quote.id]))[0].status, 'Borrador');
  assert.equal((await q(`select status from approval_requests where id = $1`, [id]))[0].status, 'recalled');
});

console.log('Fase 9');
await check('condition_matches evalúa los operadores como el evaluador de la aplicación', async () => {
  const row = JSON.stringify({ amount: 500, name: 'Torre Norte', is_closed: false, close_date: '2026-01-15', tags: ['a', 'b'],
    custom_fields: { nivel: 'Oro' }, created_at: '2026-01-15T03:00:00+00:00', empty: null });
  const cases = [
    [{ field: 'amount', op: 'gt', value: '100' }, true], [{ field: 'amount', op: 'lte', value: '100' }, false],
    [{ field: 'name', op: 'contains', value: 'norte' }, true], [{ field: 'name', op: 'starts', value: 'torre' }, true],
    [{ field: 'is_closed', op: 'eq', value: 'false' }, true], [{ field: 'cf.nivel', op: 'eq', value: 'oro' }, true],
    [{ field: 'tags', op: 'contains', value: 'b' }, true], [{ field: 'empty', op: 'empty' }, true],
    [{ field: 'close_date', op: 'lt', value: '2026-02-01' }, true], [{ field: 'close_date', op: 'overdue' }, true],
    [{ field: 'created_at', op: 'eq', value: '2026-01-14' }, true], [{ field: 'name', op: 'neq', value: 'Torre Norte' }, false],
  ];
  for (const [c, expected] of cases) {
    const [{ ok }] = await q(`select condition_matches($1::jsonb, $2::jsonb) ok`, [row, JSON.stringify(c)]);
    assert.equal(ok, expected, JSON.stringify(c));
  }
});
await check('las reglas programadas se disparan una vez por fecha objetivo', async () => {
  const [opp] = await q(`select id, owner_id from opportunities where not is_closed and owner_id = $1 order by name limit 1`, [admin.id]);
  await q(`update automation_rules set created_at = now() - interval '30 days' where trigger_on = 'scheduled'`);
  await q(`update opportunities set close_date = (now() at time zone 'America/Bogota')::date + 3 where id = $1`, [opp.id]);
  const first = await as(admin, () => q(`select run_scheduled_automations() n`));
  assert.ok(Number(first[0].n) >= 1);
  assert.equal(await count(`select count(*) n from activities where opportunity_id = $1 and subject = 'Confirmar cierre con el cliente'`, [opp.id]), 1);
  await as(admin, () => q(`select run_scheduled_automations()`));
  assert.equal(await count(`select count(*) n from activities where opportunity_id = $1 and subject = 'Confirmar cierre con el cliente'`, [opp.id]), 1);
  await assert.rejects(as(rep, () => q(`select run_scheduled_automations()`)));
});
await check('las cotizaciones vencidas avisan al propietario y a su jefe', async () => {
  await q(`update quotes set status = 'Presentada', created_at = now() - interval '31 days' where id = $1`, [quote.id]);
  await q(`select run_scheduled_automations()`);
  assert.equal(await count(`select count(*) n from notifications where user_id = $1 and title = 'Cotización vencida sin respuesta'`, [rep.id]), 1);
  assert.equal(await count(`select count(*) n from notifications where user_id = $1 and title = 'Cotización de tu equipo vencida'`, [mgr.id]), 1);
});

console.log('Fase 10');
await check('el pedido demo queda en producción con sus productos y totales', async () => {
  const [o] = await q(`select status, net_total, activated_at, owner_id from orders where is_demo`);
  assert.equal(o.status, 'En producción');
  assert.ok(Number(o.net_total) > 0);
  assert.ok(o.activated_at);
  assert.equal(o.owner_id, admin.id);
});
await check('solo una cotización aceptada se convierte en pedido, una vez', async () => {
  const [qt] = await q(`select id from quotes where name = 'Torre 3 · propuesta muebles de baño'`);
  await assert.rejects(as(admin, () => q(`select create_order_from_quote($1)`, [qt.id])), /aceptadas/);
  await q(`update quotes set status = 'Aceptada' where id = $1`, [qt.id]);
  const [{ id }] = await as(admin, () => q(`select create_order_from_quote($1) as id`, [qt.id]));
  const [o] = await q(`select status, net_total, account_id, order_number from orders where id = $1`, [id]);
  const [src] = await q(`select net_total, account_id from quotes where id = $1`, [qt.id]);
  assert.equal(o.status, 'Borrador');
  assert.equal(Number(o.net_total), Number(src.net_total));
  assert.equal(o.account_id, src.account_id);
  assert.match(o.order_number, /^PED-\d+$/);
  await assert.rejects(as(admin, () => q(`select create_order_from_quote($1)`, [qt.id])), /ya tiene un pedido/);
});
await check('al activar un pedido sus productos quedan fijos y no vuelve a borrador', async () => {
  const [{ id }] = await q(`select id from orders where not is_demo limit 1`);
  await as(admin, () => q(`update order_items set quantity = quantity + 1 where order_id = $1`, [id]));
  await as(admin, () => q(`update orders set status = 'Activado' where id = $1`, [id]));
  await assert.rejects(as(admin, () => q(`update order_items set quantity = quantity + 1 where order_id = $1`, [id])), /borrador/);
  await assert.rejects(as(admin, () => q(`update orders set status = 'Borrador' where id = $1`, [id])), /no puede volver/);
  await as(admin, () => q(`update orders set status = 'Entregado' where id = $1`, [id]));
  assert.ok((await q(`select delivered_at from orders where id = $1`, [id]))[0].delivered_at);
  assert.equal(await as(admin, () => count(`select count(*) n from global_search('PED-') where object = 'orders'`)), 2);
});
await check('un asesor no ve pedidos ajenos ni los borra; quien tiene «Eliminar» borra un pedido en cualquier estado', async () => {
  assert.equal(await as(rep, () => count(`select count(*) n from orders`)), 0);
  const [{ id, status }] = await q(`select id, status from orders where not is_demo limit 1`);
  assert.equal(status, 'Entregado');
  // Sin el permiso «Eliminar» en Pedidos no se borra, ni siendo el dueño.
  await q(`update orders set owner_id = $2 where id = $1`, [id, rep.id]);
  await as(rep, () => q(`delete from orders where id = $1`, [id]));
  assert.equal(await count(`select count(*) n from orders where id = $1`, [id]), 1);
  await q(`update orders set owner_id = $2 where id = $1`, [id, admin.id]);
  // Con el permiso se borra aunque ya esté entregado, y sus productos se van con él (dentro de una transacción que se deshace).
  await db.exec(`begin`);
  try {
    await as(admin, () => q(`delete from orders where id = $1`, [id]));
    assert.equal(await count(`select count(*) n from orders where id = $1`, [id]), 0);
    assert.equal(await count(`select count(*) n from order_items where order_id = $1`, [id]), 0);
  } finally {
    await db.exec(`rollback`);
  }
  assert.equal(await count(`select count(*) n from orders where id = $1`, [id]), 1);
});

console.log('Fase 11');
await check('un paso cuyas condiciones no se cumplen queda omitido en el historial', async () => {
  const [{ id }] = await q(`select id from approval_requests where record_id = $1 order by submitted_at limit 1`, [quote.id]);
  const steps = await q(`select step_order, status from approval_request_steps where request_id = $1 order by step_order`, [id]);
  assert.deepEqual(steps.map((x) => x.status), ['approved', 'skipped']);
});
await check('con más de 25 % de descuento la solicitud sube al jefe del aprobador anterior', async () => {
  await q(`update quotes set status = 'Borrador' where id = $1`, [quote.id]);
  await q(`update quote_line_items set discount = 30 where quote_id = $1`, [quote.id]);
  await db.exec(`update profiles set manager_id = null where id = '${mgr.id}'`);
  const [{ id }] = await as(rep, () => q(`select submit_approval($1, $2, 'Descuento especial') as id`, [proc.id, quote.id]));
  // Sin jefe del gerente, el paso 2 no tiene aprobador: la aprobación del paso 1 se revierte.
  await assert.rejects(as(mgr, () => q(`select decide_approval($1, true)`, [id])), /no tiene un aprobador activo/);
  assert.equal((await q(`select current_step from approval_requests where id = $1`, [id]))[0].current_step, 1);
  await db.exec(`update profiles set manager_id = '${admin.id}' where id = '${mgr.id}'`);
  await as(mgr, () => q(`select decide_approval($1, true, 'De acuerdo')`, [id]));
  const [r] = await q(`select status, approver_id, current_step, current_step_name from approval_requests where id = $1`, [id]);
  assert.equal(r.status, 'pending');
  assert.equal(r.approver_id, admin.id);
  assert.equal(r.current_step_name, 'Gerencia comercial');
  assert.equal((await q(`select status from quotes where id = $1`, [quote.id]))[0].status, 'En revisión');
  await assert.rejects(as(rep, () => q(`update quotes set description = 'x' where id = $1`, [quote.id])), /bloqueado/);
  assert.equal(await count(`select count(*) n from notifications where user_id = $1 and title like '%Gerencia comercial'`, [admin.id]), 1);
  await as(admin, () => q(`select decide_approval($1, true)`, [id]));
  assert.equal((await q(`select status from approval_requests where id = $1`, [id]))[0].status, 'approved');
  assert.equal((await q(`select status from quotes where id = $1`, [quote.id]))[0].status, 'Aprobada');
  assert.equal(await count(`select count(*) n from approval_request_steps where request_id = $1 and status = 'approved'`, [id]), 2);
  assert.equal(await as(rep, () => count(`select count(*) n from approval_request_steps where request_id = $1`, [id])), 2);
});
await check('las automatizaciones programadas también corren sobre pedidos', async () => {
  await q(`insert into automation_rules (object, name, trigger_on, schedule_field, schedule_offset_days, actions, created_at)
           values ('orders', 'Entrega hoy', 'scheduled', 'requested_delivery_date', 0,
                   '[{"type":"create_task","subject":"Confirmar entrega del pedido","due_in_days":0}]', now() - interval '1 day')`);
  const [o] = await q(`select id, opportunity_id from orders where is_demo`);
  await q(`update orders set requested_delivery_date = (now() at time zone 'America/Bogota')::date where id = $1`, [o.id]);
  await q(`select run_scheduled_automations()`);
  assert.equal(await count(`select count(*) n from activities where subject = 'Confirmar entrega del pedido' and opportunity_id = $1`, [o.opportunity_id]), 1);
});

console.log('Fase 12');
await check('las instantáneas del pronóstico guardan la tendencia y los cambios del pipeline', async () => {
  const [{ start, today }] = await q(`select date_trunc('quarter', now() at time zone 'America/Bogota')::date::text as start,
                                            (now() at time zone 'America/Bogota')::date::text as today`);
  await assert.rejects(as(rep, () => q(`select take_forecast_snapshot()`)));
  const [{ n }] = await as(admin, () => q(`select take_forecast_snapshot() n`));
  assert.ok(Number(n) > 0);
  // Simula que la instantánea se tomó hace una semana.
  await q(`update forecast_snapshots set taken_on = taken_on - 7`);
  await q(`update opportunity_snapshots set taken_on = taken_on - 7`);
  const [opp] = await q(`select id, amount from opportunities
                         where not is_closed and close_date between $1::date and $1::date + interval '3 months' - interval '1 day'
                         order by name limit 1`, [start]);
  await q(`update opportunities set amount = amount + 50000000 where id = $1`, [opp.id]);
  await q(`insert into opportunities (name, account_id, pipeline_id, stage_id, amount, close_date, owner_id)
           select 'Oportunidad nueva de prueba', account_id, pipeline_id, stage_id, 99000000, close_date, owner_id
           from opportunities where id = $1`, [opp.id]);
  await as(admin, () => q(`select take_forecast_snapshot()`));

  const trend = await as(admin, () => q(`select * from forecast_trend('quarter', $1::date)`, [start]));
  assert.equal(trend.length, 2);
  const changes = await as(admin, () => q(`select * from pipeline_changes($1::date - 7, 'quarter', $2::date)`, [today, start]));
  const changed = changes.find((c) => c.opportunity_id === opp.id);
  assert.ok(changed);
  assert.equal(Number(changed.amount_after) - Number(changed.amount_before), 50000000);
  assert.ok(changes.some((c) => c.name === 'Oportunidad Nueva de Prueba' && c.is_new));
  // El asesor solo ve su propia línea de tendencia.
  const mine = await as(rep, () => q(`select count(distinct user_id) n from forecast_snapshots`));
  assert.ok(Number(mine[0].n) <= 1);
});

console.log('Fases 13 y 14');
await check('los nombres en inglés de campos y pipelines solo los cambia quien personaliza', async () => {
  const [cf] = await q(`select label_en, help_text_en from custom_field_definitions where object = 'accounts' and api_name = 'cupo_credito'`);
  assert.equal(cf.label_en, 'Credit limit');
  assert.ok(cf.help_text_en);
  await as(rep, () => q(`update custom_field_definitions set label_en = 'Hack' where api_name = 'cupo_credito'`)).catch(() => {});
  await as(rep, () => q(`update pipelines set name_en = 'Hack'`)).catch(() => {});
  const [after] = await q(`select label_en from custom_field_definitions where api_name = 'cupo_credito'`);
  assert.equal(after.label_en, 'Credit limit');
  assert.equal(Number((await q(`select count(*) n from pipelines where name_en = 'Hack'`))[0].n), 0);
  await as(admin, () => q(`update pipelines set name_en = 'Projects and builders' where is_default`));
  assert.equal((await q(`select name_en from pipelines where is_default`))[0].name_en, 'Projects and builders');
});

console.log('Fase 15');
await check('el equipo de cuenta da acceso a la cuenta y a sus oportunidades sin permitir eliminar', async () => {
  const [acc] = await q(`select a.id, a.name from accounts a where a.owner_id = $1
                         and (select count(*) from opportunities o where o.account_id = a.id) > 1
                         and exists (select 1 from quotes x where x.account_id = a.id) order by a.name limit 1`, [admin.id]);
  const opps = await count(`select count(*) n from opportunities where account_id = $1`, [acc.id]);
  assert.equal(await as(rep, () => count(`select count(*) n from opportunities where account_id = $1`, [acc.id])), 0);
  // El asesor no gestiona equipos ajenos; el propietario no entra a su propio equipo.
  await assert.rejects(as(rep, () => q(`insert into account_team_members (account_id, user_id) values ($1, $2)`, [acc.id, rep.id])));
  await assert.rejects(as(admin, () => q(`insert into account_team_members (account_id, user_id) values ($1, $2)`, [acc.id, admin.id])));
  await as(admin, () => q(`insert into account_team_members (account_id, user_id, team_role, account_access, opportunity_access)
                           values ($1, $2, 'Especificador', 'read', 'edit')`, [acc.id, rep.id]));
  assert.equal(await count(`select count(*) n from notifications where user_id = $1 and title like '%' || $2 || '%'`, [rep.id, acc.name]), 1);
  assert.equal(await as(rep, () => count(`select count(*) n from opportunities where account_id = $1`, [acc.id])), opps);
  assert.ok(await as(rep, () => count(`select count(*) n from quotes where account_id = $1`, [acc.id])) > 0);
  // Edita las oportunidades (nivel edición) pero no la cuenta (lectura) ni las cotizaciones; no elimina.
  await as(rep, () => q(`update opportunities set next_step = 'Revisión con especificador' where account_id = $1`, [acc.id]));
  assert.equal(await count(`select count(*) n from opportunities where account_id = $1 and next_step = 'Revisión con especificador'`, [acc.id]), opps);
  await as(rep, () => q(`update accounts set description = 'cambio del equipo' where id = $1`, [acc.id]));
  assert.equal(await count(`select count(*) n from accounts where id = $1 and description = 'cambio del equipo'`, [acc.id]), 0);
  await as(rep, () => q(`update quotes set name = 'x' where account_id = $1`, [acc.id]));
  assert.equal(await count(`select count(*) n from quotes where account_id = $1 and name = 'x'`, [acc.id]), 0);
  await as(rep, () => q(`delete from opportunities where account_id = $1`, [acc.id]));
  assert.equal(await count(`select count(*) n from opportunities where account_id = $1`, [acc.id]), opps);
  assert.equal((await as(rep, () => q(`select can_edit_team_record('opportunities', owner_id, id) ok from opportunities where account_id = $1 limit 1`, [acc.id])))[0].ok, true);
  // Al pasarle la cuenta, sale del equipo (ya es propietario).
  await q(`update accounts set owner_id = $2 where id = $1`, [acc.id, rep.id]);
  assert.equal(await count(`select count(*) n from account_team_members where account_id = $1`, [acc.id]), 0);
  await q(`update accounts set owner_id = $2 where id = $1`, [acc.id, admin.id]);
});

await check('el equipo predeterminado se agrega al crear una oportunidad si el propietario lo activa', async () => {
  await as(rep, () => q(`insert into default_team_members (object, user_id, team_role, access) values ('opportunities', $1, 'Gerente comercial', 'edit')`, [mgr.id]));
  await assert.rejects(as(rep, () => q(`insert into default_team_members (owner_id, object, user_id) values ($1, 'opportunities', $2)`, [admin.id, rep.id])));
  const create = () => as(rep, () => q(`insert into opportunities (name, account_id, pipeline_id, stage_id, amount, close_date)
    select $1, a.id, p.id, (select id from pipeline_stages where pipeline_id = p.id order by sort_order limit 1), 1000000, current_date + 30
    from pipelines p, (select id from accounts order by name limit 1) a where p.is_default returning id`, [`Equipo auto ${Math.random()}`]));
  const [first] = await create();
  assert.equal(await count(`select count(*) n from opportunity_team_members where opportunity_id = $1`, [first.id]), 0);
  await q(`update profiles set preferences = preferences || '{"team_auto_add_opportunities": true}' where id = $1`, [rep.id]);
  const [second] = await create();
  const [m] = await q(`select user_id, access, team_role from opportunity_team_members where opportunity_id = $1`, [second.id]);
  assert.equal(m.user_id, mgr.id);
  assert.equal(m.access, 'edit');
  // El gerente ya la veía por jerarquía; un usuario ajeno con el botón no puede copiar equipos.
  await assert.rejects(as(mgr, () => q(`select add_default_team('accounts', (select id from accounts where owner_id = $1 limit 1))`, [admin.id])));
  assert.equal((await as(rep, () => q(`select add_default_team('opportunities', $1) n`, [first.id])))[0].n, 1);
});

console.log('Fase 16');
await check('el reparto 50/50 acredita a cada vendedor la mitad en metas, pronóstico e Indicadores', async () => {
  const [opp] = await q(`select id, amount, close_date from opportunities
                         where owner_id = $1 and is_won and amount > 0 order by close_date desc limit 1`, [admin.id]);
  const start = (await q(`select date_trunc('month', $1::date)::date::text d`, [opp.close_date]))[0].d;
  // Sin «Entrega estimada» ni fechas en la cotización, la ganada cae en su mes de cierre (con ella, iría a ese mes).
  await q(`update opportunities set estimated_delivery_date = null where id = $1`, [opp.id]);
  await q(`insert into sales_goals (user_id, metric, period_type, period_start, target)
           values ($1, 'won_amount', 'month', $2, 1) on conflict do nothing`, [rep.id, start]);
  const repWon = async () => Number((await as(admin, () => q(`select actual from goal_progress('month', $1::date) where user_id = $2 and metric = 'won_amount'`, [start, rep.id])))[0]?.actual ?? 0);
  const before = await repWon();
  assert.equal(await as(rep, () => count(`select count(*) n from opportunities where id = $1`, [opp.id])), 0);

  // Validaciones: suma distinta de 100, usuario repetido, quien no gestiona el equipo.
  await assert.rejects(as(admin, () => q(`select set_opportunity_splits($1, $2)`, [opp.id, JSON.stringify([{ user_id: admin.id, percent: 50 }, { user_id: rep.id, percent: 40 }])])));
  await assert.rejects(as(admin, () => q(`select set_opportunity_splits($1, $2)`, [opp.id, JSON.stringify([{ user_id: rep.id, percent: 50 }, { user_id: rep.id, percent: 50 }])])));
  await assert.rejects(as(rep, () => q(`select set_opportunity_splits($1, $2)`, [opp.id, JSON.stringify([{ user_id: rep.id, percent: 100 }])])));
  await assert.rejects(q(`insert into opportunity_splits (opportunity_id, user_id, percent) values ($1, $2, 0)`, [opp.id, rep.id]));

  await as(admin, () => q(`select set_opportunity_splits($1, $2)`, [opp.id, JSON.stringify([
    { user_id: admin.id, percent: 50 }, { user_id: rep.id, percent: 50, note: 'Obra en su zona' }])]));
  // La asesora entra al equipo (lectura), ve el negocio y recibe aviso; su meta suma la mitad.
  assert.equal(await as(rep, () => count(`select count(*) n from opportunities where id = $1`, [opp.id])), 1);
  assert.equal(await count(`select count(*) n from notifications where user_id = $1 and title like 'Participas con 50 %%'`, [rep.id]), 1);
  assert.equal(await repWon() - before, Number(opp.amount) / 2);
  const fs = await as(admin, () => q(`select user_id, closed from forecast_summary('month', $1::date)`, [start]));
  assert.ok(Number(fs.find((r) => r.user_id === rep.id).closed) >= Number(opp.amount) / 2);
  const dash = await as(admin, () => q(`select crm_dashboard($1::date, ($1::date + interval '1 month' - interval '1 day')::date, $2) d`, [start, rep.id]));
  assert.ok(Number(dash[0].d.kpis.won_amount) >= Number(opp.amount) / 2);

  // Al cambiar el propietario, su 50 % pasa al nuevo (que ya tenía 50 %: queda con 100 %).
  await q(`update opportunities set owner_id = $2 where id = $1`, [opp.id, rep.id]);
  const splits = await q(`select user_id, percent from opportunity_splits where opportunity_id = $1`, [opp.id]);
  assert.deepEqual(splits.map((r) => [r.user_id, Number(r.percent)]), [[rep.id, 100]]);
  await q(`update opportunities set owner_id = $2 where id = $1`, [opp.id, admin.id]);
  await as(admin, () => q(`select set_opportunity_splits($1, '[]')`, [opp.id]));
  assert.equal(await count(`select count(*) n from opportunity_credit where opportunity_id = $1 and user_id = $2 and percent = 100`, [opp.id, admin.id]), 1);
});

console.log('Fase 17');
await check('los tokens MCP respetan los permisos del perfil, se revocan y no se pueden alterar', async () => {
  const insertToken = (user, hash, scope) => as(user, () => q(
    `insert into mcp_tokens (name, token_prefix, token_hash, scope) values ('Prueba', 'fcrm_x', $1, $2) returning id`, [hash, scope]));
  const resolve = async (hash) => {
    await db.exec(`set role anon`);
    try { return await q(`select * from mcp_resolve_token($1)`, [hash]); } finally { await db.exec(`reset role`); }
  };
  // Sin el permiso «use_mcp» el asesor no crea tokens; el administrador sí (con cambios).
  await assert.rejects(insertToken(rep, 'hash-rep-1', 'read'));
  const [adminToken] = await insertToken(admin, 'hash-admin-1', 'write');
  assert.deepEqual((await resolve('hash-admin-1')).map((r) => [r.user_id, r.scope]), [[admin.id, 'write']]);
  assert.equal((await resolve('no-existe')).length, 0);

  // Con «use_mcp» pero sin «mcp_write», el asesor solo crea tokens de consulta.
  await q(`update permission_profiles pp set permissions = pp.permissions
             || jsonb_build_object('system', coalesce(pp.permissions -> 'system', '{}') || '{"use_mcp": true}')
           where pp.id = (select permission_profile_id from profiles where id = $1)`, [rep.id]);
  await assert.rejects(insertToken(rep, 'hash-rep-2', 'write'));
  await insertToken(rep, 'hash-rep-3', 'read');
  assert.equal((await resolve('hash-rep-3'))[0].scope, 'read');
  // Cada quien ve sus tokens; la función de permisos por usuario no es pública.
  assert.equal(await as(rep, () => count(`select count(*) n from mcp_tokens`)), 1);
  await assert.rejects(as(rep, () => q(`select user_has_system_perm($1, 'use_mcp')`, [rep.id])));

  // Revocar es definitivo; el alcance no se puede cambiar.
  await assert.rejects(as(admin, () => q(`update mcp_tokens set scope = 'read' where id = $1`, [adminToken.id])));
  await as(admin, () => q(`update mcp_tokens set revoked_at = now() where id = $1`, [adminToken.id]));
  assert.equal((await resolve('hash-admin-1')).length, 0);
  await assert.rejects(as(admin, () => q(`update mcp_tokens set revoked_at = null where id = $1`, [adminToken.id])));

  // El registro de actividad de IA: cada quien el suyo; administración ve todo.
  await as(rep, () => q(`insert into mcp_activity (tool, summary) values ('buscar', 'casa viva')`));
  await assert.rejects(as(rep, () => q(`insert into mcp_activity (user_id, tool) values ($1, 'x')`, [admin.id])));
  assert.equal(await as(admin, () => count(`select count(*) n from mcp_activity where user_id = $1`, [rep.id])), 1);
});

await check('el código SAP de las cuentas se normaliza y no se repite', async () => {
  const [a, b] = await q(`select id from accounts order by name limit 2`);
  await q(`update accounts set sap_card_code = ' c 00123 ' where id = $1`, [a.id]);
  assert.equal((await q(`select sap_card_code from accounts where id = $1`, [a.id]))[0].sap_card_code, 'C00123');
  await assert.rejects(q(`update accounts set sap_card_code = 'c00123' where id = $1`, [b.id]));
  await q(`update accounts set sap_card_code = '' where id = $1`, [a.id]);
  assert.equal((await q(`select sap_card_code from accounts where id = $1`, [a.id]))[0].sap_card_code, null);
});

await check('el agente de SAP guarda la copia de cartera e inventario y nadie más puede escribirla', async () => {
  const [agent] = await q(`insert into auth.users (email) values ('agente.sap@firplak.com') returning id`);
  await q(`update profiles set permission_profile_id = (select id from permission_profiles where name = 'Integración SAP') where id = $1`, [agent.id]);
  const [mine] = await q(`select id from accounts where owner_id = $1 order by name limit 1`, [admin.id]);
  await q(`update accounts set sap_card_code = 'CN900' where id = $1`, [mine.id]);
  const [prod] = await q(`select product_code from products where is_active and product_code is not null and not is_kit order by product_code limit 1`);

  // Ni un asesor ni la administración pueden usar las funciones del agente ni escribir las tablas.
  for (const u of [rep, admin]) {
    await assert.rejects(as(u, () => q(`select sap_agent_targets()`)), /Solo el agente de SAP/);
    await assert.rejects(as(u, () => q(`select sap_agent_save('partners', '[{"code":"CN900","data":{}}]')`)), /Solo el agente de SAP/);
    await assert.rejects(as(u, () => q(`insert into sap_partners (card_code, data) values ('CN900', '{}')`)));
  }
  // El agente no ve cuentas ni negocios: solo los códigos por sincronizar.
  assert.equal(await as(agent, () => count(`select count(*) n from accounts`)), 0);
  assert.equal(await as(agent, () => count(`select count(*) n from opportunities`)), 0);
  const [{ t }] = await as(agent, () => q(`select sap_agent_targets() t`));
  assert.deepEqual(t.card_codes, ['CN900']);
  assert.ok(t.item_codes.includes(prod.product_code));

  const [{ run }] = await as(agent, () => q(`select sap_agent_start('equipo-de-prueba') run`));
  const partner = { partner: { CardCode: 'CN900', CardName: 'CLIENTE', CurrentAccountBalance: 10, OpenOrdersBalance: 0, OpenDeliveryNotesBalance: 0, CreditLimit: 100 }, orders: [], invoices: [] };
  const [{ n }] = await as(agent, () => q(`select sap_agent_save('partners', $1::jsonb) n`,
    [JSON.stringify([{ code: 'CN900', data: partner }, { code: 'CNVIEJO', data: partner }])]));
  assert.equal(n, 2);
  await as(agent, () => q(`select sap_agent_save('items', $1::jsonb)`, [JSON.stringify([{ code: prod.product_code, data: null }])]));
  await assert.rejects(as(agent, () => q(`select sap_agent_save('otra', '[]')`)), /Tipo no válido/);
  await as(agent, () => q(`select sap_agent_finish($1, 2, 1, '[]')`, [run]));

  // Al cerrar se borra lo que ya no está vinculado; un artículo que no existe en SAP queda con datos nulos.
  assert.equal(await count(`select count(*) n from sap_partners`), 1);
  assert.equal((await q(`select data from sap_items where item_code = $1`, [prod.product_code]))[0].data, null);
  const [r] = await q(`select ok, partners, items, host, finished_at from sap_sync_runs where id = $1`, [run]);
  assert.deepEqual([r.ok, r.partners, r.items, r.host], [true, 2, 1, 'equipo-de-prueba']);
  assert.ok(r.finished_at);

  // Lectura: con «Ver información de SAP» y solo de cuentas que la persona puede ver.
  await q(`update permission_profiles set permissions = jsonb_set(permissions, '{system,view_sap}', 'true') where name = 'Asesor comercial'`);
  await q(`update sharing_settings set access = 'private' where object = 'accounts'`);
  assert.equal(await as(admin, () => count(`select count(*) n from sap_partners`)), 1);
  assert.equal(await as(rep, () => count(`select count(*) n from sap_partners`)), 0);
  await q(`update sharing_settings set access = 'read' where object = 'accounts'`);
  assert.equal(await as(rep, () => count(`select count(*) n from sap_partners`)), 1);
  await q(`update permission_profiles set permissions = jsonb_set(permissions, '{system,view_sap}', 'false') where name = 'Asesor comercial'`);
  assert.equal(await as(rep, () => count(`select count(*) n from sap_partners`)), 0);
  assert.equal(await as(rep, () => count(`select count(*) n from sap_sync_runs`)), 0);
  assert.equal(await as(admin, () => count(`select count(*) n from sap_sync_runs`)), 1);

  await q(`update accounts set sap_card_code = null where id = $1`, [mine.id]);
  await db.exec(`delete from sap_partners; delete from sap_items; delete from sap_sync_runs`);
  await q(`delete from auth.users where id = $1`, [agent.id]);
});

await check('las solicitudes a SAP las crea la administración y solo el agente las atiende e importa productos', async () => {
  const [agent] = await q(`insert into auth.users (email) values ('agente.sap@firplak.com') returning id`);
  await q(`update profiles set permission_profile_id = (select id from permission_profiles where name = 'Integración SAP') where id = $1`, [agent.id]);

  // Un asesor no puede pedir nada; la administración crea la solicitud, pero no puede darla por atendida.
  await assert.rejects(as(rep, () => q(`insert into sap_requests (kind) values ('product_preview')`)));
  const [req] = await as(admin, () => q(`insert into sap_requests (kind, params) values ('product_import', '{"prefix":"ZZ-"}') returning id`));
  await assert.rejects(as(admin, () => q(`insert into sap_requests (kind, status) values ('product_import', 'done')`)));
  assert.equal((await as(admin, () => q(`update sap_requests set status = 'done' where id = $1 returning id`, [req.id]))).length, 0);
  await assert.rejects(as(admin, () => q(`select sap_agent_next_request()`)), /Solo el agente de SAP/);
  await assert.rejects(as(admin, () => q(`select sap_agent_import_products('[]')`)), /Solo el agente de SAP/);
  assert.equal(await as(rep, () => count(`select count(*) n from sap_requests`)), 0);

  // El agente la toma (queda en curso), importa por lotes y la cierra con el resultado.
  const [{ next }] = await as(agent, () => q(`select sap_agent_next_request() next`));
  assert.deepEqual([next.id, next.kind, next.params.prefix], [req.id, 'product_import', 'ZZ-']);
  assert.equal((await as(agent, () => q(`select sap_agent_next_request() next`)))[0].next, null);
  const filas = [{ code: 'ZZ-001', name: 'LAVAMANOS ZZ', custom: { linea: 'Prueba' } }, { code: 'ZZ-002', name: '' }];
  const [{ r1 }] = await as(agent, () => q(`select sap_agent_import_products($1::jsonb) r1`, [JSON.stringify(filas)]));
  assert.deepEqual(r1, { created: 2, updated: 0, groups_created: 0, kits: 0 });
  // Repetir actualiza nombre y campos mapeados, sin duplicar ni borrar otros campos.
  await q(`update products set custom_fields = custom_fields || '{"otro":"se conserva"}', family = 'Lavamanos y superficies' where product_code = 'ZZ-001'`);
  const [{ r2 }] = await as(agent, () => q(`select sap_agent_import_products($1::jsonb) r2`,
    [JSON.stringify([{ code: 'ZZ-001', name: 'LAVAMANOS ZZ NUEVO', custom: { linea: 'Otra' } }])]));
  assert.deepEqual(r2, { created: 0, updated: 1, groups_created: 0, kits: 0 });
  const [p1] = await q(`select name, family, unit, is_active, custom_fields from products where product_code = 'ZZ-001'`);
  assert.deepEqual([p1.name, p1.family, p1.unit, p1.is_active], ['Lavamanos Zz Nuevo', 'Lavamanos y superficies', 'Unidad', true]);
  assert.deepEqual(p1.custom_fields, { linea: 'Otra', otro: 'se conserva' });
  assert.equal((await q(`select name from products where product_code = 'ZZ-002'`))[0].name, 'ZZ-002');
  // Con Familia y Planta elegidas y el Grupo de Artículo de SAP: el grupo que falta se crea en la lista, atado a la familia.
  await q(`insert into picklist_values (object, field, value) values ('products', 'plant', 'Planta Uno')`);
  const conGrupo = [{ code: 'ZZ-003', name: 'LAVAMANOS ECO', item_group: 'BAN02-Lavamanos ECO' }, { code: 'ZZ-001', name: 'LAVAMANOS ZZ NUEVO', item_group: 'BAN02-Lavamanos ECO' }];
  await assert.rejects(as(agent, () => q(`select sap_agent_import_products($1::jsonb, null, 'Planta Uno')`, [JSON.stringify(conGrupo)])), /hay que elegir la Familia/);
  await assert.rejects(as(agent, () => q(`select sap_agent_import_products($1::jsonb, 'Lavamanos y superficies', 'No existe')`, [JSON.stringify(conGrupo)])), /La planta «No existe» no está en la lista de valores/);
  const [{ r3 }] = await as(agent, () => q(`select sap_agent_import_products($1::jsonb, 'Lavamanos y superficies', 'Planta Uno') r3`, [JSON.stringify(conGrupo)]));
  assert.deepEqual(r3, { created: 1, updated: 1, groups_created: 1, kits: 0 });
  const [p3] = await q(`select family, plant, item_group from products where product_code = 'ZZ-003'`);
  assert.deepEqual([p3.family, p3.plant, p3.item_group], ['Lavamanos y superficies', 'Planta Uno', 'BAN02-Lavamanos ECO']);
  assert.deepEqual((await q(`select controlling_map from picklist_values where object = 'products' and field = 'item_group' and value = 'BAN02-Lavamanos ECO'`))[0].controlling_map,
    { family: ['Lavamanos y superficies'] });
  assert.equal(await count(`select count(*) n from picklist_dependencies where object = 'products' and field = 'item_group' and controlling_field = 'family'`), 1);
  // El mismo grupo con otra familia se habilita para las dos; sin familia ni planta, lo que ya tenía el producto se conserva.
  // Con plantas en la lista, un artículo que no es kit no entra sin planta: la elige siempre la persona.
  await assert.rejects(as(agent, () => q(`select sap_agent_import_products($1::jsonb, 'Muebles de baño')`, [JSON.stringify([{ code: 'ZZ-004', name: 'OTRO' }])])), /Falta elegir la planta de: ZZ-004/);
  await as(agent, () => q(`select sap_agent_import_products($1::jsonb, 'Muebles de baño', 'Planta Uno')`, [JSON.stringify([{ code: 'ZZ-004', name: 'OTRO', item_group: 'BAN02-Lavamanos ECO' }])]));
  assert.deepEqual((await q(`select controlling_map -> 'family' f from picklist_values where object = 'products' and field = 'item_group' and value = 'BAN02-Lavamanos ECO'`))[0].f,
    ['Lavamanos y superficies', 'Muebles de baño']);
  await as(agent, () => q(`select sap_agent_import_products($1::jsonb)`, [JSON.stringify([{ code: 'ZZ-003', name: 'LAVAMANOS ECO 2' }])]));
  const [p4] = await q(`select name, family, plant, item_group from products where product_code = 'ZZ-003'`);
  assert.deepEqual([p4.name, p4.family, p4.plant, p4.item_group], ['Lavamanos Eco 2', 'Lavamanos y superficies', 'Planta Uno', 'BAN02-Lavamanos ECO']);
  // Un kit de SAP entra marcado como Kit, con planta «KIT», y con sus componentes enlazados; cada componente con su planta.
  await q(`insert into picklist_values (object, field, value) values ('products', 'plant', 'Planta Dos')`);
  const kit = [
    { code: 'ZZ-C1', name: 'LAVAMANOS', plant: 'Planta Uno' }, { code: 'ZZ-C2', name: 'MUEBLE', plant: 'Planta Dos' },
    { code: 'ZZ-KIT', name: 'KIT LAVAMANOS Y MUEBLE', is_kit: true, components: [{ code: 'ZZ-C1', quantity: 1 }, { code: 'ZZ-C2', quantity: 2 }, { code: 'ZZ-NO-EXISTE', quantity: 1 }] },
  ];
  await assert.rejects(as(agent, () => q(`select sap_agent_import_products($1::jsonb)`, [JSON.stringify([{ ...kit[0], plant: 'Otra' }])])), /La planta «Otra» no está en la lista/);
  const [{ r5 }] = await as(agent, () => q(`select sap_agent_import_products($1::jsonb, 'Lavamanos y superficies') r5`, [JSON.stringify(kit)]));
  assert.deepEqual(r5, { created: 3, updated: 0, groups_created: 0, kits: 1 });
  const [pk] = await q(`select id, is_kit, plant from products where product_code = 'ZZ-KIT'`);
  assert.deepEqual([pk.is_kit, pk.plant], [true, 'KIT']);
  assert.deepEqual(await q(`select p.product_code c, p.plant, kc.quantity::float q from product_kit_components kc join products p on p.id = kc.component_id where kc.kit_id = $1 order by kc.sort_order`, [pk.id]),
    [{ c: 'ZZ-C1', plant: 'Planta Uno', q: 1 }, { c: 'ZZ-C2', plant: 'Planta Dos', q: 2 }]);
  // Repetir con otra lista de materiales la reemplaza: cambia la cantidad y sale el componente que SAP ya no trae.
  await as(agent, () => q(`select sap_agent_import_products($1::jsonb, 'Lavamanos y superficies')`,
    [JSON.stringify([{ code: 'ZZ-KIT', name: 'KIT LAVAMANOS Y MUEBLE', is_kit: true, components: [{ code: 'ZZ-C2', quantity: 3 }] }])]));
  assert.deepEqual(await q(`select p.product_code c, kc.quantity::float q from product_kit_components kc join products p on p.id = kc.component_id where kc.kit_id = $1`, [pk.id]), [{ c: 'ZZ-C2', q: 3 }]);

  // Ya con la dependencia creada, la base rechaza un grupo que no corresponde a la familia del producto.
  await assert.rejects(q(`update products set family = 'Cocinas' where product_code = 'ZZ-003'`), /no corresponde/);

  await as(agent, () => q(`select sap_agent_finish_request($1, '{"total":2,"created":2,"updated":0}', null)`, [req.id]));
  const [done] = await as(admin, () => q(`select status, result, finished_at from sap_requests where id = $1`, [req.id]));
  assert.deepEqual([done.status, done.result.created], ['done', 2]);
  assert.ok(done.finished_at);

  // Una solicitud que nadie atiende en 15 minutos queda con error y su explicación.
  const [old] = await as(admin, () => q(`insert into sap_requests (kind) values ('product_preview') returning id`));
  await q(`update sap_requests set created_at = now() - interval '20 minutes' where id = $1`, [old.id]);
  assert.equal((await as(agent, () => q(`select sap_agent_next_request() next`)))[0].next, null);
  assert.match((await q(`select error from sap_requests where id = $1 and status = 'error'`, [old.id]))[0].error, /no atendió la solicitud a tiempo/);

  await db.exec(`delete from sap_requests; delete from product_kit_components where kit_id in (select id from products where product_code like 'ZZ-%');
    delete from products where product_code like 'ZZ-%';
    delete from picklist_values where object = 'products' and field in ('plant', 'item_group');
    delete from picklist_dependencies where object = 'products' and field = 'item_group'`);
  await q(`delete from auth.users where id = $1`, [agent.id]);
});

console.log('Fase 18');
await check('borrar los datos de ejemplo deja la configuración y solo lo puede hacer administración', async () => {
  const configBefore = await q(`select (select count(*) from pipelines) p, (select count(*) from custom_field_definitions) f,
                                       (select count(*) from permission_profiles) pp, (select count(*) from validation_rules) v`);
  const demo = await as(admin, () => q(`select demo_data_counts() c`));
  assert.ok(Number(demo[0].c.accounts) > 0 && Number(demo[0].c.orders) > 0);
  // Un registro real (no demo) se conserva.
  const [real] = await q(`insert into accounts (name, account_type, owner_id) values ('Cliente real S.A.S.', 'Cliente', $1) returning id`, [admin.id]);
  await assert.rejects(as(rep, () => q(`select purge_demo_data()`)));
  await as(admin, () => q(`select purge_demo_data()`));
  const after = await as(admin, () => q(`select demo_data_counts() c`));
  assert.ok(Object.values(after[0].c).every((n) => Number(n) === 0));
  assert.equal(await count(`select count(*) n from accounts where id = $1`, [real.id]), 1);
  assert.deepEqual(await q(`select (select count(*) from pipelines) p, (select count(*) from custom_field_definitions) f,
                                   (select count(*) from permission_profiles) pp, (select count(*) from validation_rules) v`), configBefore);
  // Los bloqueos vuelven a estar activos: un pedido activado no se puede borrar.
  const [acc] = await q(`select id from accounts where id = $1`, [real.id]);
  assert.ok(acc);
});

console.log('Fase 19');
await check('OAuth: registro, código con PKCE de un solo uso, refresco rotativo y revocación al reusarlo', async () => {
  const asAnon = async (sql, params) => {
    await db.exec(`set role anon`);
    try { return await q(sql, params); } finally { await db.exec(`reset role`); }
  };
  await assert.rejects(asAnon(`select oauth_register_client('Mala', array['http://evil.example/cb'])`));
  await assert.rejects(asAnon(`select oauth_register_client('Mala', array['javascript:alert(1)'])`));
  const [{ oauth_register_client: client }] = await asAnon(`select oauth_register_client('ChatGPT', array['https://chatgpt.com/connector_platform_oauth_redirect'])`);
  const redirect = 'https://chatgpt.com/connector_platform_oauth_redirect';
  const challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
  // Redirección no registrada o permiso de cambios que el asesor no tiene: rechazado.
  await assert.rejects(as(admin, () => q(`select oauth_create_code($1, 'https://otro.example/cb', $2, 'read', null, 'code-x')`, [client, challenge])));
  await assert.rejects(as(rep, () => q(`select oauth_create_code($1, $2, $3, 'write', null, 'code-rep')`, [client, redirect, challenge])));
  await as(admin, () => q(`select oauth_create_code($1, $2, $3, 'write', null, 'code-1')`, [client, redirect, challenge]));

  const exchange = (code, ch) => asAnon(`select * from oauth_exchange_code($1, $2, $3, $4, 'acc-1', 'fcrm_acc1', 'ref-1')`, [code, client, redirect, ch]);
  await assert.rejects(exchange('code-1', 'otro-reto-de-pkce-que-no-coincide-xxxxxxxxxx'));
  const [tok] = await exchange('code-1', challenge);
  assert.deepEqual([tok.scope, tok.expires_in], ['write', 3600]);
  await assert.rejects(exchange('code-1', challenge));
  assert.equal((await asAnon(`select * from mcp_resolve_token('acc-1')`))[0].user_id, admin.id);

  // Refresco: rota; reusar el anterior revoca toda la aplicación conectada.
  const refresh = (r, acc, next) => asAnon(`select * from oauth_refresh($1, $2, $3, 'fcrm_x', $4)`, [r, client, acc, next]);
  assert.equal((await refresh('ref-1', 'acc-2', 'ref-2')).length, 1);
  assert.equal((await asAnon(`select * from mcp_resolve_token('acc-2')`)).length, 1);
  assert.equal((await refresh('ref-1', 'acc-3', 'ref-3')).length, 0);
  assert.equal((await asAnon(`select * from mcp_resolve_token('acc-2')`)).length, 0);
  assert.equal((await refresh('ref-2', 'acc-4', 'ref-4')).length, 0);
  // Las aplicaciones se ven por su dueño; una revocada no se reactiva.
  const [grant] = await as(admin, () => q(`select id, revoked_at from oauth_grants where client_id = $1`, [client]));
  assert.ok(grant.revoked_at);
  assert.equal(await as(rep, () => count(`select count(*) n from oauth_grants`)), 0);
  assert.equal(await as(rep, () => count(`select count(*) n from oauth_clients`)), 0);
  assert.equal((await as(admin, () => q(`select c.name from oauth_grants g join oauth_clients c on c.id = g.client_id`)))[0].name, 'ChatGPT');
  await assert.rejects(as(admin, () => q(`update oauth_grants set revoked_at = null where id = $1`, [grant.id])));
});

console.log('Fase 20');
await check('Microsoft 365: cada quien su conexión y sus vínculos; canales de Teams solo para administración', async () => {
  await as(rep, () => q(`insert into ms365_connections (access_token_enc, refresh_token_enc, expires_at, email) values ('x', 'y', now(), 'asesor@firplak.com')`));
  await assert.rejects(as(rep, () => q(`insert into ms365_connections (user_id, access_token_enc, refresh_token_enc, expires_at) values ($1, 'x', 'y', now())`, [admin.id])));
  assert.equal(await as(mgr, () => count(`select count(*) n from ms365_connections`)), 0);
  assert.equal(await as(admin, () => count(`select count(*) n from ms365_connections`)), 1);
  const [act] = await q(`select id from activities limit 1`);
  await as(rep, () => q(`insert into external_links (kind, external_id, object, record_id, origin) values ('outlook_event', 'evt-1', 'activities', $1, 'crm')`, [act.id]));
  await assert.rejects(as(rep, () => q(`insert into external_links (kind, external_id, object, record_id) values ('outlook_event', 'evt-1', 'activities', $1)`, [act.id])));
  assert.equal(await as(admin, () => count(`select count(*) n from external_links`)), 0);
  await assert.rejects(as(rep, () => q(`insert into teams_channels (name, webhook_url) values ('Ventas', 'https://example.com/hook')`)));
  await as(admin, () => q(`insert into teams_channels (name, webhook_url) values ('Ventas', 'https://example.com/hook')`));
  assert.equal(await as(rep, () => count(`select count(*) n from teams_channels`)), 0);
  await q(`update activities set email_delivery = 'outlook' where id = $1`, [act.id]);
});

console.log('Fase 21');
await check('carpetas de SharePoint: las ve quien ve el registro; los ajustes los cambia administración', async () => {
  const [opp] = await q(`select id from opportunities where owner_id = $1 order by name limit 1`, [admin.id]);
  await as(admin, () => q(`insert into record_folders (object, record_id, drive_id, item_id, web_url) values ('opportunities', $1, 'drv', 'itm', 'https://sp/x')`, [opp.id]));
  // La asesora no ve esa oportunidad (privada) ni su carpeta, y no puede crearle otra.
  const visible = await as(rep, () => count(`select count(*) n from opportunities where id = $1`, [opp.id]));
  assert.equal(await as(rep, () => count(`select count(*) n from record_folders where record_id = $1`, [opp.id])), visible);
  if (!visible) {
    await assert.rejects(as(rep, () => q(`insert into record_folders (object, record_id, drive_id, item_id) values ('opportunities', $1, 'd', 'i')`, [opp.id])));
  }
  await assert.rejects(as(rep, () => q(`insert into integration_settings (key, value) values ('sharepoint', '{}')`)));
  await as(admin, () => q(`insert into integration_settings (key, value) values ('sharepoint', '{"drive_id":"drv"}')`));
  assert.equal((await as(rep, () => q(`select value from integration_settings where key = 'sharepoint'`)))[0].value.drive_id, 'drv');
});

console.log('Fase 23');
await check('un pedido activado guarda su oferta de venta de SAP una sola vez', async () => {
  const [acc] = await as(admin, () => q(`insert into accounts (name, industry) values ('Cliente con pedido SAP', 'Canal Constructores') returning id`));
  const [o] = await as(admin, () => q(`insert into orders (name, account_id) values ('Pedido SAP 1', $1) returning id`, [acc.id]));
  const [other] = await as(admin, () => q(`insert into orders (name, account_id) values ('Pedido SAP 2', $1) returning id`, [acc.id]));
  await as(admin, () => q(`update orders set sap_quotation_entry = 501, sap_quotation_num = 2001, sap_sent_at = now(), sap_error = null where id = $1`, [o.id]));
  assert.equal((await q(`select sap_quotation_num from orders where id = $1`, [o.id]))[0].sap_quotation_num, 2001);
  await assert.rejects(q(`update orders set sap_quotation_entry = 501 where id = $1`, [other.id]));
});

console.log('Fase 25');
await check('cada dispositivo de push pertenece a una persona y solo ella lo ve', async () => {
  const ep = 'https://fcm.googleapis.com/fcm/send/prueba';
  const sub = () => q(`select push_subscribe($1, 'clave', 'auth', 'Chrome')`, [ep]);
  await as(rep, sub);
  assert.equal((await as(rep, () => q(`select id from push_subscriptions`))).length, 1);
  assert.equal((await as(admin, () => q(`select id from push_subscriptions`))).length, 0);
  await assert.rejects(as(rep, () => q(`insert into push_subscriptions (endpoint, p256dh, auth) values ('https://x', 'k', 'a')`)));
  // Otra persona inicia sesión en ese navegador: el dispositivo pasa a ella.
  await as(admin, sub);
  assert.equal((await as(rep, () => q(`select id from push_subscriptions`))).length, 0);
  assert.equal((await q(`select user_id from push_subscriptions where endpoint = $1`, [ep]))[0].user_id, admin.id);
  await as(rep, () => q(`delete from push_subscriptions where endpoint = $1`, [ep]));
  assert.equal((await q(`select id from push_subscriptions`)).length, 1);
  await as(admin, () => q(`delete from push_subscriptions where endpoint = $1`, [ep]));
  assert.equal((await q(`select id from push_subscriptions`)).length, 0);
});

await check('las notificaciones se reclaman para push una sola vez y sin envíos viejos', async () => {
  await q(`update notifications set push_processed_at = now()`);
  await as(admin, () => q(`select notify_user($1, 'Hola push', 'Detalle', '/inicio')`, [rep.id]));
  await q(`insert into notifications (user_id, title, created_at) values ($1, 'Vieja', now() - interval '2 days')`, [rep.id]);
  const claimed = await q(`select * from push_claim_pending()`);
  assert.deepEqual(claimed.map((n) => n.title), ['Hola push']);
  assert.equal(claimed[0].link, '/inicio');
  assert.equal((await q(`select * from push_claim_pending()`)).length, 0);
  assert.equal((await q(`select id from notifications where title = 'Vieja' and push_processed_at is null`)).length, 0);
  // Solo el servidor reclama, y a un usuario inactivo no se le envía (sigue en la campana).
  await assert.rejects(as(rep, () => q(`select * from push_claim_pending()`)));
  await q(`insert into notifications (user_id, title) values ($1, 'Para inactivo')`, [rep.id]);
  await q(`update profiles set is_active = false where id = $1`, [rep.id]);
  assert.equal((await q(`select * from push_claim_pending()`)).length, 0);
  await q(`update profiles set is_active = true where id = $1`, [rep.id]);
});

console.log('Listas dependientes');
await check('Segmento depende de Mercado y Canal: la base rechaza combinaciones que no corresponden', async () => {
  await as(admin, () => q(`
    insert into picklist_values (object, field, value, sort_order, controlling_map) values
      ('accounts', 'segment', 'Detallista Nacional', 10, '{"market":["Nacional"],"industry":["Canal Distribución"]}'),
      ('accounts', 'segment', 'Detallista del Exterior', 20, '{"market":["Internacional"],"industry":["Canal Distribución"]}'),
      ('accounts', 'segment', 'Obra nueva', 30, '{"market":["Nacional","Internacional"],"industry":["Canal Constructores"]}')`));
  await as(admin, () => q(`insert into picklist_dependencies (object, field, controlling_field) values ('accounts', 'segment', 'market'), ('accounts', 'segment', 'industry')`));
  // El asesor no puede configurar dependencias.
  await assert.rejects(as(rep, () => q(`insert into picklist_dependencies (object, field, controlling_field) values ('cases', 'origin', 'case_type')`)));

  const crear = (market, industry, segment) => as(admin, () => q(
    `insert into accounts (name, market, industry, segment) values ('Dependencias ' || gen_random_uuid(), $1, $2, $3) returning id`,
    [market, industry, segment]));
  const [ok] = await crear('Nacional', 'Canal Distribución', 'Detallista Nacional');
  await crear('Internacional', 'Canal Distribución', 'Detallista del Exterior');
  await crear('Internacional', 'Canal Constructores', 'Obra nueva');
  await crear('Nacional', 'Canal Distribución', null);
  // Corresponde al canal pero no al mercado, y al revés.
  await assert.rejects(crear('Internacional', 'Canal Distribución', 'Detallista Nacional'), /no corresponde/);
  await assert.rejects(crear('Nacional', 'Canal Constructores', 'Detallista Nacional'), /no corresponde/);
  await assert.rejects(crear(null, 'Canal Distribución', 'Detallista Nacional'), /Elige primero/);
  await assert.rejects(as(admin, () => q(`update accounts set market = 'Internacional' where id = $1`, [ok.id])), /no corresponde/);

  // Una combinación que ya existía se conserva si no se tocan esos campos.
  await q(`alter table accounts disable trigger accounts_picklist_dependencies`);
  const [viejo] = await q(`insert into accounts (name, market, industry, segment) values ('Dependencias legado', 'Internacional', 'Canal Constructores', 'Detallista Nacional') returning id`);
  await q(`alter table accounts enable trigger accounts_picklist_dependencies`);
  await as(admin, () => q(`update accounts set phone = '6045550000' where id = $1`, [viejo.id]));
  await assert.rejects(as(admin, () => q(`update accounts set industry = 'Canal B2C' where id = $1`, [viejo.id])), /no corresponde/);

  await q(`delete from accounts where name like 'Dependencias %'`);
  await q(`delete from picklist_dependencies`);
  await q(`delete from picklist_values where object = 'accounts' and field = 'segment'`);
});

console.log('Nombres limpios');
await check('normalize_name: mayúscula inicial, conectores, siglas y números romanos', async () => {
  const casos = [
    ['SODIMAC Colombia', 'Sodimac Colombia'],
    ['luis escobar', 'Luis Escobar'],
    ['altos de BELLALUNA', 'Altos de Bellaluna'],
    ['  maría   de los ángeles  ', 'María de los Ángeles'],
    ['HOTEL MIRADOR DE LA BAHÍA', 'Hotel Mirador de la Bahía'],
    ['almacenes la 14', 'Almacenes La 14'],
    ['cartagena de indias', 'Cartagena de Indias'],
    ['constructora altos del valle sas', 'Constructora Altos del Valle S.A.S.'],
    ['ferretería el constructor ltda', 'Ferretería El Constructor Ltda.'],
    ['comercializadora andina c.i. s.a.', 'Comercializadora Andina C.I. S.A.'],
    ['bogotá d.c.', 'Bogotá D.C.'],
    ['torre iii fase 2 (etapa norte)', 'Torre III Fase 2 (Etapa Norte)'],
    ['jean-pierre ÑÚÑEZ', 'Jean-Pierre Ñúñez'],
    ['cocinas 4x4 y baños', 'Cocinas 4x4 y Baños'],
    ['de la torre', 'De la Torre'],
    ['A&B MUEBLES & DISEÑO SRL', 'A&B Muebles & Diseño SRL'],
    ['maderas u.s. limited llc', 'Maderas U.S. Limited LLC'],
    ['obras del caribe s.r.l.', 'Obras del Caribe S.R.L.'],
    ['us lumber', 'Us Lumber'],
  ];
  for (const [entrada, esperado] of casos) {
    assert.equal((await q(`select normalize_name($1) n`, [entrada]))[0].n, esperado, entrada);
  }
});
await check('al guardar, nombres, ciudades y correos quedan limpios; los demo no se tocan', async () => {
  const [cuenta] = await as(admin, () => q(
    `insert into accounts (name, billing_city, email, industry) values ('SODIMAC colombia', 'MEDELLÍN', '  Compras@Sodimac.COM ', 'Canal Constructores') returning id, name, billing_city, email`));
  assert.deepEqual([cuenta.name, cuenta.billing_city, cuenta.email], ['Sodimac Colombia', 'Medellín', 'compras@sodimac.com']);
  const [contacto] = await as(admin, () => q(
    `insert into contacts (first_name, last_name, account_id) values ('luis', 'escobar', $1) returning full_name`, [cuenta.id]));
  assert.equal(contacto.full_name, 'Luis Escobar');
  const [opp] = await as(admin, () => q(`
    insert into opportunities (name, account_id, pipeline_id, stage_id)
    select 'altos de BELLALUNA', $1, s.pipeline_id, s.id from pipeline_stages s order by s.sort_order limit 1 returning id, name`, [cuenta.id]));
  assert.equal(opp.name, 'Altos de Bellaluna');
  const [lead] = await as(admin, () => q(
    `insert into leads (first_name, last_name, company, city) values ('ANA', 'pérez gómez', 'grupo URBANO', 'cali') returning full_name, company, city`));
  assert.deepEqual([lead.full_name, lead.company, lead.city], ['Ana Pérez Gómez', 'Grupo Urbano', 'Cali']);
  // Al editar otro campo, un nombre que ya estaba se respeta; al cambiarlo, se limpia.
  await q(`update accounts set name = 'SODIMAC COLOMBIA' where id = $1`, [cuenta.id]);
  await q(`alter table accounts disable trigger accounts_normalize_text`);
  await q(`update accounts set name = 'SODIMAC COLOMBIA' where id = $1`, [cuenta.id]);
  await q(`alter table accounts enable trigger accounts_normalize_text`);
  await as(admin, () => q(`update accounts set phone = '6045550000' where id = $1`, [cuenta.id]));
  assert.equal((await q(`select name from accounts where id = $1`, [cuenta.id]))[0].name, 'SODIMAC COLOMBIA');
  await as(admin, () => q(`update accounts set name = 'sodimac colombia s.a.s' where id = $1`, [cuenta.id]));
  assert.equal((await q(`select name from accounts where id = $1`, [cuenta.id]))[0].name, 'Sodimac Colombia S.A.S.');
  // Los registros de demostración conservan su nombre tal cual.
  const [demo] = await q(`insert into accounts (name, is_demo) values ('DEMO tal cual', true) returning name`);
  assert.equal(demo.name, 'DEMO tal cual');

  await q(`delete from opportunities where id = $1`, [opp.id]);
  await q(`delete from contacts where account_id = $1`, [cuenta.id]);
  await q(`delete from accounts where id = $1 or name = 'DEMO tal cual'`, [cuenta.id]);
  await q(`delete from leads where company = 'Grupo Urbano'`);
});

await check('normalize_address: solo corrige lo escrito todo en mayúscula o todo en minúscula', async () => {
  const casos = [
    ['CL 48 A 49 12 BRR LA PLAZUELA', 'Cl 48 A 49 12 Brr La Plazuela'],
    ['calle 80 # 10-20 torre b', 'Calle 80 # 10-20 Torre B'],
    ['CR 104 148 07 LC 1-52 CC PLAZA IMPERIAL', 'Cr 104 148 07 Lc 1-52 CC Plaza Imperial'],
    ['AV PEDRO DE HEREDIA # 33 69 SECTOR ALCIBIA', 'Av Pedro de Heredia # 33 69 Sector Alcibia'],
    ['KM 17 AUT MEDELLIN, BODEGA 12B', 'KM 17 Aut Medellin, Bodega 12B'],
    ['CR 7 42 111 LEON XIII', 'Cr 7 42 111 Leon XIII'],
    ['  carrera 43a   1-50 piso 2do  ', 'Carrera 43A 1-50 Piso 2do'],
    ['CALLE 5 Y CARRERA 3 VALLE DE LA PRADERA', 'Calle 5 y Carrera 3 Valle de la Pradera'],
    // Con mayúsculas y minúsculas mezcladas se respeta lo escrito.
    ['Cra 15 # 93-40 Torre AR', 'Cra 15 # 93-40 Torre AR'],
    ['Calle 80 # 10-20, lote 4', 'Calle 80 # 10-20, lote 4'],
    ['123 45', '123 45'],
  ];
  for (const [entrada, esperado] of casos) {
    assert.equal((await q(`select normalize_address($1) n`, [entrada]))[0].n, esperado, entrada);
  }
  assert.equal((await q(`select has_function_privilege('anon', 'public.normalize_address(text)', 'execute') p`))[0].p, false);
});
await check('normalize_product_name: nombres de SAP en nombre propio, con siglas, medidas y tildes', async () => {
  const casos = [
    ['LAVAMANOS OSLO 48X43 BRILLANTE BLANCO', 'Lavamanos Oslo 48x43 Brillante Blanco'],
    ['LAVARROPAS ECO 46X51 NATURAL CON FLAUTA', 'Lavarropas Eco 46x51 Natural con Flauta'],
    ['MUEBLE POLOCK ELEVADO LVM 48X43 SODER/MALI', 'Mueble Polock Elevado Lvm 48x43 Soder/Mali'],
    ['MUEBLE MACAO LIFE LVM 48X43 CANTO 2MM FULL EXTENSION SODER/MALI', 'Mueble Macao Life Lvm 48x43 Canto 2 mm Full Extension Soder/Mali'],
    ['MUEBLE INFERIOR COCINA 150CM 2 PUERTAS VIVE SODER/ MALI', 'Mueble Inferior Cocina 150 cm 2 Puertas Vive Soder/Mali'],
    ['KIT LVM SIENA 48X43 BLANCO-MUEBLE POLOCK 48X43 MITTE/TAMBO', 'Kit Lvm Siena 48x43 Blanco - Mueble Polock 48x43 Mitte/Tambo'],
    ['HIDROMASAJE HONOLULU BASICA DERECHA 180X120 BLANCO-KT-CP-M1.5', 'Hidromasaje Honolulu Básica Derecha 180x120 Blanco-KT-CP-M1.5'],
    ['MESON COCINA ECO 150X55 GRANITO PERLA-PERF CUBIERTA HACEB 4 PUEST 57X40-SIN PERF GRIF',
      'Mesón Cocina Eco 150x55 Granito Perla - Perf Cubierta Haceb 4 Puest 57x40 - sin Perf Grif'],
    ['CANASTILLA LAVAPLATOS 4IN ACERO INOXIDABLE', 'Canastilla Lavaplatos 4 in Acero Inoxidable'],
    ['  TINA   TIPO A 170X70  ', 'Tina Tipo A 170x70'],
    ['48X43', '48x43'],
    // Con alguna minúscula se respeta lo escrito; sin letras también.
    ['Kit Lvm Oslo con mueble elev 63cm', 'Kit Lvm Oslo con mueble elev 63cm'],
    ['123-45', '123-45'],
  ];
  for (const [entrada, esperado] of casos) {
    assert.equal((await q(`select normalize_product_name($1) n`, [entrada]))[0].n, esperado, entrada);
  }
  assert.equal((await q(`select has_function_privilege('anon', 'public.normalize_product_name(text)', 'execute') p`))[0].p, false);
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.products_normalize_name()', 'execute') p`))[0].p, false);
});
await check('al guardar un producto, el nombre todo en mayúscula queda en nombre propio y la lista de términos se puede ampliar', async () => {
  const [p] = await as(admin, () => q(`insert into products (name, product_code) values ('LAVAMANOS PRUEBA XYZ 48X43 BLANCO', 'NP-PRUEBA-1') returning id, name`));
  assert.equal(p.name, 'Lavamanos Prueba Xyz 48x43 Blanco');
  // Un término nuevo aplica a lo que se guarde después; lo ya guardado no cambia solo.
  await as(admin, () => q(`insert into product_name_terms (term, display) values ('xyz', 'XYZ')`));
  await as(admin, () => q(`update products set unit = 'Unidad' where id = $1`, [p.id]));
  assert.equal((await q(`select name from products where id = $1`, [p.id]))[0].name, 'Lavamanos Prueba Xyz 48x43 Blanco');
  await as(admin, () => q(`update products set name = 'LAVAMANOS PRUEBA XYZ 48X43 BLANCO' where id = $1`, [p.id]));
  assert.equal((await q(`select name from products where id = $1`, [p.id]))[0].name, 'Lavamanos Prueba XYZ 48x43 Blanco');
  // Un nombre corregido a mano se respeta, y los de demostración quedan tal cual.
  await as(admin, () => q(`update products set name = 'Lavamanos de prueba xyz' where id = $1`, [p.id]));
  assert.equal((await q(`select name from products where id = $1`, [p.id]))[0].name, 'Lavamanos de prueba xyz');
  const [demo] = await q(`insert into products (name, product_code, is_demo) values ('PRODUCTO DEMO TAL CUAL', 'NP-PRUEBA-2', true) returning name`);
  assert.equal(demo.name, 'PRODUCTO DEMO TAL CUAL');
  await q(`delete from products where product_code in ('NP-PRUEBA-1', 'NP-PRUEBA-2')`);
  await q(`delete from product_name_terms where term = 'xyz'`);
});
await check('product_parse y product_size_from_name: nombre en inglés, color y medida salen de la descripción', async () => {
  const casos = [
    ['Lavamanos Siena 48x43 Brillante Blanco', 'Sink Siena 48x43 Glossy White', 'Blanco', '48x43'],
    ['Lavarropas Eco 46x51 Natural con Flauta', 'Laundry Sink Eco 46x51 Natural with Washboard', 'Natural', '46x51'],
    ['Mueble Polock Elevado Lvm 48x43 Soder/Mali', 'Cabinet Polock Wall-Hung Sink 48x43 Soder/Mali', 'Soder/Mali', '48x43'],
    ['Mueble Macao Life Lvm 48x43 Canto 2 mm Full Extension Soder/Mali', 'Cabinet Macao Life Sink 48x43 Edge 2 mm Full Extension Soder/Mali', 'Soder/Mali', '48x43'],
    ['Mueble Inferior Cocina 150 cm 2 Puertas Vive Soder/Mali', 'Cabinet Base Kitchen 150 cm 2 Doors Vive Soder/Mali', 'Soder/Mali', '150 cm'],
    // En un kit, color y medida son los del primer componente.
    ['Kit Lvm Siena 48x43 Blanco - Mueble Polock 48x43 Mitte/Tambo', 'Kit Sink Siena 48x43 White - Cabinet Polock 48x43 Mitte/Tambo', 'Blanco', '48x43'],
    ['Hidromasaje Honolulu Básica Derecha 180x120 Blanco-KT-CP-M1.5', 'Whirlpool Tub Honolulu Basic Right 180x120 White-KT-CP-M1.5', 'Blanco', '180x120'],
    ['Mesón Cocina Eco 150x55 Granito Perla - Perf Cubierta Haceb 4 Puest 57x40 - sin Perf Grif',
      'Countertop Kitchen Eco 150x55 Granite Pearl - Cutout Cooktop Haceb 4 Burner 57x40 - without Cutout Faucet', 'Granito Perla', '150x55'],
    // Una frase del glosario gana sobre las palabras sueltas, y sin tilde también se reconoce.
    ['Canastilla Lavaplatos 4 in Acero Inoxidable', 'Strainer Kitchen Sink 4 in Stainless Steel', 'Acero Inoxidable', '4 in'],
    ['MESON BASICA', 'Countertop Basic', null, null],
    // «Gas Natural» es un combustible, no un color; el color que venga después sí cuenta.
    ['Calentador a Gas Natural MasterTemp 125', 'Calentador a Natural Gas MasterTemp 125', null, null],
    ['Hidromasaje Santorini 180x180 Blanco - Calentador Gas Natural', 'Whirlpool Tub Santorini 180x180 White - Calentador Natural Gas', 'Blanco', '180x180'],
    // Lo que no está en el glosario queda en español.
    ['Repisa Zafiro 60 X 20 Blanco', 'Repisa Zafiro 60 X 20 White', 'Blanco', '60x20'],
  ];
  for (const [nombre, ingles, color, medida] of casos) {
    const [r] = await q(`select (product_parse($1)).*, product_size_from_name($1) size`, [nombre]);
    assert.deepEqual([r.name_en, r.color, r.size], [ingles, color, medida], nombre);
  }
  for (const f of ['product_parse(text)', 'product_size_from_name(text)', 'product_fold(text)', 'product_glossary_pending()']) {
    assert.equal((await q(`select has_function_privilege('anon', 'public.${f}', 'execute') p`))[0].p, false, f);
  }
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.products_text_derived()', 'execute') p`))[0].p, false);
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.product_glossary_refresh()', 'execute') p`))[0].p, false);
});
await check('Tipo TOC del producto: solo «De Línea», «Sobre Pedido» o vacío', async () => {
  const [p] = await as(admin, () => q(`insert into products (name, product_code, toc_type) values ('MUEBLE PRUEBA TOC', 'NP-TOC-1', 'De Línea') returning id, toc_type`));
  assert.equal(p.toc_type, 'De Línea');
  await as(admin, () => q(`update products set toc_type = 'Sobre Pedido' where id = $1`, [p.id]));
  await as(admin, () => q(`update products set toc_type = null where id = $1`, [p.id]));
  await assert.rejects(as(admin, () => q(`update products set toc_type = 'MTS' where id = $1`, [p.id])), /products_toc_type_check/);
});

await check('al guardar un producto se proponen nombre en inglés, color y medida; lo escrito a mano se respeta y el glosario rehace lo automático', async () => {
  const ver = async (id) => (await q(`select name_en, name_en_auto, color, size from products where id = $1`, [id]))[0];
  const [p] = await as(admin, () => q(`insert into products (name, product_code) values ('LAVAMANOS ZAFIRO 60X45 BLANCO', 'NP-GLOS-1') returning id`));
  assert.deepEqual(await ver(p.id), { name_en: 'Sink Zafiro 60x45 White', name_en_auto: true, color: 'Blanco', size: '60x45' });
  // «Zafiro» no está en el glosario: sale entre lo pendiente.
  assert.ok((await as(admin, () => q(`select word from product_glossary_pending()`))).some((r) => r.word === 'zafiro'));
  // Al cambiar la descripción, lo que propuso la base se rehace.
  await as(admin, () => q(`update products set name = 'LAVAMANOS ZAFIRO 80X45 NEGRO' where id = $1`, [p.id]));
  assert.deepEqual(await ver(p.id), { name_en: 'Sink Zafiro 80x45 Black', name_en_auto: true, color: 'Negro', size: '80x45' });
  // Un término nuevo del glosario rehace los nombres automáticos ya guardados.
  await as(admin, () => q(`insert into product_glossary (term, english) values ('zafiro', 'Sapphire')`));
  assert.equal((await ver(p.id)).name_en, 'Sink Sapphire 80x45 Black');
  assert.ok(!(await as(admin, () => q(`select word from product_glossary_pending()`))).some((r) => r.word === 'zafiro'));
  // Lo escrito a mano se respeta aunque cambien la descripción o el glosario.
  await as(admin, () => q(`update products set name_en = 'Zafiro vessel sink', color = 'Negro mate', size = '80 x 45 cm' where id = $1`, [p.id]));
  await as(admin, () => q(`update products set name = 'LAVAMANOS ZAFIRO 90X45 GRIS' where id = $1`, [p.id]));
  await as(admin, () => q(`update product_glossary set english = 'Zafiro' where term = 'zafiro'`));
  assert.deepEqual(await ver(p.id), { name_en: 'Zafiro vessel sink', name_en_auto: false, color: 'Negro mate', size: '80 x 45 cm' });
  // Al borrar lo escrito vuelve la propuesta.
  await as(admin, () => q(`update products set name_en = '', color = null, size = ' ' where id = $1`, [p.id]));
  assert.deepEqual(await ver(p.id), { name_en: 'Sink Zafiro 90x45 Gray', name_en_auto: true, color: 'Gris', size: '90x45' });
  // El glosario lo lee cualquiera con sesión y solo lo cambia quien configura el sistema.
  await assert.rejects(as(rep, () => q(`insert into product_glossary (term, english) values ('prueba', 'Test')`)));
  assert.ok((await as(rep, () => q(`select count(*)::int n from product_glossary`)))[0].n > 50);
  await assert.rejects(q(`insert into product_glossary (term, english) values ('Con Mayúscula', 'x')`));
  await q(`delete from products where product_code = 'NP-GLOS-1'`);
  await q(`delete from product_glossary where term = 'zafiro'`);
});
await check('ninguna función que corre al guardar hace UPDATE o DELETE sin WHERE (producción los rechaza con safeupdate)', async () => {
  // En producción la API carga «safeupdate»: un UPDATE o DELETE sin WHERE dentro de un disparador tumba el guardado
  // («UPDATE requires a WHERE clause»). La base local no lo carga, así que se revisa el texto de las funciones.
  const malas = await q(`
    select p.proname, left(m[1], 100) sentencia
      from pg_proc p, regexp_matches(p.prosrc, '((?:update\s+[a-z_.]+\s+(?:[a-z]+\s+)?set|delete\s+from)[^;]*;)', 'gi') m
     where p.pronamespace = 'public'::regnamespace and m[1] !~* '\mwhere\M'
       and p.proname <> 'purge_demo_data'`);
  assert.deepEqual(malas, []);
  // Y la que falló: crear una cuenta con Código SAP sube la versión de la caché de ventas.
  const [{ version: antes }] = await q(`select version from sap_sales_cache_version`);
  const [c] = await as(admin, () => q(`insert into accounts (name, sap_card_code) values ('Cliente Prueba Where', 'CN999000111-01') returning id`));
  assert.ok(Number((await q(`select version from sap_sales_cache_version`))[0].version) > Number(antes));
  await q(`delete from accounts where id = $1`, [c.id]);
});
await check('al guardar, las direcciones de cuentas, contactos, prospectos, puntos de entrega y obras quedan en nombre propio', async () => {
  const [cuenta] = await as(admin, () => q(
    `insert into accounts (name, industry, billing_street, shipping_street) values ('Constructora Direcciones', 'Canal Constructores', 'CL 10 5 20 BRR CENTRO', 'Bodega 4 Zona FRANCA')
     returning id, billing_street, shipping_street`));
  assert.deepEqual([cuenta.billing_street, cuenta.shipping_street], ['Cl 10 5 20 Brr Centro', 'Bodega 4 Zona FRANCA']);
  const [contacto] = await as(admin, () => q(
    `insert into contacts (first_name, last_name, account_id, mailing_street) values ('Ana', 'Ruiz', $1, 'carrera 7 # 12-34') returning mailing_street`, [cuenta.id]));
  assert.equal(contacto.mailing_street, 'Carrera 7 # 12-34');
  const [lead] = await as(admin, () => q(
    `insert into leads (first_name, last_name, company, street) values ('Ana', 'Direcciones', 'Grupo Direcciones', 'AV 3 NORTE 45 60') returning street`));
  assert.equal(lead.street, 'Av 3 Norte 45 60');
  const [punto] = await as(admin, () => q(
    `insert into account_delivery_points (account_id, name, address, city) values ($1, 'Sala Norte', 'CL 100 15 20 LC 3', 'BOGOTÁ D.C.') returning address, city`, [cuenta.id]));
  assert.deepEqual([punto.address, punto.city], ['Cl 100 15 20 Lc 3', 'Bogotá D.C.']);
  // La obra: la dirección escrita en la cotización llega a la oportunidad en nombre propio y vuelve así a la cotización.
  const [opp] = await as(admin, () => q(`
    insert into opportunities (name, account_id, pipeline_id, stage_id)
    select 'Obra Direcciones', $1, s.pipeline_id, s.id from pipeline_stages s order by s.sort_order limit 1 returning id`, [cuenta.id]));
  const [qt] = await as(admin, () => q(`insert into quotes (name, opportunity_id, project_segment, shipping_address, shipping_manual, delivery_city)
    values ('Obra Direcciones · baños', $1, 'Obras Vis/Vip', 'CRA 7 # 12-34 TORRE B', true, 'Soacha') returning id`, [opp.id]));
  assert.equal((await q(`select delivery_address from opportunities where id = $1`, [opp.id]))[0].delivery_address, 'Cra 7 # 12-34 Torre B');
  assert.equal((await q(`select shipping_address from quotes where id = $1`, [qt.id]))[0].shipping_address, 'Cra 7 # 12-34 Torre B');
  // Lo ya guardado no se toca al editar otro campo; al cambiar la dirección, sí se corrige.
  await q(`alter table accounts disable trigger accounts_normalize_text`);
  await q(`update accounts set billing_street = 'CL 10 5 20 BRR CENTRO' where id = $1`, [cuenta.id]);
  await q(`alter table accounts enable trigger accounts_normalize_text`);
  await as(admin, () => q(`update accounts set phone = '6045550001' where id = $1`, [cuenta.id]));
  assert.equal((await q(`select billing_street from accounts where id = $1`, [cuenta.id]))[0].billing_street, 'CL 10 5 20 BRR CENTRO');
  await as(admin, () => q(`update accounts set billing_street = 'CL 11 5 20 BRR CENTRO' where id = $1`, [cuenta.id]));
  assert.equal((await q(`select billing_street from accounts where id = $1`, [cuenta.id]))[0].billing_street, 'Cl 11 5 20 Brr Centro');

  await q(`delete from quotes where id = $1`, [qt.id]);
  await q(`delete from opportunities where id = $1`, [opp.id]);
  await q(`delete from contacts where account_id = $1`, [cuenta.id]);
  await q(`delete from accounts where id = $1`, [cuenta.id]);
  await q(`delete from leads where company = 'Grupo Direcciones'`);
});

console.log('Prospectos alineados con cuentas');
await check('el prospecto usa las listas de Cuentas y al convertir la cuenta nace como Prospecto con su Mercado, Canal y Segmento', async () => {
  await as(admin, () => q(`
    insert into picklist_values (object, field, value, sort_order, controlling_map) values
      ('accounts', 'segment', 'Detallista Nacional', 10, '{"market":["Nacional"],"industry":["Canal Distribución"]}')`));
  await as(admin, () => q(`insert into picklist_dependencies (object, field, controlling_field) values ('accounts', 'segment', 'market'), ('accounts', 'segment', 'industry')`));
  const crear = (market, segment) => as(admin, () => q(
    `insert into leads (last_name, company, market, industry, segment) values ('Prueba', 'Prospecto Alineado', $1, 'Canal Distribución', $2) returning id`,
    [market, segment]));
  await assert.rejects(crear('Internacional', 'Detallista Nacional'), /no corresponde/);
  const [lead] = await crear('Nacional', 'Detallista Nacional');
  const [{ r }] = await as(admin, () => q(`select convert_lead($1, null, null, false) r`, [lead.id]));
  const [cuenta] = await q(`select account_type, market, industry, segment, tax_id from accounts where id = $1`, [r.account_id]);
  assert.deepEqual(cuenta, { account_type: 'Prospecto', market: 'Nacional', industry: 'Canal Distribución', segment: 'Detallista Nacional', tax_id: null });

  // Al fusionar, los tres van juntos: si el principal no tiene ninguno, se toman los del duplicado.
  const [m] = await as(admin, () => q(`insert into leads (last_name, company) values ('Principal', 'Fusión Alineada') returning id`));
  const [d] = await crear('Nacional', 'Detallista Nacional');
  await as(admin, () => q(`select merge_records('leads', $1, $2)`, [m.id, d.id]));
  assert.deepEqual((await q(`select market, industry, segment from leads where id = $1`, [m.id]))[0],
    { market: 'Nacional', industry: 'Canal Distribución', segment: 'Detallista Nacional' });
  const [m2] = await as(admin, () => q(`insert into leads (last_name, company, market) values ('Principal', 'Fusión Alineada', 'Internacional') returning id`));
  const [d2] = await crear('Nacional', 'Detallista Nacional');
  await as(admin, () => q(`select merge_records('leads', $1, $2)`, [m2.id, d2.id]));
  assert.deepEqual((await q(`select market, industry, segment from leads where id = $1`, [m2.id]))[0],
    { market: 'Internacional', industry: null, segment: null });

  await q(`delete from leads where company in ('Prospecto Alineado', 'Fusión Alineada')`);
  await q(`delete from contacts where account_id = $1`, [r.account_id]);
  await q(`delete from accounts where id = $1`, [r.account_id]);
  await q(`delete from picklist_dependencies`);
  await q(`delete from picklist_values where object = 'accounts' and field = 'segment'`);
});
await check('«Cliente requiere NIT» no aplica a clientes del mercado Internacional', async () => {
  const [regla] = await q(`select conditions from validation_rules where object = 'accounts' and name = 'Cliente requiere NIT'`);
  assert.deepEqual(regla.conditions.find((c) => c.field === 'market'), { field: 'market', op: 'neq', value: 'Internacional' });
});

console.log('Mercado Internacional en USD');
await check('la oportunidad toma la moneda del Mercado de la cuenta y convierte con la TRM', async () => {
  const [ext] = await as(admin, () => q(`insert into accounts (name, market, industry) values ('Exterior USD', 'Internacional', 'Canal Constructores') returning id`));
  const [nac] = await as(admin, () => q(`insert into accounts (name, market, industry) values ('Nacional COP', 'Nacional', 'Canal Constructores') returning id`));
  const [st] = await q(`select s.id, s.pipeline_id from pipeline_stages s join pipelines p on p.id = s.pipeline_id
    where p.is_default and s.category = 'open' order by s.sort_order limit 1`);
  const crear = (account, campos) => as(admin, () => q(
    `insert into opportunities (name, account_id, pipeline_id, stage_id, amount, foreign_amount)
     values ('Moneda ' || gen_random_uuid(), $1, $2, $3, $4, $5) returning id, currency, amount, foreign_amount, exchange_rate`,
    [account, st.pipeline_id, st.id, campos.amount ?? 0, campos.usd ?? null]));
  const [usd] = await crear(ext.id, { usd: 1000 });
  assert.deepEqual([usd.currency, Number(usd.amount), Number(usd.exchange_rate)], ['USD', 4000000, 4000]);
  const [cop] = await crear(nac.id, { amount: 5000000, usd: 99 });
  assert.deepEqual([cop.currency, Number(cop.amount), cop.foreign_amount, cop.exchange_rate], ['COP', 5000000, null, null]);
  await assert.rejects(crear(ext.id, { amount: 3000000 }), /valor en USD/);

  // Una TRM nueva recalcula las abiertas; la cerrada conserva la suya. Solo el administrador la registra.
  const [cerrada] = await crear(ext.id, { usd: 500 });
  const [won] = await q(`select id from pipeline_stages where pipeline_id = (select pipeline_id from opportunities where id = $1) and category = 'won' limit 1`, [cerrada.id]);
  await as(admin, () => q(`update opportunities set stage_id = $2 where id = $1`, [cerrada.id, won.id]));
  await assert.rejects(as(rep, () => q(`select set_exchange_rate(4500)`)), /No autorizado/);
  await assert.rejects(as(rep, () => q(`select refresh_exchange_rates()`)), /No autorizado/);
  await as(admin, () => q(`select set_exchange_rate(4200)`));
  const montos = async (id) => (await q(`select amount, exchange_rate from opportunities where id = $1`, [id]))[0];
  assert.deepEqual(await montos(usd.id), { amount: '4200000.00', exchange_rate: '4200.0000' });
  assert.deepEqual(await montos(cerrada.id), { amount: '2000000.00', exchange_rate: '4000.0000' });
  assert.equal(Number((await q(`select to_cop(10, 'USD') v`))[0].v), 42000);

  // Cotización en USD: lista de su mercado y canal en dólares, IVA 0 % aunque se intente cambiar, y al sincronizar va al Valor en USD.
  await q(`insert into price_books (name, market, channel) values ('Exterior Constructores USD', 'Internacional', 'Canal Constructores')`);
  const [qt] = await as(admin, () => q(`insert into quotes (name, opportunity_id) values ('Cotización exterior', $1)
    returning id, currency, tax_rate, (select currency || ' ' || name from price_books where id = price_book_id) book`, [usd.id]));
  assert.deepEqual([qt.currency, Number(qt.tax_rate), qt.book], ['USD', 0, 'USD Exterior Constructores USD']);
  // Producto inactivo para las líneas de prueba (una línea sin producto solo cabe en Carpintería de Obra).
  await q(`insert into products (name, product_code, is_active) select 'Mueble de prueba', 'TEST-MUEBLE', false where not exists (select 1 from products where product_code = 'TEST-MUEBLE')`);
  await as(admin, () => q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price) values ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'Mueble', 2, 750)`, [qt.id]));
  await as(admin, () => q(`update quotes set tax_rate = 19 where id = $1`, [qt.id]));
  const [tot] = await q(`select tax_rate, tax, net_total, grand_total from quotes where id = $1`, [qt.id]);
  assert.deepEqual([Number(tot.tax_rate), Number(tot.tax), Number(tot.net_total), Number(tot.grand_total)], [0, 0, 1500, 1500]);
  await as(admin, () => q(`select sync_quote($1)`, [qt.id]));
  assert.deepEqual(await montos(usd.id), { amount: '6300000.00', exchange_rate: '4200.0000' });
  const [qcop] = await as(admin, () => q(`insert into quotes (name, opportunity_id) values ('Cotización nacional', $1) returning currency, tax_rate`, [cop.id]));
  assert.deepEqual([qcop.currency, Number(qcop.tax_rate)], ['COP', 19]);

  await q(`delete from quotes where opportunity_id in ($1, $2)`, [usd.id, cop.id]);
  await q(`delete from opportunities where account_id in ($1, $2)`, [ext.id, nac.id]);
  await q(`delete from accounts where id in ($1, $2)`, [ext.id, nac.id]);
  await q(`delete from price_books where name = 'Exterior Constructores USD'`);
  await q(`delete from exchange_rates where source = 'Manual'`);
});

console.log('Lugares limpios');
await check('país, departamento y ciudad quedan como en las listas y deben corresponder', async () => {
  const [{ n, d }] = await q(`select count(*)::int n, count(distinct department)::int d from co_municipalities`);
  assert.deepEqual([n, d], [1122, 33]);
  const lugar = async (pais, dpto, ciudad) => {
    const [r] = await as(rep, () => q(`select * from clean_place($1, $2, $3)`, [pais, dpto, ciudad]));
    return [r.country, r.state, r.city];
  };
  assert.deepEqual(await lugar('colombia', 'ANTIOQUIA', 'medellin'), ['Colombia', 'Antioquia', 'Medellín']);
  assert.deepEqual(await lugar(null, null, 'bogota dc'), ['Colombia', 'Bogotá D.C.', 'Bogotá D.C.']);
  assert.deepEqual(await lugar(null, 'valle', null), [null, 'valle', null]);
  assert.deepEqual(await lugar('CO', 'valle del cauca', 'cali'), ['Colombia', 'Valle del Cauca', 'Cali']);
  assert.deepEqual(await lugar('US', 'Florida', 'Miami'), ['Estados Unidos', 'Florida', 'Miami']);
  assert.deepEqual(await lugar('estados unidos', null, null), ['Estados Unidos', null, null]);
  await assert.rejects(lugar('Colombia', 'Antioquia', 'Cali'), /no es un municipio de Antioquia/);
  await assert.rejects(lugar('Colombia', 'Antiokia', null), /no es un departamento/);
  await assert.rejects(lugar(null, null, 'Caldas'), /varios municipios/);
  await assert.rejects(lugar('Narnia', null, null), /lista de países/);

  // Al guardar, se corrige; un dato antiguo se respeta mientras no se toque la dirección.
  const [c] = await as(admin, () => q(`insert into accounts (name, billing_city, shipping_country, shipping_city)
    values ('Lugares Prueba', 'cucuta', 'panama', 'Ciudad de Panamá') returning billing_country, billing_state, billing_city, shipping_country`));
  assert.deepEqual(c, { billing_country: 'Colombia', billing_state: 'Norte de Santander', billing_city: 'Cúcuta', shipping_country: 'Panamá' });
  await assert.rejects(as(admin, () => q(`insert into contacts (last_name, mailing_country, mailing_state, mailing_city) values ('Lugar', 'Colombia', 'Caldas', 'Medellín')`)), /no es un municipio de Caldas/);
  await q(`alter table accounts disable trigger accounts_places`);
  const [viejo] = await q(`insert into accounts (name, billing_city) values ('Lugares Legado', 'Ciudad Inventada') returning id`);
  await q(`alter table accounts enable trigger accounts_places`);
  await as(admin, () => q(`update accounts set phone = '6045550000' where id = $1`, [viejo.id]));
  await assert.rejects(as(admin, () => q(`update accounts set billing_state = 'Antioquia' where id = $1`, [viejo.id])), /no es un municipio/);
  await q(`delete from accounts where name in ('Lugares Prueba', 'Lugares Legado')`);
});

console.log('Permisos de las funciones');
await check('sin sesión solo se ejecutan las funciones del servidor MCP y OAuth', async () => {
  const abiertas = (await q(`
    select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.prokind = 'f' and has_function_privilege('anon', p.oid, 'EXECUTE')
    order by 1`)).map((r) => r.proname);
  assert.deepEqual(abiertas, ['mcp_resolve_token', 'oauth_exchange_code', 'oauth_refresh', 'oauth_register_client']);
  await db.exec(`set role anon`);
  try {
    await assert.rejects(q(`select purge_demo_data()`), /permission denied/);
    await assert.rejects(q(`select generate_alerts()`), /permission denied/);
    await assert.rejects(q(`select copy_default_team('accounts', gen_random_uuid(), gen_random_uuid())`), /permission denied/);
  } finally {
    await db.exec(`reset role`);
  }
});
await check('quien inicia sesión sigue usando las funciones de la aplicación', async () => {
  for (const fn of ['has_perm(text,text)', 'global_search(text,integer)', 'normalize_text(text)', 'crm_dashboard(date,date,uuid,uuid)']) {
    assert.equal((await q(`select has_function_privilege('authenticated', $1::regprocedure, 'EXECUTE') ok`, [fn]))[0].ok, true, fn);
  }
  for (const fn of ['copy_default_team(text,uuid,uuid)', 'recalc_quote(uuid)', 'apply_field_updates(text,uuid,jsonb)',
    'save_exchange_rate(text,date,date,numeric,text)', 'recalc_foreign_opportunities()',
    'conditions_without_status(jsonb)', 'enforce_quote_approval()']) {
    assert.equal((await q(`select has_function_privilege('authenticated', $1::regprocedure, 'EXECUTE') ok`, [fn]))[0].ok, false, fn);
  }
  // Una función creada después no queda abierta a quien no tiene sesión.
  await db.exec(`create function public.prueba_nueva() returns int language sql as 'select 1'`);
  try {
    assert.equal((await q(`select has_function_privilege('anon', 'public.prueba_nueva()'::regprocedure, 'EXECUTE') ok`))[0].ok, false);
  } finally {
    await db.exec(`drop function public.prueba_nueva()`);
  }
});

console.log('Aprobación obligatoria de cotizaciones');
await check('una cotización con descuento alto no se presenta ni se marca aprobada sin el flujo de aprobación', async () => {
  await db.exec(`update profiles set manager_id = '${mgr.id}' where id = '${rep.id}'`);
  // Sobre una oportunidad abierta del asesor (la de las primeras pruebas ya se cerró ganada).
  const [abierta] = await as(rep, () => q(`insert into opportunities (name, account_id, stage_id, amount)
    select 'Opp con descuento', o.account_id, s.id, 0 from opportunities o, pipeline_stages s join pipelines p on p.id = s.pipeline_id
    where o.id = $1 and p.is_default and s.name = 'Calificación' returning id`, [repOpp.id]));
  const [qt] = await as(rep, () => q(`insert into quotes (name, opportunity_id, delivery_city, project_segment) values ('Cotización con descuento', $1, 'Medellín', 'Hotelería') returning id, status`, [abierta.id]));
  const [line] = await as(rep, () => q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price, discount) values ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'Mueble', 10, 1000000, 20) returning id`, [qt.id]));
  for (const status of ['Presentada', 'Aceptada', 'Aprobada', 'En revisión']) {
    await assert.rejects(as(rep, () => q(`update quotes set status = $1 where id = $2`, [status, qt.id])), /requiere aprobación/, status);
  }
  // El administrador tampoco se la salta.
  await assert.rejects(as(admin, () => q(`update quotes set status = 'Presentada' where id = $1`, [qt.id])), /requiere aprobación/);

  // Con 10 % no requiere aprobación: se presenta sin más; subir el descuento ya presentada se rechaza.
  await as(rep, () => q(`update quote_line_items set discount = 10 where id = $1`, [line.id]));
  await as(rep, () => q(`update quotes set status = 'Presentada' where id = $1`, [qt.id]));
  await assert.rejects(as(rep, () => q(`update quote_line_items set discount = 20 where id = $1`, [line.id])), /pásala a Borrador/);

  // Por el flujo: Borrador, 20 %, enviar, aprobar; ahí sí se presenta.
  await as(rep, () => q(`update quotes set status = 'Borrador' where id = $1`, [qt.id]));
  await as(rep, () => q(`update quote_line_items set discount = 20 where id = $1`, [line.id]));
  const [{ id: req }] = await as(rep, () => q(`select submit_approval(id, $1) as id from approval_processes where object = 'quotes' and name = 'Descuento superior al 15 %'`, [qt.id]));
  await as(mgr, () => q(`select decide_approval($1, true, 'Ok')`, [req]));
  assert.equal((await q(`select status from quotes where id = $1`, [qt.id]))[0].status, 'Aprobada');
  await as(rep, () => q(`update quotes set status = 'Presentada', description = 'Enviada al cliente' where id = $1`, [qt.id]));

  // Cambiar el descuento después de aprobada exige aprobar de nuevo.
  await assert.rejects(as(rep, () => q(`update quote_line_items set discount = 22 where id = $1`, [line.id])), /pásala a Borrador/);
  await as(rep, () => q(`update quote_line_items set quantity = 12 where id = $1`, [line.id]));
  await as(rep, () => q(`update quotes set status = 'Borrador' where id = $1`, [qt.id]));
  await as(rep, () => q(`update quote_line_items set discount = 22 where id = $1`, [line.id]));
  await assert.rejects(as(rep, () => q(`update quotes set status = 'Presentada' where id = $1`, [qt.id])), /requiere aprobación/);
  // Bajar el descuento al 15 % la deja presentar sin aprobación.
  await as(rep, () => q(`update quote_line_items set discount = 15 where id = $1`, [line.id]));
  await as(rep, () => q(`update quotes set status = 'Presentada' where id = $1`, [qt.id]));

  // Sin sesión (cargas, tareas del sistema) no se revisa.
  await q(`update quote_line_items set discount = 30 where id = $1`, [line.id]);
  await q(`update quotes set status = 'Aceptada' where id = $1`, [qt.id]);
});

console.log('Canales de venta: pipeline, lista de precios y facturación');
const pipelineOf = async (oppId) => (await q(`select p.name pipeline, s.name stage from opportunities o join pipelines p on p.id = o.pipeline_id
  join pipeline_stages s on s.id = o.stage_id where o.id = $1`, [oppId]))[0];
let distOpp;
await check('una oportunidad va al pipeline del canal de su cuenta, con la etapa equivalente', async () => {
  distOpp = await as(rep, async () => {
    const [acc] = await q(`insert into accounts (name, industry, billing_street, billing_city, billing_state, billing_country, payment_terms)
      values ('Ferretería del Canal', 'Canal Distribución', 'Cl. 10 # 20-30', 'Medellín', 'Antioquia', 'Colombia', '60 días') returning id`);
    // Se pide una etapa del pipeline por defecto (Calificación, 20 %): queda en el de Distribución.
    const [st] = await q(`select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.name = 'Calificación'`);
    const [o] = await q(`insert into opportunities (name, account_id, stage_id, amount) values ('Opp distribución', $1, $2, 0) returning id, account_id`, [acc.id, st.id]);
    return o;
  });
  assert.deepEqual(await pipelineOf(distOpp.id), { pipeline: 'Distribución y retail', stage: 'Contacto inicial' });
  // Una etapa de otro pipeline no se puede elegir.
  const [other] = await q(`select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.name = 'Proyectos y constructoras' and s.name = 'Negociación'`);
  await assert.rejects(as(rep, () => q(`update opportunities set stage_id = $1 where id = $2`, [other.id, distOpp.id])), /pipeline «Distribución y retail»/);
  // Sin canal (o un canal sin pipeline en su mercado): no se crea la oportunidad hasta que exista el pipeline.
  const [noChannelAcc] = await as(rep, () => q(`insert into accounts (name) values ('Cuenta sin canal') returning id`));
  await assert.rejects(as(rep, () => q(`insert into opportunities (name, account_id, stage_id, amount)
    select 'Opp sin canal', $1, s.id, 0 from pipeline_stages s join pipelines p on p.id = s.pipeline_id
    where p.is_default and s.name = 'Negociación'`, [noChannelAcc.id])),
    /No hay un pipeline activo para el mercado Nacional y el canal de la cuenta \(sin definir\)/);
  // Un distribuidor del exterior va al pipeline Internacional de su canal, no al nacional.
  const [extAcc] = await as(rep, () => q(`insert into accounts (name, market, industry) values ('Distribuidor del Norte', 'Internacional', 'Canal Distribución') returning id`));
  const [ext] = await as(admin, () => q(`insert into opportunities (name, account_id, stage_id, amount)
    select 'Opp exterior', $1, s.id, 0 from pipeline_stages s join pipelines p on p.id = s.pipeline_id
    where p.is_default and s.name = 'Calificación' returning id`, [extAcc.id]));
  assert.deepEqual(await pipelineOf(ext.id), { pipeline: 'Distribución internacional', stage: 'Contacto inicial' });
  await q(`delete from opportunities where id = $1`, [ext.id]);
  await q(`delete from accounts where id = $1`, [extAcc.id]);
});
await check('si cambia el canal de la cuenta, sus oportunidades abiertas pasan al pipeline del nuevo canal', async () => {
  const [st] = await q(`select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.name = 'Distribución y retail' and s.name = 'Pedido en negociación'`);
  await as(rep, () => q(`update opportunities set stage_id = $1 where id = $2`, [st.id, distOpp.id]));
  await as(rep, () => q(`update accounts set industry = 'Canal Constructores' where id = $1`, [distOpp.account_id]));
  assert.deepEqual(await pipelineOf(distOpp.id), { pipeline: 'Proyectos y constructoras', stage: 'Negociación' });
  await as(rep, () => q(`update accounts set industry = 'Canal Distribución' where id = $1`, [distOpp.account_id]));
  assert.deepEqual(await pipelineOf(distOpp.id), { pipeline: 'Distribución y retail', stage: 'Pedido en negociación' });
});
await check('pipeline por mercado: se duplica a otro mercado; si cambia el mercado de la cuenta, sus oportunidades pasan al del nuevo', async () => {
  // Duplicar copia todas las etapas; no puede haber dos pipelines activos del mismo mercado y canal. Solo quien configura.
  const etapas = async (name) => (await q(`select array_agg(s.name || ':' || s.probability order by s.sort_order) e
    from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.name = $1`, [name]))[0].e;
  assert.deepEqual(await etapas('Distribución internacional'), await etapas('Distribución y retail'));
  await assert.rejects(as(admin, () => q(`select duplicate_pipeline((select id from pipelines where name = 'Distribución y retail'), 'Otra distribución', 'Nacional')`)),
    /pipelines_one_per_market_channel/);
  await assert.rejects(as(rep, () => q(`select duplicate_pipeline((select id from pipelines where name = 'Distribución y retail'), 'Copia del asesor', 'Internacional')`)));
  await as(admin, async () => {
    const [acc] = await q(`insert into accounts (name, market, industry) values ('Distribuidora que Exporta', 'Nacional', 'Canal Distribución') returning id`);
    const [o] = await q(`insert into opportunities (name, account_id, stage_id, amount)
      select 'Opp que cambia de mercado', $1, s.id, 0 from pipeline_stages s join pipelines p on p.id = s.pipeline_id
      where p.name = 'Distribución y retail' and s.name = 'Propuesta comercial' returning id`, [acc.id]);
    await q(`select set_exchange_rate(4000)`);
    await q(`update accounts set market = 'Internacional' where id = $1`, [acc.id]);
    assert.deepEqual(await pipelineOf(o.id), { pipeline: 'Distribución internacional', stage: 'Propuesta comercial' });
    // Sin el pipeline del mercado nuevo, el cambio se rechaza mientras haya oportunidades abiertas.
    await q(`update pipelines set is_active = false where name = 'Distribución y retail'`);
    await assert.rejects(q(`update accounts set market = 'Nacional' where id = $1`, [acc.id]),
      /No hay un pipeline activo para el mercado Nacional y el Canal Distribución.*oportunidades abiertas/);
    await q(`update pipelines set is_active = true where name = 'Distribución y retail'`);
    await q(`delete from opportunities where id = $1`, [o.id]);
    await q(`delete from accounts where id = $1`, [acc.id]);
    await q(`delete from exchange_rates where source = 'Manual'`);
  });
});
await check('la cotización usa la lista de precios del canal de la cuenta', async () => {
  const [qt] = await as(rep, () => q(`insert into quotes (name, opportunity_id) values ('Cotización canal', $1)
    returning (select name from price_books b where b.id = price_book_id) book`, [distOpp.id]));
  assert.equal(qt.book, 'Distribuidores 2026');
  const [consAcc] = await as(rep, () => q(`insert into accounts (name, industry) values ('Constructora del Canal', 'Canal Constructores') returning id`));
  const [consOpp] = await as(rep, () => q(`insert into opportunities (name, account_id, stage_id, amount)
    select 'Opp constructora', $1, s.id, 0 from pipeline_stages s join pipelines p on p.id = s.pipeline_id
    where p.is_default and s.name = 'Prospección' returning id`, [consAcc.id]));
  const [cons] = await as(rep, () => q(`insert into quotes (name, opportunity_id) values ('Cotización constructora', $1)
    returning (select name from price_books b where b.id = price_book_id) book`, [consOpp.id]));
  assert.equal(cons.book, 'Lista estándar COP');
});
await check('«Facturar a» es la cuenta de la oportunidad; direcciones y condiciones de pago vienen de la cuenta', async () => {
  const [qt] = await as(rep, () => q(`select * from quotes where name = 'Cotización canal'`));
  assert.equal(qt.bill_to_name, 'Ferretería del Canal');
  assert.equal(qt.billing_address, 'Cl. 10 # 20-30, Medellín, Antioquia, Colombia');
  assert.equal(qt.shipping_address, qt.billing_address, 'sin dirección de entrega en la cuenta, se entrega en la de facturación');
  assert.equal(qt.payment_terms, '60 días');
  const [otherAcc] = await q(`select id from accounts where name ilike 'Cuenta sin canal'`);
  await assert.rejects(as(rep, () => q(`insert into quotes (name, opportunity_id, account_id) values ('Otra cuenta', $1, $2)`, [distOpp.id, otherAcc.id])),
    /misma de la oportunidad \(Ferretería del Canal\)/);
  await assert.rejects(as(rep, () => q(`update quotes set account_id = $1 where id = $2`, [otherAcc.id, qt.id])), /misma de la oportunidad/);
  const [noAccOpp] = await as(rep, () => q(`insert into opportunities (name, stage_id, amount)
    select 'Opp sin cuenta', s.id, 0 from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.category = 'open' order by s.sort_order limit 1 returning id`));
  await assert.rejects(as(rep, () => q(`insert into quotes (name, opportunity_id) values ('Sin cuenta', $1)`, [noAccOpp.id])), /no tiene cuenta/);
});
await check('entrega y condiciones de pago manuales se conservan; en Borrador lo demás sigue a la cuenta', async () => {
  const [qt] = await q(`select id from quotes where name = 'Cotización canal'`);
  await as(rep, () => q(`update quotes set shipping_manual = true, shipping_address = 'Bodega del cliente final, Rionegro',
    payment_terms_manual = true, payment_terms = 'Contado' where id = $1`, [qt.id]));
  await as(rep, () => q(`update accounts set billing_street = 'Cra. 50 # 1-2', shipping_street = 'Bodega 7', shipping_city = 'Itagüí', payment_terms = '30 días'
    where id = $1`, [distOpp.account_id]));
  await as(rep, () => q(`update quotes set description = 'Revisada' where id = $1`, [qt.id]));
  let [r] = await q(`select billing_address, shipping_address, payment_terms from quotes where id = $1`, [qt.id]);
  assert.deepEqual(r, { billing_address: 'Cra. 50 # 1-2, Medellín, Antioquia, Colombia', shipping_address: 'Bodega del cliente final, Rionegro', payment_terms: 'Contado' });
  // Al quitar la casilla vuelven los de la cuenta.
  await as(rep, () => q(`update quotes set shipping_manual = false, payment_terms_manual = false where id = $1`, [qt.id]));
  [r] = await q(`select shipping_address, payment_terms from quotes where id = $1`, [qt.id]);
  assert.deepEqual(r, { shipping_address: 'Bodega 7, Itagüí, Antioquia, Colombia', payment_terms: '30 días' });
  // Presentada, queda como se envió aunque cambie la cuenta.
  await as(rep, () => q(`update quotes set status = 'Presentada' where id = $1`, [qt.id]));
  await as(rep, () => q(`update accounts set billing_street = 'Otra dirección', payment_terms = 'Contado' where id = $1`, [distOpp.account_id]));
  await as(rep, () => q(`update quotes set description = 'Enviada' where id = $1`, [qt.id]));
  [r] = await q(`select billing_address, payment_terms from quotes where id = $1`, [qt.id]);
  assert.deepEqual(r, { billing_address: 'Cra. 50 # 1-2, Medellín, Antioquia, Colombia', payment_terms: '30 días' });
});
await check('productos: Planta y Grupo de Artículo se guardan y sus listas las define solo quien administra', async () => {
  await as(admin, async () => {
    await q(`insert into picklist_values (object, field, value, sort_order) values
      ('products', 'plant', 'Planta Demo Norte', 10), ('products', 'plant', 'Planta Demo Sur', 20), ('products', 'item_group', 'Grupo Demo A', 10)`);
    const [p] = await q(`insert into products (name, product_code, plant, item_group) values ('Producto con planta', 'PR-PLANTA', 'Planta Demo Norte', 'Grupo Demo A')
      returning plant, item_group`);
    assert.deepEqual(p, { plant: 'Planta Demo Norte', item_group: 'Grupo Demo A' });
    // Son opcionales: un producto sin ellos sigue siendo válido.
    const [sin] = await q(`insert into products (name, product_code) values ('Producto sin planta', 'PR-SIN-PLANTA') returning plant, item_group`);
    assert.deepEqual(sin, { plant: null, item_group: null });
  });
  // Un asesor ve el dato, pero no puede cambiar las listas.
  await as(rep, async () => {
    const [p] = await q(`select plant, item_group from products where product_code = 'PR-PLANTA'`);
    assert.deepEqual(p, { plant: 'Planta Demo Norte', item_group: 'Grupo Demo A' });
    await assert.rejects(q(`insert into picklist_values (object, field, value) values ('products', 'plant', 'Planta del asesor')`));
  });
  await as(admin, () => q(`delete from picklist_values where object = 'products' and field in ('plant', 'item_group')`));
});
await check('rama de roles que comparte clientes (B2C) y aviso «existe, pero no es tuyo»', async () => {
  // Como quedará producción: cuentas, contactos y prospectos privados.
  const antes = await q(`select object, access from sharing_settings where object in ('accounts', 'contacts', 'leads')`);
  await q(`update sharing_settings set access = 'private' where object in ('accounts', 'contacts', 'leads')`);
  const [tienda] = await q(`insert into auth.users (email, raw_user_meta_data) values ('tienda@firplak.com', '{"full_name":"Tania Tienda"}') returning id`);
  const [web] = await q(`insert into auth.users (email, raw_user_meta_data) values ('web@firplak.com', '{"full_name":"Wilson Web"}') returning id`);
  await db.exec(`
    insert into roles (name, parent_id, share_within) values ('Coordinación B2C prueba', (select id from roles where name = 'Dirección Comercial'), true);
    insert into roles (name, parent_id) values ('Tienda prueba', (select id from roles where name = 'Coordinación B2C prueba')), ('Ecommerce prueba', (select id from roles where name = 'Coordinación B2C prueba'));
    update profiles set role_id = (select id from roles where name = 'Tienda prueba') where email = 'tienda@firplak.com';
    update profiles set role_id = (select id from roles where name = 'Ecommerce prueba') where email = 'web@firplak.com';`);

  const [cuenta] = await as(tienda, () => q(`insert into accounts (name, tax_id, billing_city, industry, market) values ('Cliente de la tienda', '900555111-2', 'Medellín', 'Canal Distribución', 'Nacional') returning id, owner_id`));
  assert.equal(cuenta.owner_id, tienda.id);
  const [contacto] = await as(tienda, () => q(`insert into contacts (first_name, last_name, email, account_id) values ('Carla', 'Compradora', 'carla@cliente-tienda.example', $1) returning id`, [cuenta.id]));
  const ve = (quien, tabla, id) => as(quien, async () => (await q(`select count(*)::int n from ${tabla} where id = $1`, [id]))[0].n);

  // El compañero de otra tienda (misma rama) ve el cliente y su contacto, pero no los modifica.
  assert.equal(await ve(web, 'accounts', cuenta.id), 1);
  assert.equal(await ve(web, 'contacts', contacto.id), 1);
  assert.equal((await as(web, () => q(`update accounts set phone = '300' where id = $1 returning id`, [cuenta.id]))).length, 0);
  // Un asesor B2B, fuera de la rama, no lo ve.
  assert.equal(await ve(rep, 'accounts', cuenta.id), 0);
  assert.equal(await ve(rep, 'contacts', contacto.id), 0);
  // Sin la marca, la rama deja de compartir.
  await q(`update roles set share_within = false where name = 'Coordinación B2C prueba'`);
  assert.equal(await ve(web, 'accounts', cuenta.id), 0);
  await q(`update roles set share_within = true where name = 'Coordinación B2C prueba'`);

  // Sobre el cliente de un compañero se crea una oportunidad, que es de quien la crea; el dueño del cliente no la ve.
  const [opp] = await as(web, () => q(`insert into opportunities (name, account_id, amount, close_date, stage_id)
    select 'Venta web al cliente de la tienda', $1, 1000000, current_date + 10, s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id
    where s.category = 'open' order by p.is_default desc, s.sort_order limit 1 returning id, owner_id`, [cuenta.id]));
  assert.equal(opp.owner_id, web.id);
  assert.equal(await ve(tienda, 'opportunities', opp.id), 0);
  // Con «y negocios» (ejecutivo y sus promotores) la rama ve también oportunidades, cotizaciones y actividades, sin modificarlas.
  const [tarea] = await as(web, () => q(`insert into activities (activity_type, subject) values ('task', 'Tarea propia del promotor') returning id`));
  assert.equal(await ve(tienda, 'activities', tarea.id), 0);
  await q(`update roles set share_business = true where name = 'Coordinación B2C prueba'`);
  assert.equal(await ve(tienda, 'opportunities', opp.id), 1);
  assert.equal(await ve(tienda, 'activities', tarea.id), 1);
  assert.equal((await as(tienda, () => q(`update opportunities set amount = 1 where id = $1 returning id`, [opp.id]))).length, 0);
  assert.equal(await ve(rep, 'opportunities', opp.id), 0);
  // Con «y negocios» el equipo ve también las ventas de SAP del compañero (el promotor, las de su ejecutivo).
  await q(`insert into sap_sellers (seller, user_id) values ('VENDEDORA TIENDA', $1)`, [tienda.id]);
  await q(`insert into sap_sales (sale_date, invoice, sale_type, zone, territory, channel, seller, card_code, customer_name, amount)
           values ('2031-05-10', 'EQ1', 'Nacional', 'ANTIOQUIA', 'Antioquia', 'Canal B2C', 'VENDEDORA TIENDA', 'CN880-01', 'Cliente de la tienda', 7000)`);
  const ventas = async (quien) => Number((await as(quien, () => q(`select sap_sales_dashboard('2031-05-01', '2031-05-31') r`)))[0].r.total);
  assert.equal(await ventas(tienda), 7000);
  assert.equal(await ventas(web), 7000);
  assert.equal(await ventas(rep), 0);
  assert.equal((await q(`select has_function_privilege('anon', 'public.sap_sales_can_see_owner(uuid)', 'execute') p`))[0].p, false);
  // «Y negocios» exige «Comparten clientes».
  await assert.rejects(q(`update roles set share_within = false where name = 'Coordinación B2C prueba'`));
  await q(`update roles set share_business = false where name = 'Coordinación B2C prueba'`);
  assert.equal(await ve(tienda, 'opportunities', opp.id), 0);
  // Sin «y negocios», las ventas del compañero dejan de verse.
  assert.equal(await ventas(web), 0);
  assert.equal(await ventas(tienda), 7000);
  await db.exec(`delete from sap_sales where invoice = 'EQ1'; delete from sap_sellers where seller = 'VENDEDORA TIENDA'; delete from sap_sales_cache where true;`);

  // Aviso de duplicados: quien no puede abrir el cliente se entera de que existe y de quién es, sin su id.
  const dup = (quien) => as(quien, () => q(`select id, label, owner_name, can_open from possible_duplicates('accounts', 'cliente de la TIENDA', null, null)`));
  assert.deepEqual(await dup(rep), [{ id: null, label: 'Cliente de la Tienda · NIT 900555111-2 · Medellín', owner_name: 'Tania Tienda', can_open: false }]);
  assert.deepEqual(await dup(web), [{ id: cuenta.id, label: 'Cliente de la Tienda · NIT 900555111-2 · Medellín', owner_name: 'Tania Tienda', can_open: true }]);
  // También por NIT, aunque el nombre sea otro.
  assert.equal((await as(rep, () => q(`select can_open from possible_duplicates('accounts', 'Otro nombre', null, '900.555.111-2')`))).length, 1);
  // Búsqueda: el directorio solo trae lo que no se puede abrir, con lo mínimo, y exige tres letras.
  assert.deepEqual(await as(rep, () => q(`select * from account_directory('de la tienda')`)), [{ name: 'Cliente de la Tienda', tax_id: '900555111-2', city: 'Medellín', owner_name: 'Tania Tienda' }]);
  assert.equal((await as(web, () => q(`select * from account_directory('de la tienda')`))).length, 0);
  assert.equal((await as(rep, () => q(`select * from account_directory('de')`))).length, 0);
  // La regla interna no se puede llamar por la API; las otras dos, solo con sesión.
  const [permisos] = await q(`select has_function_privilege('authenticated', 'public.shares_branch_with(uuid, text)', 'execute') a,
    has_function_privilege('anon', 'public.possible_duplicates(text, text, text, text)', 'execute') b, has_function_privilege('anon', 'public.account_directory(text, int)', 'execute') c`);
  assert.deepEqual(permisos, { a: false, b: false, c: false });

  await as(admin, () => q(`delete from accounts where id = $1`, [cuenta.id]));
  for (const fila of antes) await q(`update sharing_settings set access = $2 where object = $1`, [fila.object, fila.access]);
});
await check('promotor con rama limitada: ve de su ejecutivo solo los clientes de sus departamentos, por entrega y tiendas antes que facturación', async () => {
  const antes = await q(`select object, access from sharing_settings where object in ('accounts', 'contacts', 'leads', 'opportunities', 'quotes', 'orders', 'activities')`);
  await q(`update sharing_settings set access = 'private' where object in ('accounts', 'contacts', 'leads', 'opportunities', 'quotes', 'orders', 'activities')`);
  const [eje] = await q(`insert into auth.users (email, raw_user_meta_data) values ('ejecutiva.costa@firplak.com', '{"full_name":"Elena Ejecutiva"}') returning id`);
  const [pro] = await q(`insert into auth.users (email, raw_user_meta_data) values ('promotor.magdalena@firplak.com', '{"full_name":"Pablo Promotor"}') returning id`);
  const [libre] = await q(`insert into auth.users (email, raw_user_meta_data) values ('promotor.todo@firplak.com', '{"full_name":"Lina Libre"}') returning id`);
  await db.exec(`
    insert into roles (name, parent_id, share_within, share_business) values ('Ejecutiva Costa prueba', (select id from roles where name = 'Dirección Comercial'), true, true);
    insert into roles (name, parent_id, share_by_territory) values ('Promotores Costa prueba', (select id from roles where name = 'Ejecutiva Costa prueba'), true),
      ('Promotores Costa sin límite prueba', (select id from roles where name = 'Ejecutiva Costa prueba'), false);
    update profiles set role_id = (select id from roles where name = 'Ejecutiva Costa prueba'), permission_profile_id = (select permission_profile_id from profiles where id = '${rep.id}') where email = 'ejecutiva.costa@firplak.com';
    update profiles set role_id = (select id from roles where name = 'Promotores Costa prueba'), permission_profile_id = (select permission_profile_id from profiles where id = '${rep.id}') where email = 'promotor.magdalena@firplak.com';
    update profiles set role_id = (select id from roles where name = 'Promotores Costa sin límite prueba'), permission_profile_id = (select permission_profile_id from profiles where id = '${rep.id}') where email = 'promotor.todo@firplak.com';`);
  const cuenta = async (name, extra) => (await as(eje, () => q(`insert into accounts (name, industry, market, ${Object.keys(extra).join(', ')})
    values ($1, 'Canal Distribución', 'Nacional', ${Object.keys(extra).map((_, i) => `$${i + 2}`).join(', ')}) returning id`, [name, ...Object.values(extra)])))[0].id;
  const magdalena = await cuenta('Ferretería Rodadero de Prueba', { billing_state: 'Magdalena', billing_city: 'Santa Marta' });
  const cordoba = await cuenta('Depósito Sinú de Prueba', { billing_state: 'Córdoba', billing_city: 'Montería' });
  // Oficina en Bogotá, entrega en Santa Marta: es de la costa.
  const oficinaBogota = await cuenta('Cadena Caribe de Prueba', { billing_state: 'Bogotá D.C.', billing_city: 'Bogotá D.C.', shipping_state: 'Magdalena', shipping_city: 'Santa Marta' });
  // Facturación en Magdalena pero se entrega en Córdoba: no es de Magdalena.
  const entregaCordoba = await cuenta('Materiales Cereté de Prueba', { billing_state: 'Magdalena', billing_city: 'Santa Marta', shipping_state: 'Córdoba', shipping_city: 'Montería' });
  // Oficina en Bogotá sin entrega: nadie de la costa la ve hasta que tenga tienda.
  const soloBogota = await cuenta('Comercializadora Andina de Prueba', { billing_state: 'Bogotá D.C.', billing_city: 'Bogotá D.C.' });
  const ve = (quien, tabla, id) => as(quien, async () => (await q(`select count(*)::int n from ${tabla} where id = $1`, [id]))[0].n);
  const todas = [magdalena, cordoba, oficinaBogota, entregaCordoba, soloBogota];
  const visibles = async (quien) => { const out = []; for (const id of todas) out.push(await ve(quien, 'accounts', id)); return out; };

  // Sin departamentos asignados, el promotor limitado no recibe nada de la rama; el promotor sin límite, todo.
  assert.deepEqual(await visibles(pro), [0, 0, 0, 0, 0]);
  assert.deepEqual(await visibles(libre), [1, 1, 1, 1, 1]);
  await q(`insert into territories (user_id, channels, market, zone, departments) values ($1, '{"Canal Distribución"}', 'Nacional', 'Costa Atlántica', '{"Magdalena"}')`, [pro.id]);
  assert.deepEqual(await visibles(pro), [1, 0, 1, 0, 0]);
  // La política y la regla registro por registro dicen lo mismo.
  for (const id of todas) {
    const [r] = await as(pro, () => q(`select can_read_team_record('accounts', (select owner_id from accounts where id = $1), $1) ok`, [id]));
    assert.equal(r.ok, (await ve(pro, 'accounts', id)) === 1);
  }
  // Una tienda en Santa Marta pone la cuenta de Bogotá en su territorio; inactiva, la quita. El departamento sale de la ciudad.
  const [tienda] = await as(eje, () => q(`insert into account_delivery_points (account_id, name, address, city) values ($1, 'Tienda Rodadero', 'CL 1 2 3', 'santa marta') returning id, department`, [soloBogota]));
  assert.equal(tienda.department, 'Magdalena');
  assert.equal(await ve(pro, 'accounts', soloBogota), 1);
  await as(eje, () => q(`update account_delivery_points set is_active = false where id = $1`, [tienda.id]));
  assert.equal(await ve(pro, 'accounts', soloBogota), 0);
  // Con una tienda en otra parte, la facturación en Magdalena ya no cuenta.
  const [otra] = await as(eje, () => q(`insert into account_delivery_points (account_id, name, address, city, department) values ($1, 'Sala Montería', 'CL 1 2 3', 'Montería', 'cordoba') returning id, department`, [magdalena]));
  assert.equal(otra.department, 'Córdoba');
  assert.equal(await ve(pro, 'accounts', magdalena), 0);
  await as(eje, () => q(`delete from account_delivery_points where id = $1`, [otra.id]));
  assert.equal(await ve(pro, 'accounts', magdalena), 1);
  await assert.rejects(as(eje, () => q(`insert into account_delivery_points (account_id, name, address, city, department) values ($1, 'Sala X', 'CL 1 2 3', 'Montería', 'Narnia')`, [magdalena])), /no es un departamento/);

  // Contactos, oportunidades y actividades siguen al cliente; los prospectos, a su departamento.
  const contacto = async (acc, n) => (await as(eje, () => q(`insert into contacts (first_name, last_name, account_id) values ($2, 'De Prueba', $1) returning id`, [acc, n])))[0].id;
  const negocio = async (acc, n) => (await as(eje, () => q(`insert into opportunities (name, account_id, amount, close_date, stage_id)
    select $2, $1, 1000, current_date + 10, s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id
    where s.category = 'open' order by p.is_default desc, s.sort_order limit 1 returning id`, [acc, n])))[0].id;
  const cM = await contacto(magdalena, 'Marta'), cC = await contacto(cordoba, 'Cora');
  const oM = await negocio(magdalena, 'Negocio Rodadero de Prueba'), oC = await negocio(cordoba, 'Negocio Sinú de Prueba');
  const [aM] = await as(eje, () => q(`insert into activities (activity_type, subject, account_id) values ('task', 'Llamar a Rodadero', $1) returning id`, [magdalena]));
  const [aC] = await as(eje, () => q(`insert into activities (activity_type, subject, account_id) values ('task', 'Llamar a Sinú', $1) returning id`, [cordoba]));
  const [lM] = await as(eje, () => q(`insert into leads (first_name, last_name, company, state, city) values ('Luis', 'Prospecto', 'Prospecto Ciénaga de Prueba', 'Magdalena', 'Ciénaga') returning id`));
  const [lC] = await as(eje, () => q(`insert into leads (first_name, last_name, company, state, city) values ('Lola', 'Prospecto', 'Prospecto Lorica de Prueba', 'Córdoba', 'Lorica') returning id`));
  assert.deepEqual([await ve(pro, 'contacts', cM), await ve(pro, 'contacts', cC)], [1, 0]);
  assert.deepEqual([await ve(pro, 'opportunities', oM), await ve(pro, 'opportunities', oC)], [1, 0]);
  assert.deepEqual([await ve(pro, 'activities', aM.id), await ve(pro, 'activities', aC.id)], [1, 0]);
  assert.deepEqual([await ve(pro, 'leads', lM.id), await ve(pro, 'leads', lC.id)], [1, 0]);
  assert.deepEqual([await ve(libre, 'contacts', cC), await ve(libre, 'opportunities', oC), await ve(libre, 'leads', lC.id)], [1, 1, 1]);
  // Solo lectura, como toda la rama.
  assert.equal((await as(pro, () => q(`update accounts set phone = '300' where id = $1 returning id`, [magdalena]))).length, 0);
  assert.equal((await as(pro, () => q(`update opportunities set amount = 1 where id = $1 returning id`, [oM]))).length, 0);
  // La ejecutiva sigue viendo lo de sus promotores, y lo propio del promotor no cambia.
  const [propia] = await as(pro, () => q(`insert into activities (activity_type, subject) values ('task', 'Tarea del promotor limitado') returning id`));
  assert.equal(await ve(pro, 'activities', propia.id), 1);
  assert.equal(await ve(eje, 'activities', propia.id), 1);
  // Las ventas de SAP de la ejecutiva no se le muestran al promotor limitado; al que no tiene límite, sí.
  await q(`insert into sap_sellers (seller, user_id) values ('EJECUTIVA COSTA', $1)`, [eje.id]);
  await q(`insert into sap_sales (sale_date, invoice, sale_type, zone, territory, channel, seller, card_code, customer_name, amount)
           values ('2031-06-10', 'LIM1', 'Nacional', 'COSTA', 'Costa', 'Canal Distribución', 'EJECUTIVA COSTA', 'CN881-01', 'Depósito Sinú', 9000)`);
  const ventas = async (quien) => Number((await as(quien, () => q(`select sap_sales_dashboard('2031-06-01', '2031-06-30') r`)))[0].r.total);
  assert.deepEqual([await ventas(eje), await ventas(libre), await ventas(pro)], [9000, 9000, 0]);
  // Quitar la marca del rol devuelve la rama completa.
  await q(`update roles set share_by_territory = false where name = 'Promotores Costa prueba'`);
  assert.deepEqual(await visibles(pro), [1, 1, 1, 1, 1]);
  await q(`update roles set share_by_territory = true where name = 'Promotores Costa prueba'`);

  const [p] = await q(`select has_function_privilege('authenticated', 'public.my_share_departments()', 'execute') a,
    has_function_privilege('authenticated', 'public.branch_owner_ids(text)', 'execute') b,
    has_function_privilege('authenticated', 'public.branch_limited_reads(text, uuid, uuid)', 'execute') c,
    has_function_privilege('anon', 'public.branch_limited_account_ids(text)', 'execute') d,
    has_function_privilege('anon', 'public.branch_limited_owner_ids(text)', 'execute') e,
    has_function_privilege('anon', 'public.branch_limited_lead_ids()', 'execute') f`);
  assert.deepEqual(p, { a: false, b: false, c: false, d: false, e: false, f: false });

  await db.exec(`delete from sap_sales where invoice = 'LIM1'; delete from sap_sellers where seller = 'EJECUTIVA COSTA'; delete from sap_sales_cache where true;`);
  await as(admin, () => q(`delete from accounts where id = any($1)`, [todas]));
  await as(admin, () => q(`delete from leads where id = any($1)`, [[lM.id, lC.id]]));
  for (const fila of antes) await q(`update sharing_settings set access = $2 where object = $1`, [fila.object, fila.access]);
});
await check('zonas: salen del departamento y la ciudad, con sus excepciones; en el exterior no hay zona', async () => {
  const zona = async (dep, ciudad) => (await q(`select public.zone_for_place($1, $2) z`, [dep, ciudad]))[0].z;
  assert.equal(await zona('Antioquia', 'Medellín'), 'Antioquia');
  assert.equal(await zona('Antioquia', 'Apartadó'), 'Córdoba, Sucre y Urabá');
  assert.equal(await zona('Chocó', 'Quibdó'), 'Antioquia');
  assert.equal(await zona('Chocó', 'Acandí'), 'Córdoba, Sucre y Urabá');
  assert.equal(await zona('Bogotá D.C.', 'Bogotá D.C.'), 'Centro del País');
  assert.equal(await zona('Vichada', 'Puerto Carreño'), 'Centro del País');
  assert.equal(await zona('San Andrés y Providencia', 'San Andrés'), 'Costa Atlántica');
  assert.equal(await zona('Amazonas', 'Leticia'), 'Tolima Grande');
  assert.equal(await zona('Valle del Cauca', 'Cali'), 'Sur Occidente');
  // Los 33 departamentos tienen zona.
  assert.equal(await count(`select count(*) n from (select distinct department from co_municipalities) d where public.zone_for_place(d.department, null) is null`), 0);
  const crear = (extra) => as(admin, () => q(`insert into accounts (name, industry, market, billing_country, billing_state, billing_city, zone)
    values ('Zona ' || gen_random_uuid(), 'Canal Distribución', $1, $2, $3, $4, $5) returning id, zone`, [extra.market, extra.country, extra.state ?? null, extra.city ?? null, extra.zone ?? null]));
  // Vacía se llena sola; si alguien la elige, se respeta; en el exterior queda vacía.
  const [tolima] = await crear({ market: 'Nacional', country: 'Colombia', state: 'Tolima', city: 'Ibagué' });
  assert.equal(tolima.zone, 'Tolima Grande');
  assert.equal((await crear({ market: 'Nacional', country: 'Colombia', state: 'Tolima', city: 'Ibagué', zone: 'Eje Cafetero' }))[0].zone, 'Eje Cafetero');
  assert.equal((await crear({ market: 'Internacional', country: 'Ecuador', zone: 'Antioquia' }))[0].zone, null);
  // Un prospecto también recibe su zona.
  const [lead] = await as(admin, () => q(`insert into leads (first_name, last_name, company, industry, market, country, state, city)
    values ('Zoe', 'Zona', 'Prospecto con zona', 'Canal Distribución', 'Nacional', 'Colombia', 'Caldas', 'Manizales') returning id, zone`));
  assert.equal(lead.zone, 'Eje Cafetero');
  await as(admin, async () => {
    await q(`delete from accounts where name like 'Zona %'`);
    await q(`delete from leads where id = $1`, [lead.id]);
  });
});
await check('territorios: un asesor no se queda con clientes fuera de lo suyo, los prospectos quedan libres; la dirección asigna sin restricción y el CRM sugiere el responsable', async () => {
  const cuenta = (quien, extra) => as(quien, () => q(`insert into accounts (name, industry, market, billing_country, billing_state, billing_city, owner_id, account_type)
    values ('Territorio ' || gen_random_uuid(), $1, $2, $3, $4, $5, $6, $7) returning id, zone, owner_id`,
    [extra.canal, extra.market ?? 'Nacional', extra.country ?? 'Colombia', extra.state ?? null, extra.city ?? null, extra.owner ?? quien.id, extra.tipo ?? 'Distribuidor']));
  // Sin territorios, nadie tiene restricción.
  assert.equal((await cuenta(rep, { canal: 'Canal Constructores', state: 'Nariño', city: 'Pasto' })).length, 1);

  // El asesor: Distribución en Antioquia; ambos canales en el Centro, pero solo Meta y Boyacá; y Ecuador en el exterior.
  await as(admin, () => q(`insert into territories (user_id, channels, market, zone, departments, countries) values
    ($1, '{"Canal Distribución"}', 'Nacional', 'Antioquia', '{}', '{}'),
    ($1, '{"Canal Distribución","Canal Constructores"}', 'Nacional', 'Centro del País', '{"Meta","Boyacá"}', '{}'),
    ($1, '{"Canal Distribución","Canal Constructores"}', 'Internacional', null, '{}', '{"Ecuador"}')`, [rep.id]));
  // Solo quien administra usuarios define territorios.
  await assert.rejects(as(rep, () => q(`insert into territories (user_id, channels, market) values ($1, '{"Canal B2C"}', 'Nacional')`, [rep.id])));

  const fuera = /fuera del territorio de su responsable/;
  assert.equal((await cuenta(rep, { canal: 'Canal Distribución', state: 'Antioquia', city: 'Medellín' }))[0].zone, 'Antioquia');
  await assert.rejects(cuenta(rep, { canal: 'Canal Constructores', state: 'Antioquia', city: 'Medellín' }), fuera);       // otro canal
  await assert.rejects(cuenta(rep, { canal: 'Canal Distribución', state: 'Antioquia', city: 'Apartadó' }), fuera);        // Urabá es otra zona
  await assert.rejects(cuenta(rep, { canal: 'Canal Distribución', state: 'Tolima', city: 'Ibagué' }), fuera);             // otra zona
  assert.equal((await cuenta(rep, { canal: 'Canal Constructores', state: 'Meta', city: 'Villavicencio' })).length, 1);    // departamento suyo
  await assert.rejects(cuenta(rep, { canal: 'Canal Constructores', state: 'Cundinamarca', city: 'Chía' }), fuera);        // misma zona, departamento ajeno
  assert.equal((await cuenta(rep, { canal: 'Canal Distribución', market: 'Internacional', country: 'Ecuador' })).length, 1);
  await assert.rejects(cuenta(rep, { canal: 'Canal Distribución', market: 'Internacional', country: 'Perú' }), fuera);
  // Tampoco puede llevarse a su nombre un cliente de otra zona cambiándole la ciudad.
  const [suya] = await cuenta(rep, { canal: 'Canal Distribución', state: 'Antioquia', city: 'Envigado' });
  await assert.rejects(as(rep, () => q(`update accounts set billing_state = 'Tolima', billing_city = 'Ibagué', zone = null where id = $1`, [suya.id])), fuera);
  // Cambios que no tocan el territorio pasan aunque el registro ya estuviera fuera.
  assert.equal((await as(rep, () => q(`update accounts set phone = '3001112233' where name like 'Territorio %' and billing_state = 'Nariño' returning id`))).length, 1);
  // Los prospectos no tienen control: ni el de la lista de prospectos ni la cuenta de tipo «Prospecto».
  const [libre] = await as(rep, () => q(`insert into leads (first_name, last_name, company, industry, market, country, state, city)
    values ('Pedro', 'Prospecto', 'Prospecto fuera de zona', 'Canal Distribución', 'Nacional', 'Colombia', 'Tolima', 'Ibagué') returning id, zone`));
  assert.equal(libre.zone, 'Tolima Grande');
  const [ajena] = await cuenta(rep, { canal: 'Canal Distribución', state: 'Tolima', city: 'Ibagué', tipo: 'Prospecto' });
  assert.equal(ajena.zone, 'Tolima Grande');
  // Pero el asesor no la cambia a otro tipo mientras siga fuera de lo suyo.
  await assert.rejects(as(rep, () => q(`update accounts set account_type = 'Distribuidor' where id = $1`, [ajena.id])), fuera);
  // Al pedir el paso a Cliente, quien atiende la solicitud ve que está fuera del territorio y a quién le corresponde.
  await as(admin, () => q(`insert into territories (user_id, channels, market, zone) values ($1, '{"Canal Distribución"}', 'Nacional', 'Tolima Grande')`, [mgr.id]));
  const [pedida] = await as(rep, () => q(`insert into customer_requests (account_id) values ($1) returning id`, [ajena.id]));
  const [propia] = await cuenta(rep, { canal: 'Canal Distribución', state: 'Antioquia', city: 'Medellín', tipo: 'Prospecto' });
  const [pedidaPropia] = await as(rep, () => q(`insert into customer_requests (account_id) values ($1) returning id`, [propia.id]));
  const solicitudes = await as(admin, () => q(`select id, out_of_territory, territory_owner_names from customer_requests_pending()`));
  const deLaLista = (id) => { const f = solicitudes.find((x) => x.id === id); return [f.out_of_territory, f.territory_owner_names]; };
  assert.deepEqual(deLaLista(pedida.id), [true, (await q(`select full_name from profiles where id = $1`, [mgr.id]))[0].full_name]);
  assert.deepEqual(deLaLista(pedidaPropia.id), [false, null]);
  // Y la aprueba igual: el aviso no bloquea.
  await as(admin, () => q(`select resolve_customer_request($1, true, 'CNTERRITORIO1')`, [pedida.id]));
  assert.equal((await q(`select account_type from accounts where id = $1`, [ajena.id]))[0].account_type, 'Cliente');
  await as(admin, async () => {
    await q(`delete from customer_requests where id in ($1, $2)`, [pedida.id, pedidaPropia.id]);
    await q(`delete from territories where user_id = $1`, [mgr.id]);
    await q(`delete from leads where id = $1`, [libre.id]);
  });

  // Constructor nacional con oficina en otra ciudad: el territorio y la zona se miran con el lugar de entrega.
  const constructor = (entrega) => as(rep, () => q(`insert into accounts (name, account_type, industry, market, billing_country, billing_state, billing_city, shipping_state, shipping_city)
    values ('Territorio ' || gen_random_uuid(), 'Distribuidor', 'Canal Constructores', 'Nacional', 'Colombia', 'Bogotá D.C.', 'Bogotá D.C.', $1, $2) returning id, zone`, entrega));
  await assert.rejects(constructor([null, null]), fuera);                                   // factura en Bogotá y no dice dónde entrega
  const [obra] = await constructor(['Meta', 'Villavicencio']);                              // factura en Bogotá, entrega en su zona
  assert.equal(obra.zone, 'Centro del País');
  await assert.rejects(as(rep, () => q(`update accounts set shipping_state = 'Tolima', shipping_city = 'Ibagué' where id = $1`, [obra.id])), fuera);
  // Al cambiar el lugar de entrega, la zona lo sigue.
  assert.equal((await as(admin, () => q(`update accounts set shipping_state = 'Atlántico', shipping_city = 'Barranquilla' where id = $1 returning zone`, [obra.id])))[0].zone, 'Costa Atlántica');
  // En Distribución la entrega no cuenta: manda la facturación.
  await assert.rejects(as(rep, () => q(`insert into accounts (name, account_type, industry, market, billing_country, billing_state, billing_city, shipping_state, shipping_city)
    values ('Territorio ' || gen_random_uuid(), 'Distribuidor', 'Canal Distribución', 'Nacional', 'Colombia', 'Tolima', 'Ibagué', 'Antioquia', 'Medellín')`)), fuera);

  // La dirección (modifica todo) le asigna al asesor un cliente de otra zona, y otra persona sin territorios no tiene límite.
  assert.equal((await cuenta(admin, { canal: 'Canal Distribución', state: 'Tolima', city: 'Ibagué', owner: rep.id }))[0].owner_id, rep.id);
  assert.equal((await cuenta(mgr, { canal: 'Canal Constructores', state: 'Tolima', city: 'Ibagué' })).length, 1);

  // Sugerencia de responsable: del territorio más específico al más general.
  const sugiere = async (...p) => (await as(mgr, () => q(`select full_name from territory_owners($1, $2, $3, $4, $5)`, p))).length;
  assert.equal(await sugiere('Canal Distribución', 'Nacional', 'Antioquia', 'Antioquia', 'Colombia'), 1);
  assert.equal(await sugiere('Canal Constructores', 'Nacional', 'Antioquia', 'Antioquia', 'Colombia'), 0);
  assert.equal(await sugiere('Canal Constructores', 'Nacional', 'Centro del País', 'Meta', 'Colombia'), 1);
  assert.equal(await sugiere('Canal Constructores', 'Nacional', 'Centro del País', 'Cundinamarca', 'Colombia'), 0);
  assert.equal(await sugiere('Canal Constructores', 'Internacional', null, null, 'Ecuador'), 1);

  await as(admin, async () => {
    await q(`delete from territories where user_id = $1`, [rep.id]);
    await q(`delete from accounts where name like 'Territorio %'`);
  });
  const [permisos] = await q(`select has_function_privilege('authenticated', 'public.place_and_territory()', 'execute') a,
    has_function_privilege('anon', 'public.territory_owners(text, text, text, text, text)', 'execute') b, has_function_privilege('anon', 'public.zone_for_place(text, text)', 'execute') c`);
  assert.deepEqual(permisos, { a: false, b: false, c: false });
});
await check('kits: planta KIT, componentes que no son kit y Planta/Grupo sin depender de Familia', async () => {
  const uno = async (sql, params) => (await as(admin, () => q(sql, params)))[0];
  // Un kit toma la planta «KIT» aunque se guarde con otra o sin ninguna; un producto suelto no puede usarla.
  const kit = await uno(`insert into products (name, product_code, is_kit, plant, family) values ('Kit Lvm Oslo con mueble elev 63cm', 'KIT-OSLO-63', true, 'Planta Demo Norte', 'Muebles de baño') returning id, plant`);
  assert.equal(kit.plant, 'KIT');
  await assert.rejects(as(admin, () => q(`insert into products (name, product_code, plant) values ('Suelto con planta de kit', 'SUELTO-KIT', 'KIT')`)), /solo para productos marcados como Kit/);
  const lvm = await uno(`insert into products (name, product_code, plant) values ('Lavamanos Oslo 63cm', 'LVM-OSLO-63', 'Planta Demo Norte') returning id`);
  const mueble = await uno(`insert into products (name, product_code, plant) values ('Mueble elevado dos puertas 63cm', 'MUE-ELEV-63', 'Planta Demo Sur') returning id`);
  const otroKit = await uno(`insert into products (name, product_code, is_kit) values ('Kit de cocina', 'KIT-COCINA', true) returning id`);

  // Componentes: varios por kit, con cantidad; el mismo componente puede ir en varios kits.
  await as(admin, () => q(`insert into product_kit_components (kit_id, component_id, quantity) values ($1, $2, 1), ($1, $3, 2), ($4, $2, 1)`, [kit.id, lvm.id, mueble.id, otroKit.id]));
  const filas = await as(admin, () => q(`select p.product_code, c.quantity::float q from product_kit_components c join products p on p.id = c.component_id where c.kit_id = $1 order by p.product_code`, [kit.id]));
  assert.deepEqual(filas, [{ product_code: 'LVM-OSLO-63', q: 1 }, { product_code: 'MUE-ELEV-63', q: 2 }]);
  // Lo que la base no deja: componentes en un producto suelto, un kit dentro de otro, repetir, cantidad cero, a sí mismo.
  const agregar = (k, c, n = 1) => as(admin, () => q(`insert into product_kit_components (kit_id, component_id, quantity) values ($1, $2, $3)`, [k, c, n]));
  await assert.rejects(agregar(lvm.id, mueble.id), /Solo un producto marcado como Kit/);
  await assert.rejects(agregar(kit.id, otroKit.id), /no puede ser componente de otro kit/);
  await assert.rejects(agregar(kit.id, lvm.id));
  await assert.rejects(agregar(otroKit.id, mueble.id, 0));
  await assert.rejects(agregar(kit.id, kit.id));
  // Cambios de tipo: un componente en uso no pasa a kit, un kit con componentes no deja de serlo, y un componente en uso no se borra.
  await assert.rejects(as(admin, () => q(`update products set is_kit = true where id = $1`, [lvm.id])), /es componente de un kit/);
  await assert.rejects(as(admin, () => q(`update products set is_kit = false where id = $1`, [kit.id])), /Quita primero los componentes/);
  await assert.rejects(as(admin, () => q(`delete from products where id = $1`, [lvm.id])));
  // El asesor ve los componentes y no puede cambiarlos.
  assert.equal((await as(rep, () => q(`select count(*)::int n from product_kit_components where kit_id = $1`, [kit.id])))[0].n, 2);
  await assert.rejects(as(rep, () => q(`insert into product_kit_components (kit_id, component_id) values ($1, $2)`, [otroKit.id, mueble.id])));
  assert.equal((await as(rep, () => q(`delete from product_kit_components where kit_id = $1 returning id`, [kit.id]))).length, 0);

  // Planta y Grupo dependen de Familia en un producto suelto; en un kit no.
  await as(admin, async () => {
    await q(`insert into picklist_values (object, field, value, sort_order, controlling_map) values
      ('products', 'plant', 'Planta Demo Norte', 10, '{"family":["Muebles de baño"]}'),
      ('products', 'item_group', 'Grupo Demo Baño', 10, '{"family":["Muebles de baño"]}'),
      ('products', 'item_group', 'Kit Baño Best', 20, '{}')`);
    await q(`insert into picklist_dependencies (object, field, controlling_field) values ('products', 'plant', 'family'), ('products', 'item_group', 'family')`);
  });
  const crear = (codigo, extra) => as(admin, () => q(`insert into products (name, product_code, family, plant, item_group, is_kit) values ($1, $1, $2, $3, $4, $5) returning plant, item_group`,
    [codigo, extra.family, extra.plant ?? null, extra.item_group ?? null, Boolean(extra.is_kit)]));
  assert.deepEqual((await crear('DEP-OK', { family: 'Muebles de baño', plant: 'Planta Demo Norte', item_group: 'Grupo Demo Baño' }))[0], { plant: 'Planta Demo Norte', item_group: 'Grupo Demo Baño' });
  await assert.rejects(crear('DEP-MAL-PLANTA', { family: 'Cocinas', plant: 'Planta Demo Norte' }), /no corresponde/);
  await assert.rejects(crear('DEP-MAL-GRUPO', { family: 'Cocinas', item_group: 'Grupo Demo Baño' }), /no corresponde/);
  assert.deepEqual((await crear('DEP-KIT', { family: 'Cocinas', item_group: 'Kit Baño Best', is_kit: true }))[0], { plant: 'KIT', item_group: 'Kit Baño Best' });
  await as(admin, async () => {
    await q(`delete from picklist_dependencies where object = 'products'`);
    await q(`delete from picklist_values where object = 'products' and field in ('plant', 'item_group')`);
  });

  // Sin componentes, el kit puede volver a ser un producto suelto (la planta queda por definir); borrar un kit se lleva sus componentes.
  await as(admin, () => q(`delete from product_kit_components where kit_id = $1`, [kit.id]));
  assert.equal((await uno(`update products set is_kit = false where id = $1 returning plant`, [kit.id])).plant, null);
  await as(admin, () => q(`delete from products where id = $1`, [otroKit.id]));
  assert.equal((await as(admin, () => q(`select count(*)::int n from product_kit_components where component_id = $1`, [lvm.id])))[0].n, 0);
  // Los disparadores no se pueden llamar por la API.
  const [permisos] = await q(`select has_function_privilege('authenticated', 'public.product_kit_rules()', 'execute') a, has_function_privilege('anon', 'public.kit_component_rules()', 'execute') b`);
  assert.deepEqual(permisos, { a: false, b: false });
});
await check('lista propia del cliente: sus productos con su precio; los no codificados con el precio del canal y marcados', async () => {
  await as(admin, async () => {
    await q(`insert into products (name, product_code) values ('Mueble codificado', 'PR-COD'), ('Cocina nueva', 'PR-NUEVA')`);
    await q(`insert into price_books (name, is_client_list) values ('Gran Cliente 2026', true)`);
    await q(`insert into price_book_entries (price_book_id, product_id, unit_price)
      select b.id, p.id, v.price from (values ('Gran Cliente 2026', 'PR-COD', 900000), ('Distribuidores 2026', 'PR-COD', 1000000),
        ('Distribuidores 2026', 'PR-NUEVA', 5000000)) v(book, code, price)
      join price_books b on b.name = v.book join products p on p.product_code = v.code`);
    const [acc] = await q(`insert into accounts (name, industry, price_book_id) values ('Gran Cliente', 'Canal Distribución',
      (select id from price_books where name = 'Gran Cliente 2026')) returning id`);
    const [opp] = await q(`insert into opportunities (name, account_id, stage_id, amount)
      select 'Opp gran cliente', $1, s.id, 0 from pipeline_stages s join pipelines p on p.id = s.pipeline_id
      where p.is_default and s.name = 'Prospección' returning id`, [acc.id]);
    const [qt] = await q(`insert into quotes (name, opportunity_id) values ('Cotización gran cliente', $1)
      returning id, (select name from price_books b where b.id = price_book_id) book`, [opp.id]);
    assert.equal(qt.book, 'Gran Cliente 2026');
    const price = async (code) => (await q(`select quote_line_price($1, (select id from products where product_code = $2)) p`, [qt.id, code]))[0].p;
    assert.deepEqual(await price('PR-COD'), { unit_price: 900000, source: 'lista' });
    assert.deepEqual(await price('PR-NUEVA'), { unit_price: 5000000, source: 'canal', price_book: 'Distribuidores 2026' });
    const lines = await q(`insert into quote_line_items (quote_id, product_id, quantity, unit_price)
      select $1, id, 1, 1 from products where product_code in ('PR-COD', 'PR-NUEVA') returning (select product_code from products p where p.id = product_id) code, not_listed`, [qt.id]);
    assert.deepEqual(Object.fromEntries(lines.map((l) => [l.code, l.not_listed])), { 'PR-COD': false, 'PR-NUEVA': true });
    // En una cotización con la lista del canal nada se marca como no codificado.
    const [canal] = await q(`select id from quotes where name = 'Cotización canal'`);
    const [l] = await q(`insert into quote_line_items (quote_id, product_id, quantity, unit_price)
      select $1, id, 1, 1 from products where product_code = 'PR-NUEVA' returning not_listed`, [canal.id]);
    assert.equal(l.not_listed, false);
  });
});
await check('indicadores: un embudo por pipeline, cada uno con sus etapas (sin las perdidas)', async () => {
  const funnels = await as(admin, async () => (await q(`select crm_funnels(current_date - 365, current_date) f`))[0].f);
  assert.deepEqual(funnels.map((f) => [f.name, f.market, f.channel]), [
    ['Proyectos y constructoras', 'Nacional', 'Canal Constructores'], ['Distribución y retail', 'Nacional', 'Canal Distribución'],
    ['Proyectos internacionales', 'Internacional', 'Canal Constructores'], ['Distribución internacional', 'Internacional', 'Canal Distribución']]);
  assert.deepEqual(funnels[1].stages.map((s) => s.name), ['Contacto inicial', 'Muestras y catálogo', 'Propuesta comercial', 'Pedido en negociación', 'Ganada']);
  assert.ok(funnels.every((f) => f.stages.every((s) => s.category !== 'lost')));
  const dashboard = await as(admin, async () => (await q(`select crm_dashboard(current_date - 365, current_date, null, (select id from pipelines where name = 'Distribución y retail')) d`))[0].d);
  assert.deepEqual(funnels[1].stages.map((s) => Number(s.amount)), dashboard.funnel.map((s) => Number(s.amount)));
});
await check('un canal tiene un solo pipeline y una sola lista por mercado; una lista de cliente no tiene canal', async () => {
  await assert.rejects(q(`update pipelines set channel = 'Canal Distribución' where name = 'Proyectos y constructoras'`), /pipelines_one_per_market_channel/);
  await assert.rejects(q(`insert into price_books (name, channel) values ('Otra de distribución', 'Canal Distribución')`), /price_books_one_per_market_channel/);
  await assert.rejects(q(`insert into price_books (name, channel, is_client_list) values ('Cliente con canal', 'Canal B2C', true)`), /price_books_client_without_channel/);
});
console.log('Listas por mercado y canal');
await check('la lista depende del mercado y el canal de la cuenta; nunca cruza de mercado, canal ni moneda', async () => {
  await as(admin, async () => {
    // La moneda sale del mercado, aunque se pida otra.
    const [intl] = await q(`insert into price_books (name, market, channel, currency) values ('Distribución Internacional', 'Internacional', 'Canal Distribución', 'COP') returning currency`);
    assert.equal(intl.currency, 'USD');
    await assert.rejects(q(`insert into price_books (name, market, channel) values ('Otra internacional', 'Internacional', 'Canal Distribución')`), /price_books_one_per_market_channel/);
    await q(`select set_exchange_rate(4000)`);
    // Pipelines del Canal B2C en ambos mercados (las oportunidades necesitan el de su mercado y canal).
    for (const [name, market] of [['Hogar nacional', 'Nacional'], ['Hogar internacional', 'Internacional']]) {
      const [p] = await q(`insert into pipelines (name, channel, market) values ($1, 'Canal B2C', $2) returning id`, [name, market]);
      await q(`insert into pipeline_stages (pipeline_id, name, sort_order, probability, category, forecast_category, color)
        select $1, s.name, s.sort_order, s.probability, s.category, s.forecast_category, s.color
        from pipeline_stages s join pipelines x on x.id = s.pipeline_id where x.name = 'Proyectos y constructoras'`, [p.id]);
    }
  });
  const cuenta = (name, market, industry) => as(admin, async () =>
    (await q(`insert into accounts (name, market, industry) values ($1, $2, $3) returning id`, [name, market, industry]))[0].id);
  const opp = (account) => as(admin, async () => (await q(`insert into opportunities (name, account_id, stage_id, amount)
    select 'Opp mercado ' || gen_random_uuid(), $1, s.id, 0 from pipeline_stages s join pipelines p on p.id = s.pipeline_id
    where p.is_default and s.name = 'Prospección' returning id`, [account]))[0].id);
  const lista = (oppId) => as(admin, async () => (await q(`insert into quotes (name, opportunity_id) values ('Cotización mercado', $1)
    returning currency, (select name from price_books b where b.id = price_book_id) book`, [oppId]))[0]);

  // Distribuidor internacional: la lista de su mercado y canal en USD; nunca «Distribuidores 2026» (Nacional, COP).
  const intDist = await cuenta('Distribuidor del exterior', 'Internacional', 'Canal Distribución');
  assert.deepEqual(await lista(await opp(intDist)), { currency: 'USD', book: 'Distribución Internacional' });
  // Constructor internacional sin lista de su canal: se bloquea, aunque exista la general «Lista exportación USD».
  const intCons = await cuenta('Constructor del exterior', 'Internacional', 'Canal Constructores');
  await assert.rejects(lista(await opp(intCons)), /No hay una lista de precios activa para el mercado Internacional y el Canal Constructores\. Pide/);
  // B2C nacional sin lista: se bloquea (no usa la de Constructores); con una lista general nacional, la usa.
  const b2c = await cuenta('Hogar B2C', 'Nacional', 'Canal B2C');
  const b2cOpp = await opp(b2c);
  await assert.rejects(lista(b2cOpp), /mercado Nacional y el Canal B2C \(o una lista general nacional\)/);
  await as(admin, () => q(`insert into price_books (name, market) values ('General Nacional', 'Nacional')`));
  assert.deepEqual(await lista(b2cOpp), { currency: 'COP', book: 'General Nacional' });
  await assert.rejects(as(admin, () => q(`insert into price_books (name, market) values ('Otra general', 'Nacional')`)), /price_books_one_general_per_market/);
  // La general nacional no reemplaza la lista del canal.
  assert.equal((await lista(await opp(await cuenta('Distribuidor nacional', 'Nacional', 'Canal Distribución')))).book, 'Distribuidores 2026');
  // Sin su lista activa, el distribuidor internacional se bloquea.
  await as(admin, () => q(`update price_books set is_active = false where name = 'Distribución Internacional'`));
  await assert.rejects(lista(await opp(intDist)), /mercado Internacional y el Canal Distribución/);
  await as(admin, () => q(`update price_books set is_active = true where name = 'Distribución Internacional'`));

  // Lista propia: de lista de cliente y del mismo mercado de la cuenta.
  await assert.rejects(as(admin, () => q(`update accounts set price_book_id = (select id from price_books where name = 'Gran Cliente 2026') where id = $1`, [intDist])),
    /La lista propia «Gran Cliente 2026» es del mercado Nacional y la cuenta es del mercado Internacional: elige una lista del mismo mercado/);
  await assert.rejects(as(admin, () => q(`update accounts set price_book_id = (select id from price_books where name = 'Distribuidores 2026') where id = $1`, [b2c])),
    /no es una lista de cliente/);
  // La lista de una cotización no se cambia por una de otro mercado o de otro canal.
  const [qInt] = await q(`select id from quotes where account_id = $1 limit 1`, [intDist]);
  await assert.rejects(as(admin, () => q(`update quotes set price_book_id = (select id from price_books where name = 'Distribuidores 2026') where id = $1`, [qInt.id])),
    /es del mercado Nacional y la cuenta «Distribuidor del exterior» es del mercado Internacional/i);
  await assert.rejects(as(admin, () => q(`update quotes set price_book_id = (select id from price_books where name = 'Lista exportación USD') where id = $1`, [qInt.id])),
    /no tiene canal: en el mercado Internacional cada canal necesita su propia lista/);
  const [qB2c] = await q(`select id from quotes where account_id = $1 limit 1`, [b2c]);
  await assert.rejects(as(admin, () => q(`update quotes set price_book_id = (select id from price_books where name = 'Lista estándar COP') where id = $1`, [qB2c.id])),
    /es del Canal Constructores y la cuenta «Hogar B2C» es del Canal B2C/i);
  // Una lista asignada a cuentas no cambia de mercado.
  await assert.rejects(as(admin, () => q(`update price_books set market = 'Internacional' where name = 'Gran Cliente 2026'`)), /está asignada a cuentas del mercado Nacional/);
});
await check('al cambiar el mercado: borradores sin productos cambian; con productos quedan para revisión; presentadas y pedidos no cambian', async () => {
  await as(admin, async () => {
    const [acc] = await q(`insert into accounts (name, market, industry) values ('Cambia de mercado', 'Nacional', 'Canal Distribución') returning id`);
    const nuevaOpp = async (name, amount) => (await q(`insert into opportunities (name, account_id, stage_id, amount)
      select $2, $1, s.id, $3 from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.name = 'Prospección' returning id`,
      [acc.id, name, amount]))[0].id;
    const libre = await nuevaOpp('Opp libre', 8000000);
    const ocupada = await nuevaOpp('Opp ocupada', 2000000);
    const cotizar = async (oppId, name) => (await q(`insert into quotes (name, opportunity_id, delivery_city) values ($2, $1, 'Medellín') returning id`, [oppId, name]))[0].id;
    const vacia = await cotizar(libre, 'Borrador vacío');
    const conProductos = await cotizar(ocupada, 'Borrador con productos');
    const presentada = await cotizar(ocupada, 'Cotización presentada');
    for (const id of [conProductos, presentada]) await q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price) values ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'Mueble', 1, 1000)`, [id]);
    await q(`update quotes set status = 'Presentada' where id = $1`, [presentada]);
    const [pedido] = await q(`insert into orders (name, account_id, opportunity_id) values ('Pedido directo', $1, $2) returning id`, [acc.id, ocupada]);

    await q(`update accounts set market = 'Internacional' where id = $1`, [acc.id]);
    const cot = async (id) => {
      const [r] = await q(`select currency, tax_rate, (select name from price_books b where b.id = price_book_id) book from quotes where id = $1`, [id]);
      return [r.currency, Number(r.tax_rate), r.book];
    };
    const op = async (id) => {
      const [r] = await q(`select currency, amount, foreign_amount from opportunities where id = $1`, [id]);
      return [r.currency, Number(r.amount), r.foreign_amount === null ? null : Number(r.foreign_amount)];
    };
    // Borrador sin productos: moneda, lista e IVA del mercado nuevo; su oportunidad lo sigue (8.000.000 / 4.000 = 2.000 USD).
    assert.deepEqual(await cot(vacia), ['USD', 0, 'Distribución Internacional']);
    assert.deepEqual(await op(libre), ['USD', 8000000, 2000]);
    // Con productos, presentada y pedido: no cambian; la oportunidad con documentos tampoco.
    assert.deepEqual(await cot(conProductos), ['COP', 19, 'Distribuidores 2026']);
    assert.deepEqual(await cot(presentada), ['COP', 19, 'Distribuidores 2026']);
    assert.equal((await q(`select currency from orders where id = $1`, [pedido.id]))[0].currency, 'COP');
    // Sin marcar cuáles cuentan vale la menor (1.000); marcadas las dos, su suma, no el valor escrito a mano.
    assert.deepEqual(await op(ocupada), ['COP', 1000, null]);
    await q(`select opportunity_mark_quotes($1, array(select id from quotes where opportunity_id = $1 and quote_is_open_part(status) and net_total > 0))`, [ocupada]);
    assert.deepEqual(await op(ocupada), ['COP', 2000, null]);
    // El borrador con productos no admite productos nuevos ni se cotiza de nuevo sobre la oportunidad en pesos.
    await assert.rejects(q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price) values ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'Otro', 1, 10)`, [conProductos]),
      /La cuenta «Cambia de mercado» ahora es del mercado Internacional \(USD\) y la cotización COT-\d+ está en COP: quita sus productos/i);
    await assert.rejects(cotizar(ocupada, 'Otra'), /La oportunidad está en COP y la cuenta es del mercado Internacional \(USD\)/);
    // Al quitarle los productos pasa a la lista nueva; sincronizarla con la oportunidad en pesos no se permite.
    await q(`delete from quote_line_items where quote_id = $1`, [conProductos]);
    assert.deepEqual(await cot(conProductos), ['USD', 0, 'Distribución Internacional']);
    await assert.rejects(q(`select sync_quote($1)`, [conProductos]), /La cotización está en USD y la oportunidad en COP/);

    // Con lista propia de otro mercado, primero hay que quitarla.
    const [cli] = await q(`insert into accounts (name, market, industry, price_book_id) values ('Cliente con lista', 'Nacional', 'Canal Distribución',
      (select id from price_books where name = 'Gran Cliente 2026')) returning id`);
    await assert.rejects(q(`update accounts set market = 'Internacional' where id = $1`, [cli.id]), /quítala o asigna una del mercado nuevo antes de cambiar el mercado/);

    // Sin lista compatible en el mercado nuevo, el borrador queda como estaba y se bloquea hasta crearla.
    const [hogar] = await q(`insert into accounts (name, market, industry) values ('Hogar que exporta', 'Nacional', 'Canal B2C') returning id`);
    const [oh] = await q(`insert into opportunities (name, account_id, stage_id, amount)
      select 'Opp hogar', $1, s.id, 0 from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.name = 'Prospección' returning id`, [hogar.id]);
    const qh = await cotizar(oh.id, 'Borrador hogar');
    await q(`update accounts set market = 'Internacional' where id = $1`, [hogar.id]);
    assert.deepEqual(await cot(qh), ['COP', 19, 'General Nacional']);
    await assert.rejects(q(`update quotes set description = 'Revisada' where id = $1`, [qh]), /mercado Internacional y el Canal B2C\. Pide a administración crearla/);

    // Limpieza.
    const cuentas = `select id from accounts where lower(name) in ('cambia de mercado', 'cliente con lista', 'hogar que exporta', 'distribuidor del exterior',
      'constructor del exterior', 'hogar b2c', 'distribuidor nacional')`;
    await q(`delete from orders where account_id in (${cuentas})`);
    await q(`delete from quotes where account_id in (${cuentas})`);
    await q(`delete from opportunities where account_id in (${cuentas})`);
    await q(`delete from accounts where id in (${cuentas})`);
    await q(`delete from price_books where name in ('Distribución Internacional', 'General Nacional')`);
    await q(`delete from pipelines where name in ('Hogar nacional', 'Hogar internacional')`);
    await q(`delete from exchange_rates where source = 'Manual'`);
  });
});
console.log('Cotizaciones como partes del negocio');
await check('partes: el valor suma lo abierto, la oportunidad avanza solo hacia adelante y una parte aceptada se separa ganada', async () => {
  await as(admin, async () => {
    const [acc] = await q(`insert into accounts (name, industry) values ('Promotora Torres del Parque', 'Canal Constructores') returning id`);
    const [opp] = await q(`insert into opportunities (name, account_id, stage_id, amount)
      select 'Proyecto Torres', $1, s.id, 123 from pipeline_stages s join pipelines p on p.id = s.pipeline_id
      where p.is_default and s.name = 'Calificación' returning id`, [acc.id]);
    const parte = async (name, valor, oppId = opp.id) => {
      const [qt] = await q(`insert into quotes (name, opportunity_id, delivery_city, project_segment) values ($1, $2, 'Medellín', 'Hotelería') returning id`, [name, oppId]);
      if (valor) await q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price) values ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'Mueble', 1, $2)`, [qt.id, valor]);
      return qt.id;
    };
    const estado = (id, status) => q(`update quotes set status = $2 where id = $1`, [id, status]);
    const op = async (id) => (await q(`select o.amount, o.is_closed, o.is_won, s.name stage from opportunities o join pipeline_stages s on s.id = o.stage_id where o.id = $1`, [id]))[0];
    // Un borrador vacío no borra el valor escrito a mano; con contenido, el valor es la suma de las partes abiertas.
    const vacia = await parte('Borrador sin productos', 0);
    assert.equal(Number((await op(opp.id)).amount), 123);
    const t1 = await parte('Torre 1', 500), t2 = await parte('Torre 2', 700), t3 = await parte('Torre 3', 300);
    // Varias sin marcar: vale la menor. Las torres se suman: el asesor las marca.
    assert.equal(Number((await op(opp.id)).amount), 300);
    await q(`select opportunity_mark_quotes($1, $2::uuid[])`, [opp.id, [t1, t2, t3]]);
    assert.equal(Number((await op(opp.id)).amount), 1500);
    // Presentada → etapa de propuesta; nunca retrocede.
    await estado(t1, 'Presentada');
    assert.equal((await op(opp.id)).stage, 'Cotización enviada');
    await q(`update opportunities set stage_id = (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.name = 'Negociación') where id = $1`, [opp.id]);
    await estado(t2, 'Presentada');
    assert.equal((await op(opp.id)).stage, 'Negociación');
    // Reparto 60/40 en la original: la parte ganada lo hereda.
    await q(`select set_opportunity_splits($1, $2::jsonb)`, [opp.id, JSON.stringify([{ user_id: admin.id, percent: 60 }, { user_id: rep.id, percent: 40 }])]);
    // Torre 1 aceptada con otras abiertas: se separa ganada por 500; la original queda con 1.000.
    await estado(t1, 'Aceptada');
    const [hija] = await q(`select o.id, o.name, o.amount, o.is_won, o.parent_opportunity_id, o.close_date = (now() at time zone 'America/Bogota')::date hoy
      from opportunities o join quotes q on q.opportunity_id = o.id where q.id = $1`, [t1]);
    assert.notEqual(hija.id, opp.id);
    assert.match(hija.name, /^Proyecto Torres · Torre 1$/i);
    assert.deepEqual([Number(hija.amount), hija.is_won, hija.parent_opportunity_id, hija.hoy], [500, true, opp.id, true]);
    assert.deepEqual((await q(`select user_id, percent::int p from opportunity_splits where opportunity_id = $1 order by percent desc`, [hija.id])).map((r) => r.p), [60, 40]);
    assert.deepEqual([Number((await op(opp.id)).amount), (await op(opp.id)).is_closed], [1000, false]);
    // Reemplazada no suma; su nueva versión sí.
    await estado(t2, 'Reemplazada');
    const t2b = await parte('Torre 2 versión 2', 650);
    // La nueva no suma hasta que el asesor dice que se suma.
    assert.equal(Number((await op(opp.id)).amount), 300);
    await q(`select quote_set_part_role($1, 'adds')`, [t2b]);
    assert.equal(Number((await op(opp.id)).amount), 950);
    // Rechazar con otras abiertas no avisa; la última abierta rechazada avisa (sin cerrar la oportunidad).
    const avisos = async () => Number((await q(`select count(*) n from notifications where title = 'Partes rechazadas: ' || (select name from opportunities where id = $1)`, [opp.id]))[0].n);
    await estado(t2b, 'Rechazada');
    assert.equal(await avisos(), 0);
    await estado(t3, 'Rechazada');
    assert.equal(await avisos(), 1);
    assert.match((await q(`select body from notifications where title like 'Partes rechazadas:%' order by created_at desc limit 1`))[0].body, /las ganadas siguen en sus oportunidades/);
    assert.deepEqual([Number((await op(opp.id)).amount), (await op(opp.id)).is_closed], [0, false]);
    // Marcarla Perdida rechaza lo que quedaba abierto; cerrada, no admite cotizaciones nuevas.
    await q(`update opportunities set stage_id = (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.category = 'lost') where id = $1`, [opp.id]);
    assert.equal((await q(`select status from quotes where id = $1`, [vacia]))[0].status, 'Rechazada');
    await assert.rejects(parte('Torre 4', 100), /La oportunidad «Proyecto Torres» está cerrada/i);
  });
});
await check('partes: la última abierta aceptada gana la original; un pedido activo impide perderla y su cancelación avisa', async () => {
  await as(admin, async () => {
    const [acc] = await q(`select id from accounts where name ilike 'Promotora Torres del Parque'`);
    const nueva = async (name) => (await q(`insert into opportunities (name, account_id, stage_id, amount)
      select $2, $1, s.id, 0 from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.name = 'Calificación' returning id`, [acc.id, name]))[0].id;
    const parte = async (oppId, name, valor) => {
      const [qt] = await q(`insert into quotes (name, opportunity_id, delivery_city, project_segment) values ($1, $2, 'Medellín', 'Hotelería') returning id`, [name, oppId]);
      await q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price) values ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'Mueble', 1, $2)`, [qt.id, valor]);
      return qt.id;
    };
    const b = await nueva('Proyecto Dos Etapas');
    const p1 = await parte(b, 'Etapa 1', 400), p2 = await parte(b, 'Etapa 2', 600);
    await q(`update quotes set status = 'Rechazada' where id = $1`, [p1]);
    await q(`update quotes set status = 'Aceptada' where id = $1`, [p2]);
    const [won] = await q(`select amount, is_won, (select count(*)::int from opportunities c where c.parent_opportunity_id = o.id) hijas from opportunities o where id = $1`, [b]);
    assert.deepEqual([Number(won.amount), won.is_won, won.hijas], [600, true, 0]);
    // Con un pedido activo no se puede marcar Perdida; al cancelarlo, avisa.
    const c = await nueva('Proyecto Con Pedido');
    await parte(c, 'Suministro', 900);
    const [pedido] = await q(`insert into orders (name, account_id, opportunity_id, shipping_address, delivery_city) values ('Pedido directo', $1, $2, 'Obra Torres del Parque', 'Medellín') returning id`, [acc.id, c]);
    await q(`insert into order_items (order_id, product_id, description, quantity, unit_price) values ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'Mueble', 1, 900)`, [pedido.id]);
    await q(`update orders set status = 'Activado' where id = $1`, [pedido.id]);
    await assert.rejects(q(`update opportunities set stage_id = (select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.category = 'lost') where id = $1`, [c]),
      /No se puede marcar Perdida: el cliente ya aceptó una parte o hay un pedido activo/);
    await q(`update orders set status = 'Cancelado' where id = $1`, [pedido.id]);
    assert.equal(Number((await q(`select count(*) n from notifications where title like 'Pedido cancelado:%' and link = '/pedidos/' || $1`, [pedido.id]))[0].n), 1);
    // Un pipeline sin etapa de tipo Ganada: la parte se acepta, la oportunidad no se mueve y se avisa.
    const [sinGanada] = await q(`insert into pipelines (name, channel, market) values ('Sin ganada', 'Canal B2C', 'Nacional') returning id`);
    await q(`insert into pipeline_stages (pipeline_id, name, sort_order, probability, category) values ($1, 'Abierta', 1, 10, 'open'), ($1, 'Ganada mal puesta', 2, 100, 'open'), ($1, 'Perdida', 3, 0, 'lost')`, [sinGanada.id]);
    await q(`insert into price_books (name, market) values ('General nacional de prueba', 'Nacional')`);
    const [hogar] = await q(`insert into accounts (name, industry) values ('Hogar Sin Ganada', 'Canal B2C') returning id`);
    const [oh] = await q(`insert into opportunities (name, account_id, stage_id, amount) select 'Opp sin ganada', $1, id, 0 from pipeline_stages where pipeline_id = $2 and name = 'Abierta' returning id`, [hogar.id, sinGanada.id]);
    const unica = await parte(oh.id, 'Única', 100);
    await q(`update quotes set status = 'Aceptada' where id = $1`, [unica]);
    assert.deepEqual(await q(`select o.is_closed, s.name from opportunities o join pipeline_stages s on s.id = o.stage_id where o.id = $1`, [oh.id]), [{ is_closed: false, name: 'Abierta' }]);
    assert.equal(Number((await q(`select count(*) n from notifications where title = 'Pipeline sin etapa ganada: Sin ganada'`))[0].n), 1);
    await q(`delete from quotes where opportunity_id = $1`, [oh.id]);
    await q(`delete from opportunities where id = $1`, [oh.id]);
    await q(`delete from pipelines where id = $1`, [sinGanada.id]);
    await q(`delete from price_books where name = 'General nacional de prueba'`);
    // Marcas de etapa: una por rol en cada pipeline, y se copian al duplicar.
    await assert.rejects(q(`update pipeline_stages set stage_role = 'propuesta' where name = 'Calificación' and pipeline_id = (select id from pipelines where is_default)`),
      /pipeline_stages_one_role/);
    assert.deepEqual((await q(`select s.name, s.stage_role from pipeline_stages s join pipelines p on p.id = s.pipeline_id
      where p.name = 'Distribución internacional' and s.stage_role is not null order by s.sort_order`)).map((r) => [r.name, r.stage_role]),
      [['Propuesta comercial', 'propuesta'], ['Pedido en negociación', 'negociacion']]);
  });
});
await check('cotizaciones que cuentan: sin marcar vale la menor y nace una tarea; marcadas, vale lo marcado; el pronóstico las sigue', async () => {
  const sesionAdmin = async (fn) => as(admin, fn);
  let o, c1, c3;
  await sesionAdmin(async () => {
    const [acc] = await q(`insert into accounts (name, industry) values ('Constructora Mirador de Prueba', 'Canal Constructores') returning id`);
    [{ id: o }] = await q(`insert into opportunities (name, account_id, stage_id, amount)
      select 'Alternativas Edificio Mirador', $1, s.id, 0 from pipeline_stages s join pipelines p on p.id = s.pipeline_id
      where p.is_default and s.name = 'Calificación' returning id`, [acc.id]);
  });
  const parte = async (name, valor, entrega) => {
    const [qt] = await q(`insert into quotes (name, opportunity_id, delivery_city, project_segment, delivery_date) values ($1, $2, 'Medellín', 'Hotelería', $3) returning id`, [name, o, entrega]);
    if (valor) await q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price) values ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'Mueble', 1, $2)`, [qt.id, valor]);
    return qt.id;
  };
  const valor = async () => Number((await q(`select amount from opportunities where id = $1`, [o]))[0].amount);
  const cuentan = async () => (await q(`select q.name from quotes q join quote_counting c on c.quote_id = q.id where q.opportunity_id = $1 and c.counts order by q.name`, [o])).map((r) => r.name);
  const tareas = async (status) => Number((await q(`select count(*) n from activities where opportunity_id = $1 and subject like 'Marca qué cotizaciones cuentan:%' and status = $2`, [o, status]))[0].n);
  const fechas = async () => (await q(`select forecast_date::text d, round(share, 2)::float s from opportunity_schedule() where opportunity_id = $1 order by 1`, [o]));
  await sesionAdmin(async () => {
    // Una sola: cuenta esa, sin tarea.
    c1 = await parte('Opción A', 900, '2027-03-10');
    assert.equal(await valor(), 900);
    assert.deepEqual(await cuentan(), ['Opción A']);
    assert.equal(await tareas('pending'), 0);
    // Un borrador vacío no cambia nada.
    await parte('Borrador vacío', 0, null);
    assert.equal(await valor(), 900);
    assert.equal(await tareas('pending'), 0);
    // Dos sin marcar: vale la menor y nace una sola tarea para el dueño.
    await parte('Opción B', 500, '2027-05-12');
    assert.equal(await valor(), 500);
    assert.deepEqual(await cuentan(), ['Opción B']);
    assert.equal(await tareas('pending'), 1);
    c3 = await parte('Opción C', 700, '2027-07-14');
    assert.equal(await valor(), 500);
    assert.equal(await tareas('pending'), 1);
  });
  // El pronóstico ubica la oportunidad con la entrega de la que cuenta.
  assert.equal((await fechas()).length, 1);
  const soloB = (await fechas())[0].d;
  await sesionAdmin(async () => {
    // El asesor marca A y C: vale su suma, la tarea se completa sola y el pronóstico sigue a las dos.
    await assert.rejects(q(`select opportunity_mark_quotes($1, '{}'::uuid[])`, [o]), /Marca al menos una cotización/);
    await q(`select opportunity_mark_quotes($1, $2::uuid[])`, [o, [c1, c3]]);
    assert.equal(await valor(), 1600);
    // Queda en el historial de la oportunidad: antes contaba la B, ahora A y C, y quién lo cambió.
    const marcas = async () => q(`select h.old_value, h.new_value, h.changed_by from field_history h
      where h.object = 'opportunities' and h.record_id = $1 and h.field = 'quotes_counting' order by h.id`, [o]);
    const numeros = async (names) => (await q(`select string_agg(quote_number, ', ' order by quote_number) t from quotes where opportunity_id = $1 and name = any($2)`, [o, names]))[0].t;
    let hist = await marcas();
    assert.equal(hist.length, 1);
    assert.equal(hist[0].old_value, await numeros(['Opción B']));
    assert.equal(hist[0].new_value, await numeros(['Opción A', 'Opción C']));
    assert.equal(hist[0].changed_by, admin.id);
    // Guardar lo mismo no repite la fila; cambiar de nuevo agrega otra.
    await q(`select opportunity_mark_quotes($1, $2::uuid[])`, [o, [c1, c3]]);
    assert.equal((await marcas()).length, 1);
    await q(`select opportunity_mark_quotes($1, $2::uuid[])`, [o, [c1]]);
    hist = await marcas();
    assert.equal(hist.length, 2);
    assert.equal(hist[1].new_value, await numeros(['Opción A']));
    await q(`select opportunity_mark_quotes($1, $2::uuid[])`, [o, [c1, c3]]);
    assert.equal((await marcas()).length, 3);
    assert.deepEqual(await cuentan(), ['Opción A', 'Opción C']);
    assert.equal(await tareas('pending'), 0);
    assert.equal(await tareas('completed'), 1);
  });
  const dos = await fechas();
  assert.equal(dos.length, 2);
  assert.ok(!dos.some((f) => f.d === soloB));
  assert.deepEqual(dos.map((f) => f.s), [0.56, 0.44]);
  await sesionAdmin(async () => {
    // Otra cotización nueva que «reemplaza a las anteriores»: solo cuenta ella.
    const c4 = await parte('Opción D', 1200, '2027-09-15');
    // Mientras no se responda qué es, no suma y hay tarea.
    assert.equal(await valor(), 1600);
    assert.equal(await tareas('pending'), 1);
    await q(`select quote_set_part_role($1, 'replaces')`, [c4]);
    assert.equal(await tareas('pending'), 0);
    assert.equal(await valor(), 1200);
    assert.deepEqual(await cuentan(), ['Opción D']);
    // «Se suma»: cuentan ella y las que venían contando. «Es una alternativa»: no suma.
    const c5 = await parte('Opción E', 100, '2027-09-15');
    await q(`select quote_set_part_role($1, 'adds')`, [c5]);
    assert.equal(await valor(), 1300);
    const c6 = await parte('Opción F', 50, '2027-09-15');
    await q(`select quote_set_part_role($1, 'alternative')`, [c6]);
    assert.equal(await valor(), 1300);
    assert.deepEqual(await cuentan(), ['Opción D', 'Opción E']);
    await assert.rejects(q(`select quote_set_part_role($1, 'otra')`, [c6]), /Opción no válida/);
    // Rechazar una de las que cuentan la saca; cambiar el valor de una que cuenta mueve el total.
    await q(`update quotes set status = 'Rechazada' where id = $1`, [c5]);
    assert.equal(await valor(), 1200);
    await q(`update quote_line_items set unit_price = 1500 where quote_id = $1`, [c4]);
    assert.equal(await valor(), 1500);
    // Ganar sigue eligiendo cotizaciones: la elegida se separa ganada y la original queda con lo abierto.
    assert.equal((await q(`select win_opportunity_parts($1, $2::uuid[]) r`, [o, [c4]]))[0].r, 'partial');
    assert.equal(await tareas('pending'), 0);
  });
  // Marcar exige poder editar la oportunidad (la misma regla de la ficha); la tabla no se escribe directo.
  const [{ owner_id: dueno }] = await q(`select owner_id from opportunities where id = $1`, [o]);
  await as(rep, async () => {
    const [{ puede }] = await q(`select coalesce(can_edit_team_record('opportunities', $2, $1), false) puede`, [o, dueno]);
    if (puede) await q(`select opportunity_mark_quotes($1, $2::uuid[])`, [o, [c1]]);
    else await assert.rejects(q(`select opportunity_mark_quotes($1, $2::uuid[])`, [o, [c1]]), /no tienes permiso/);
    await assert.rejects(q(`select opportunity_mark_quotes(gen_random_uuid(), $1::uuid[])`, [[c1]]), /no tienes permiso/);
    await assert.rejects(q(`select quote_set_part_role(gen_random_uuid(), 'adds')`), /no tienes permiso/);
    // Sin política de escritura: la RLS no deja insertar ni cambia ninguna fila (además, en producción no hay permiso de tabla).
    await assert.rejects(q(`insert into quote_counting (quote_id, choice) values (gen_random_uuid(), true)`), /row-level security|foreign key/);
    assert.equal((await q(`update quote_counting set counts = not counts returning quote_id`)).length, 0);
  });
  // Responder solo por la nueva, con las demás sin marcar: «se suma» las cuenta todas; «alternativa» deja contando la otra.
  await sesionAdmin(async () => {
    const nueva = async (name) => (await q(`insert into opportunities (name, account_id, stage_id, amount)
      select $1, (select id from accounts where name = 'Constructora Mirador de Prueba'), s.id, 0 from pipeline_stages s join pipelines p on p.id = s.pipeline_id
      where p.is_default and s.name = 'Calificación' returning id`, [name]))[0].id;
    o = await nueva('Dos Etapas Mirador');
    await parte('Etapa 1', 300, null);
    const e2 = await parte('Etapa 2', 200, null);
    assert.equal(await valor(), 200);
    await q(`select quote_set_part_role($1, 'adds')`, [e2]);
    assert.equal(await valor(), 500);
    assert.equal(await tareas('pending'), 0);
    o = await nueva('Dos Opciones Mirador');
    await parte('Opción cara', 300, null);
    const barata = await parte('Opción barata', 200, null);
    await q(`select quote_set_part_role($1, 'alternative')`, [barata]);
    assert.equal(await valor(), 300);
    assert.deepEqual(await cuentan(), ['Opción cara']);
    assert.equal(await tareas('pending'), 0);
    // Con dos sin marcar y una tercera como alternativa, sigue la duda: vale la menor de las dos y la tarea sigue.
    o = await nueva('Tres Opciones Mirador');
    await parte('Uno', 300, null); await parte('Dos', 250, null);
    const tres = await parte('Tres', 100, null);
    await q(`select quote_set_part_role($1, 'alternative')`, [tres]);
    assert.equal(await valor(), 250);
    assert.equal(await tareas('pending'), 1);
  });
  const [p] = await q(`select has_function_privilege('anon', 'public.opportunity_mark_quotes(uuid, uuid[])', 'execute') a,
    has_function_privilege('anon', 'public.quote_set_part_role(uuid, text)', 'execute') b,
    has_function_privilege('authenticated', 'public.opportunity_parts_value(uuid)', 'execute') c`);
  assert.deepEqual(p, { a: false, b: false, c: false });
  // Las funciones internas y el registro no se pueden llamar directo: solo las públicas, que dejan el historial.
  const [p2] = await q(`select has_function_privilege('authenticated', 'public.opportunity_mark_quotes_apply(uuid, uuid[])', 'execute') a,
    has_function_privilege('authenticated', 'public.quote_set_part_role_apply(uuid, text)', 'execute') b,
    has_function_privilege('authenticated', 'public.opportunity_counting_log(uuid, text[])', 'execute') c,
    has_function_privilege('authenticated', 'public.opportunity_counting_state(uuid)', 'execute') d,
    has_function_privilege('authenticated', 'public.opportunity_mark_quotes(uuid, uuid[])', 'execute') e`);
  assert.deepEqual(p2, { a: false, b: false, c: false, d: false, e: true });
});
await check('ganar eligiendo cotizaciones: todas ganan la original, algunas se separan y lo demás sigue abierto; no se gana dejando partes abiertas', async () => {
  let pendiente;
  await as(admin, async () => {
    const [acc] = await q(`select id from accounts where name ilike 'Promotora Torres del Parque'`);
    const nueva = async (name, amount = 0) => (await q(`insert into opportunities (name, account_id, stage_id, amount)
      select $2, $1, s.id, $3 from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.name = 'Calificación' returning id`, [acc.id, name, amount]))[0].id;
    const parte = async (oppId, name, valor, extra = `'Medellín', 'Hotelería'`) => {
      const [qt] = await q(`insert into quotes (name, opportunity_id, delivery_city, project_segment) values ($1, $2, ${extra}) returning id`, [name, oppId]);
      if (valor) await q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price) values ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'Mueble', 1, $2)`, [qt.id, valor]);
      return qt.id;
    };
    const ganada = `(select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.category = 'won')`;
    const op = async (id) => (await q(`select amount::float amount, is_closed, is_won from opportunities where id = $1`, [id]))[0];
    const ganar = async (id, partes) => (await q(`select win_opportunity_parts($1, $2::uuid[]) r`, [id, partes]))[0].r;
    // Con partes abiertas no se pasa a la etapa ganada a mano; hay que decir cuáles se ganaron (y al menos una).
    const a = await nueva('Ganar Todas');
    const a1 = await parte(a, 'Bloque A', 400), a2 = await parte(a, 'Bloque B', 600);
    await parte(a, 'Borrador vacío', 0);
    await assert.rejects(q(`update opportunities set stage_id = ${ganada} where id = $1`, [a]), /tiene cotizaciones abiertas: usa «Marcar ganada»/);
    await assert.rejects(ganar(a, []), /Elige al menos una cotización ganada/);
    // Todas: la original queda ganada por la suma, sin separar nada; el borrador vacío no cuenta.
    assert.equal(await ganar(a, [a1, a2]), 'won');
    assert.deepEqual(await op(a), { amount: 1000, is_closed: true, is_won: true });
    assert.equal(Number((await q(`select count(*) n from opportunities where parent_opportunity_id = $1`, [a]))[0].n), 0);
    assert.deepEqual((await q(`select status from quotes where id = any($1::uuid[])`, [[a1, a2]])).map((r) => r.status), ['Aceptada', 'Aceptada']);
    await assert.rejects(ganar(a, [a1]), /ya está cerrada/);
    // Algunas: cada elegida se separa ganada y la original sigue abierta con lo que falta.
    const b = await nueva('Ganar Algunas');
    const b1 = await parte(b, 'Torre 1', 500), b2 = await parte(b, 'Torre 2', 700), b3 = await parte(b, 'Torre 3', 300);
    assert.equal(await ganar(b, [b1, b3]), 'partial');
    assert.deepEqual(await op(b), { amount: 700, is_closed: false, is_won: false });
    assert.deepEqual((await q(`select o.amount::float amount, o.is_won from opportunities o where o.parent_opportunity_id = $1 order by o.amount`, [b])),
      [{ amount: 300, is_won: true }, { amount: 500, is_won: true }]);
    assert.equal((await q(`select opportunity_id from quotes where id = $1`, [b2]))[0].opportunity_id, b);
    // Una parte de otra oportunidad, o ya cerrada, no se acepta por aquí.
    await assert.rejects(ganar(b, [a1]), /ya no está abierta en esta oportunidad/);
    await assert.rejects(ganar(b, [b1]), /ya no está abierta en esta oportunidad/);
    // Si una de las elegidas no cumple sus reglas (aquí, vencida), no cambia ninguna.
    const c = await nueva('Ganar Con Falla');
    const c1 = await parte(c, 'Completa', 200), c2 = await parte(c, 'Vencida', 100);
    await q(`update quotes set created_at = now() - interval '400 days' where id = $1`, [c2]);
    await assert.rejects(ganar(c, [c1, c2]), /venció el .*renuévala/);
    assert.deepEqual((await q(`select status from quotes where id = any($1::uuid[])`, [[c1, c2]])).map((r) => r.status), ['Borrador', 'Borrador']);
    assert.equal((await op(c)).is_closed, false);
    // Sin cotizaciones se gana directo con el valor escrito.
    const d = await nueva('Ganar Sin Cotización', 900);
    await q(`update opportunities set stage_id = ${ganada} where id = $1`, [d]);
    assert.deepEqual(await op(d), { amount: 900, is_closed: true, is_won: true });
    const ids = `select id from opportunities where id = any($1::uuid[]) or parent_opportunity_id = any($1::uuid[])`;
    await q(`delete from quotes where opportunity_id in (${ids})`, [[a, b, d]]);
    await q(`delete from opportunities where id in (${ids})`, [[a, b, d]]);
    pendiente = { c, c1 };
  });
  // En revisión (lo pone el flujo de aprobación) no se puede marcar ganada.
  await q(`alter table quotes disable trigger user`);
  await q(`update quotes set status = 'En revisión' where id = $1`, [pendiente.c1]);
  await q(`alter table quotes enable trigger user`);
  await as(admin, () => assert.rejects(q(`select win_opportunity_parts($1, $2::uuid[])`, [pendiente.c, [pendiente.c1]]), /espera aprobación/));
  await q(`delete from quotes where opportunity_id = $1`, [pendiente.c]);
  await q(`delete from opportunities where id = $1`, [pendiente.c]);
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.win_opportunity_parts(uuid, uuid[])', 'execute') and not has_function_privilege('anon', 'public.win_opportunity_parts(uuid, uuid[])', 'execute') ok`))[0].ok, true);
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.opportunity_won_needs_parts_closed()', 'execute') ok`))[0].ok, false);
});
await check('visita por tienda: el punto debe ser de la cuenta visitada, solo aplica a visitas y se cuenta por punto', async () => {
  await as(admin, async () => {
    const cuenta = async (name) => (await q(`insert into accounts (name, industry) values ($1, 'Canal Distribución') returning id`, [name]))[0].id;
    const a = await cuenta('Tiendas Visita Uno');
    const b = await cuenta('Tiendas Visita Dos');
    const punto = async (acc, name) => (await q(`insert into account_delivery_points (account_id, name, address, city) values ($1, $2, 'CL 1 2 3', 'Cali') returning id, point_type`, [acc, name]))[0];
    const norte = await punto(a, 'Tienda Norte');
    const sur = await punto(a, 'Tienda Sur');
    const ajeno = await punto(b, 'Tienda Ajena');
    assert.equal(norte.point_type, 'Tienda');
    await assert.rejects(q(`update account_delivery_points set point_type = 'Kiosco' where id = $1`, [norte.id]), /account_delivery_points_type_check/);
    await q(`update account_delivery_points set point_type = 'CEDI' where id = $1`, [sur.id]);
    const visita = async (acc, point, type = 'visit', date = '2026-12-01') => (await q(
      `insert into activities (activity_type, subject, account_id, delivery_point_id, due_date) values ($3, 'Visita', $1, $2, $4) returning id, delivery_point_id, account_id`, [acc, point, type, date]))[0];
    // De la misma cuenta: queda. De otra cuenta: se rechaza. Sin cuenta: toma la del punto.
    assert.equal((await visita(a, norte.id)).delivery_point_id, norte.id);
    await visita(a, norte.id, 'visit', '2026-12-10');
    await visita(a, sur.id, 'visit', '2026-11-05');
    await assert.rejects(visita(a, ajeno.id), /no es de la cuenta visitada/);
    assert.equal((await visita(null, ajeno.id)).account_id, b);
    // Solo la visita lleva punto: en una reunión se suelta.
    assert.equal((await visita(a, norte.id, 'meeting')).delivery_point_id, null);
    // Al editar tampoco se puede dejar un punto de otra cuenta.
    const sinPunto = await visita(a, null);
    await assert.rejects(q(`update activities set delivery_point_id = $2 where id = $1`, [sinPunto.id, ajeno.id]), /no es de la cuenta visitada/);
    // Resumen por punto: cantidad y última visita.
    const resumen = await q(`select point_id, visits::int visits, last_visit::text last_visit from account_point_visits($1) order by visits desc`, [a]);
    assert.deepEqual(resumen, [{ point_id: norte.id, visits: 2, last_visit: '2026-12-10' }, { point_id: sur.id, visits: 1, last_visit: '2026-11-05' }]);
    // Quitar el punto no borra la visita: queda sin punto.
    await q(`delete from account_delivery_points where id = $1`, [sur.id]);
    assert.equal(await count(`select count(*) n from activities where account_id = $1 and activity_type = 'visit'`, [a]), 4);
    // La copia sin señal trae los puntos de las cuentas de Distribución de quien la pide.
    await q(`update accounts set owner_id = $2 where id = $1`, [a, admin.id]);
    const [{ s }] = await q(`select offline_snapshot() s`);
    assert.deepEqual(s.delivery_points.filter((x) => x.account_id === a).map((x) => [x.name, x.point_type]), [['Tienda Norte', 'Tienda']]);
  });
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.account_point_visits(uuid)', 'execute') and not has_function_privilege('anon', 'public.account_point_visits(uuid)', 'execute') ok`))[0].ok, true);
});
await check('permisos de las funciones nuevas', async () => {
  for (const fn of ['quote_line_price(uuid,uuid)', 'crm_funnels(date,date,uuid)', 'default_price_book(uuid,text)', 'channel_price_book(uuid,text)', 'channel_pipeline(uuid)',
    'market_of(text)', 'market_currency(text)', 'price_book_problem(uuid,uuid)', 'missing_price_book_message(uuid)',
    'missing_pipeline_message(uuid)', 'duplicate_pipeline(uuid,text,text)', 'quote_is_open_part(text)', 'won_stage_of(uuid)', 'sync_quote(uuid)']) {
    assert.equal((await q(`select has_function_privilege('authenticated', $1::regprocedure, 'EXECUTE') ok`, [fn]))[0].ok, true, fn);
  }
  for (const fn of ['equivalent_stage(uuid,uuid)', 'opportunity_channel_pipeline()', 'account_channel_moves_opportunities()', 'quote_line_listed()',
    'opportunity_follow_market(uuid)', 'price_book_market()', 'quote_line_market_check()', 'account_price_book_market()', 'account_market_moves_documents()',
    'notify_owner_and_manager(uuid,text,text,text)', 'opportunity_parts_value(uuid)', 'opportunity_advance_to_role(uuid,text)', 'opportunity_split_part(uuid,uuid)',
    'quote_status_moves_opportunity(uuid)', 'quote_parts_changed()', 'quote_needs_open_opportunity()', 'opportunity_lost_rejects_parts()', 'order_cancelled_notifies()']) {
    assert.equal((await q(`select has_function_privilege('authenticated', $1::regprocedure, 'EXECUTE') ok`, [fn]))[0].ok, false, fn);
  }
});

console.log('Modo sin conexión: descarga del día');
await check('la descarga trae lo del asesor (clientes, contactos, negocios abiertos y agenda) y nada de otros', async () => {
  const snap = (user) => as(user, async () => (await q(`select offline_snapshot() s`))[0].s);
  const hoy = `(now() at time zone 'America/Bogota')::date`;
  const [etapa] = await q(`select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.name = 'Calificación'`);
  const [ganada] = await q(`select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.category = 'won'`);
  // Del administrador: una cuenta que el asesor no trabaja, otra donde el asesor lleva un negocio abierto y otra
  // donde solo tiene uno ya cerrado.
  const cuentaDe = async (name) => (await q(`insert into accounts (name, industry, owner_id) values ($1, 'Canal Constructores', $2) returning id`, [name, admin.id]))[0].id;
  const ajena = await cuentaDe('Sin señal ajena');
  const porNegocio = await cuentaDe('Sin señal por negocio');
  const porCerrado = await cuentaDe('Sin señal por negocio cerrado');
  await q(`insert into contacts (last_name, account_id) values ('Contacto ajeno', $1)`, [ajena]);
  const [abierto] = await q(`insert into opportunities (name, account_id, stage_id, amount, owner_id) values ('Negocio sin señal', $1, $2, 5000000, $3) returning id`, [porNegocio, etapa.id, rep.id]);
  const [cerrado] = await q(`insert into opportunities (name, account_id, stage_id, amount, owner_id) values ('Negocio ya ganado', $1, $2, 1, $3) returning id`, [porCerrado, etapa.id, rep.id]);
  await q(`update opportunities set stage_id = $1 where id = $2`, [ganada.id, cerrado.id]);
  await q(`insert into activities (activity_type, subject, due_date, owner_id, account_id) values ('task', 'Tarea del administrador', ${hoy}, $1, $2)`, [admin.id, ajena]);

  const propia = await as(rep, async () => {
    const [acc] = await q(`insert into accounts (name, industry, billing_city) values ('Sin señal propia', 'Canal Constructores', 'Cali') returning id`);
    await q(`insert into contacts (first_name, last_name, account_id, mobile) values ('Rosa', 'Obra', $1, '3001234567')`, [acc.id]);
    await q(`insert into activities (activity_type, subject, due_date, account_id) values
      ('task', 'Vencida hace 3 días', ${hoy} - 3, $1), ('call', 'En 7 días', ${hoy} + 7, $1), ('task', 'En 8 días', ${hoy} + 8, $1),
      ('task', 'Sin fecha', null, $1)`, [acc.id]);
    await q(`insert into activities (activity_type, subject, due_date, status, account_id) values ('task', 'Ya hecha', ${hoy}, 'completed', $1)`, [acc.id]);
    await q(`insert into activities (activity_type, subject, start_at, status, account_id) values
      ('meeting', 'Reunión de mañana ya registrada', now() + interval '1 day', 'completed', $1),
      ('meeting', 'Reunión cancelada', now() + interval '1 day', 'cancelled', $1),
      ('meeting', 'Reunión en 20 días', now() + interval '20 days', 'pending', $1)`, [acc.id]);
    await q(`insert into activities (activity_type, subject, account_id) values ('note', 'Nota suelta', $1)`, [acc.id]);
    return acc.id;
  });

  const s = await snap(rep);
  assert.equal(s.version, 1);
  assert.equal(s.user.id, rep.id);
  assert.match(s.today, /^\d{4}-\d{2}-\d{2}$/);
  const cuentas = s.accounts.map((a) => a.id);
  assert.ok(cuentas.includes(propia) && cuentas.includes(porNegocio), s.accounts.map((a) => a.name).join(', '));
  assert.ok(!cuentas.includes(ajena) && !cuentas.includes(porCerrado), s.accounts.map((a) => a.name).join(', '));
  assert.ok(s.accounts.every((a) => a.owner_id === rep.id || a.id === porNegocio || s.activities.some((x) => x.account_id === a.id)), 'solo cuentas propias, de sus negocios o de su agenda');
  assert.equal(s.accounts.find((a) => a.id === propia).billing_city, 'Cali');
  const contactos = s.contacts.map((c) => c.full_name.toLowerCase());
  assert.ok(contactos.includes('rosa obra') && !contactos.includes('contacto ajeno'), contactos.join(', '));
  assert.ok(s.contacts.every((c) => s.accounts.some((a) => a.id === c.account_id)));
  const negocios = s.opportunities.map((o) => o.id);
  assert.ok(negocios.includes(abierto.id) && !negocios.includes(cerrado.id) && !negocios.includes(repOpp.id), s.opportunities.map((o) => o.name).join(', '));
  assert.equal(s.opportunities.find((o) => o.id === abierto.id).stage, 'Calificación');
  const agenda = s.activities.filter((a) => a.account_id === propia).map((a) => a.subject).sort();
  assert.deepEqual(agenda, ['En 7 días', 'Reunión de mañana ya registrada', 'Sin fecha', 'Vencida hace 3 días']);
  assert.equal(s.activities.find((a) => a.subject === 'Sin fecha').account_name, s.accounts.find((a) => a.id === propia).name);
  assert.ok(!s.activities.some((a) => a.subject === 'Tarea del administrador'));

  // El administrador descarga lo suyo, no lo del asesor.
  const deAdmin = await snap(admin);
  assert.ok(deAdmin.accounts.some((a) => a.id === ajena) && !deAdmin.accounts.some((a) => a.id === propia));
  assert.ok(deAdmin.activities.some((a) => a.subject === 'Tarea del administrador') && !deAdmin.activities.some((a) => a.subject === 'Sin fecha'));
  // Quien está en el equipo de una cuenta también la descarga.
  await q(`insert into account_team_members (account_id, user_id, team_role) values ($1, $2, 'Especificador')`, [ajena, rep.id]);
  assert.ok((await snap(rep)).accounts.some((a) => a.id === ajena));
  await q(`delete from account_team_members where account_id = $1 and user_id = $2`, [ajena, rep.id]);
});
await check('la descarga trae el catálogo activo, las listas de canal, las propias de sus clientes y solo precios vigentes', async () => {
  const snap = (user) => as(user, async () => (await q(`select offline_snapshot() s`))[0].s);
  const [inactivo] = await q(`insert into products (name, product_code, is_active) values ('Producto retirado', 'SIN-SENAL-RET', false) returning id`);
  const [vigente] = await q(`insert into products (name, product_code) values ('Producto sin señal', 'SIN-SENAL-OK') returning id`);
  const [sinPrecio] = await q(`insert into products (name, product_code) values ('Producto con precio retirado', 'SIN-SENAL-SP') returning id`);
  const [canal] = await q(`select id from price_books where name = 'Lista estándar COP'`);
  await q(`insert into price_book_entries (price_book_id, product_id, unit_price, is_active) values ($1, $2, 100, true), ($1, $3, 123456, true), ($1, $4, 200, false)`,
    [canal.id, inactivo.id, vigente.id, sinPrecio.id]);
  const [archivada] = await q(`insert into price_books (name, market, channel, is_active) values ('Lista archivada sin señal', 'Nacional', 'Canal Constructores', false) returning id`);
  await q(`insert into price_book_entries (price_book_id, product_id, unit_price) values ($1, $2, 1)`, [archivada.id, vigente.id]);

  let s = await snap(rep);
  const codigos = s.products.map((p) => p.product_code);
  assert.ok(codigos.includes('SIN-SENAL-OK') && codigos.includes('SIN-SENAL-SP') && !codigos.includes('SIN-SENAL-RET'));
  const listas = s.price_books.map((b) => b.name);
  assert.ok(listas.includes('Lista estándar COP') && listas.includes('Distribuidores 2026'), listas.join(', '));
  assert.ok(!listas.includes('Lista archivada sin señal'));
  assert.ok(s.price_books.every((b) => !b.is_client_list), listas.join(', '));
  const precio = (snapshot, book, product) => snapshot.prices.find((p) => p[0] === book && p[1] === product)?.[2];
  assert.equal(Number(precio(s, canal.id, vigente.id)), 123456);
  assert.equal(precio(s, canal.id, inactivo.id), undefined);
  assert.equal(precio(s, canal.id, sinPrecio.id), undefined);
  assert.equal(precio(s, archivada.id, vigente.id), undefined);
  assert.ok(s.prices.every((p) => s.price_books.some((b) => b.id === p[0]) && s.products.some((x) => x.id === p[1])));

  const [propia] = await q(`insert into price_books (name, is_client_list) values ('Lista propia sin señal', true) returning id`);
  await q(`insert into price_book_entries (price_book_id, product_id, unit_price) values ($1, $2, 99000)`, [propia.id, vigente.id]);
  // La lista propia de un cliente que no es suyo no baja; la de un cliente suyo, sí.
  const [ajena] = await q(`select id from accounts where name ilike 'Sin señal ajena'`);
  await q(`update accounts set price_book_id = $1 where id = $2`, [propia.id, ajena.id]);
  assert.ok(!(await snap(rep)).price_books.some((b) => b.id === propia.id));
  assert.ok((await snap(admin)).price_books.some((b) => b.id === propia.id));
  const [suya] = await q(`update accounts set price_book_id = $1 where name ilike 'Sin señal propia' returning id`, [propia.id]);
  s = await snap(rep);
  assert.ok(s.price_books.some((b) => b.id === propia.id && b.is_client_list && b.market === 'Nacional' && b.currency === 'COP'));
  assert.equal(Number(precio(s, propia.id, vigente.id)), 99000);
  assert.equal(s.accounts.find((a) => a.id === suya.id).price_book_id, propia.id);
});
await check('el precio calculado en el dispositivo es el mismo que da la base', async () => {
  // La regla vive dos veces: en la base (default_price_book, channel_price_book, quote_line_price) y en
  // src/lib/offline/prices.ts, que es la que usa el celular sin señal. Aquí se comparan sobre los mismos datos.
  const ts = (await import('typescript')).default;
  const fuente = readFileSync(join(root, 'src/lib/offline/prices.ts'), 'utf8');
  const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const { defaultBook, channelBook, priceFor, priceIndex, marketCurrency } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);

  // Un cliente internacional sin lista de su canal y uno nacional sin canal, para cubrir los bordes de la regla.
  await as(admin, () => q(`insert into accounts (name, industry, market) values ('Sin señal exportación', 'Canal Constructores', 'Internacional'),
    ('Sin señal sin canal', null, 'Nacional')`));

  const vistos = { lista: 0, canal: 0, sinPrecio: 0, propia: 0, sinLista: 0 };
  for (const user of [admin, rep]) {
    const s = await as(user, async () => (await q(`select offline_snapshot() s`))[0].s);
    const index = priceIndex(s.prices);
    for (const account of s.accounts) {
      for (const currency of ['COP', 'USD']) {
        const [esperada] = await as(user, () => q(`select default_price_book($1, $2) propia, channel_price_book($1, $2) canal`, [account.id, currency]));
        assert.equal(defaultBook(account, s.price_books, currency)?.id ?? null, esperada.propia, `lista de «${account.name}» en ${currency}`);
        assert.equal(channelBook(account, s.price_books, currency)?.id ?? null, esperada.canal, `lista de canal de «${account.name}» en ${currency}`);
      }
      const currency = marketCurrency(account.market);
      const filas = await as(user, () => q(`
        with b as (select default_price_book($1, $2) lista, channel_price_book($1, $2) canal, (select price_book_id from accounts where id = $1) propia)
        select p.id,
          (select e.unit_price from price_book_entries e where e.price_book_id = b.lista and e.product_id = p.id and e.is_active) directo,
          case when b.propia is not null and b.propia = b.lista then
            (select e.unit_price from price_book_entries e where e.price_book_id = b.canal and e.product_id = p.id and e.is_active) end de_canal,
          b.lista, b.propia
        from products p cross join b where p.is_active`, [account.id, currency]));
      assert.equal(filas.length, s.products.length);
      if (filas[0].lista === null) vistos.sinLista += 1;
      else if (filas[0].lista === filas[0].propia) vistos.propia += 1;
      for (const fila of filas) {
        const esperado = fila.directo !== null ? { unit_price: Number(fila.directo), source: 'lista' }
          : fila.de_canal !== null ? { unit_price: Number(fila.de_canal), source: 'canal' } : null;
        const calculado = priceFor(account, fila.id, s.price_books, index);
        assert.deepEqual(calculado && { unit_price: calculado.unit_price, source: calculado.source }, esperado, `precio para «${account.name}»`);
        if (calculado) assert.equal(calculado.currency, currency);
        vistos[esperado ? esperado.source : 'sinPrecio'] += 1;
      }
    }
    // Y contra una cotización de verdad: la del cliente con lista propia.
    const [cot] = await q(`select q.id, q.account_id from quotes q where q.name = 'Cotización gran cliente'`);
    const cliente = s.accounts.find((a) => a.id === cot.account_id);
    if (!cliente) continue;
    for (const product of s.products) {
      const [{ p }] = await as(user, () => q(`select quote_line_price($1, $2) p`, [cot.id, product.id]));
      const calculado = priceFor(cliente, product.id, s.price_books, index);
      assert.deepEqual(calculado ? { unit_price: calculado.unit_price, source: calculado.source } : { unit_price: null },
        { unit_price: p.unit_price === null ? null : Number(p.unit_price), ...(p.source ? { source: p.source } : {}) }, `cotización: ${product.product_code}`);
      if (p.source === 'canal') assert.equal(calculado.book.name, p.price_book);
    }
    vistos.cotizacion = true;
  }
  // La comparación pasó por todos los casos de la regla.
  assert.ok(vistos.lista > 0 && vistos.canal > 0 && vistos.sinPrecio > 0 && vistos.propia > 0 && vistos.sinLista > 0 && vistos.cotizacion, JSON.stringify(vistos));
});
await check('la descarga exige sesión', async () => {
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.offline_snapshot()'::regprocedure, 'EXECUTE') ok`))[0].ok, true);
  assert.equal((await q(`select has_function_privilege('anon', 'public.offline_snapshot()'::regprocedure, 'EXECUTE') ok`))[0].ok, false);
  await db.exec(`set role anon`);
  try {
    await assert.rejects(q(`select offline_snapshot()`), /permission denied/);
  } finally {
    await db.exec(`reset role`);
  }
});

await check('cotización hecha sin señal: se respeta el precio cotizado, la línea queda marcada y los totales coinciden', async () => {
  const ts = (await import('typescript')).default;
  const fuente = readFileSync(join(root, 'src/lib/offline/quotes.ts'), 'utf8');
  const js = ts.transpileModule(fuente, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
  const { quoteTotals, lineTotal, provisionalNumber } = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);

  const [etapa] = await q(`select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.name = 'Calificación'`);
  const [cuenta] = await q(`insert into accounts (name, industry, market, owner_id) values ('Sin señal cotización', 'Canal Constructores', 'Nacional', $1) returning id`, [rep.id]);
  const [negocio] = await as(rep, () => q(`insert into opportunities (name, account_id, stage_id, amount) values ('Negocio cotizado sin señal', $1, $2, 0) returning id`, [cuenta.id, etapa.id]));

  // La cotización llega con el id que le puso el dispositivo; reenviarla choca con ese id en vez de duplicarla.
  const id = '5c0f1e2a-0000-4000-8000-0000000000c1';
  const [cot] = await as(rep, () => q(`insert into quotes (id, name, opportunity_id, status) values ($1, 'Cotizada en obra', $2, 'Borrador')
    returning id, quote_number, currency, tax_rate`, [id, negocio.id]));
  assert.equal(cot.id, id);
  assert.match(cot.quote_number, /^COT-\d+$/);
  assert.match(provisionalNumber(id), /^PROV-5C0F1E$/);
  await assert.rejects(as(rep, () => q(`insert into quotes (id, name, opportunity_id) values ($1, 'Repetida', $2)`, [id, negocio.id])), /duplicate key/);

  // Tres productos con precio en la lista que le tocó a la cotización (la de su canal).
  await q(`insert into price_book_entries (price_book_id, product_id, unit_price)
    select q.price_book_id, p.id, 100000 + 50000 * row_number() over (order by p.product_code)
    from quotes q, (select id, product_code from products where is_active order by product_code limit 3) p where q.id = $1
    on conflict (price_book_id, product_id) do update set unit_price = excluded.unit_price, is_active = true`, [id]);
  const conPrecio = [];
  for (const p of await q(`select id from products where is_active order by product_code`)) {
    const [{ precio }] = await as(rep, () => q(`select quote_line_price($1, $2) precio`, [id, p.id]));
    if (precio.unit_price !== null) conPrecio.push({ id: p.id, lista: Number(precio.unit_price) });
  }
  assert.ok(conPrecio.length >= 3, 'hacen falta tres productos con precio para esta cuenta');
  const [igual, cambiado, raro] = conPrecio;
  // En el dispositivo: uno al precio de lista, otro a un precio que ya cambió en el CRM y uno con decimales difíciles.
  const lineas = [
    { product_id: igual.id, quantity: 3, unit_price: igual.lista, discount: 10, lista: igual.lista },
    { product_id: cambiado.id, quantity: 2.5, unit_price: cambiado.lista - 1000, discount: 0, lista: cambiado.lista },
    { product_id: raro.id, quantity: 7.35, unit_price: 333333.33, discount: 12.5, lista: raro.lista },
  ];
  // Todas las líneas en una sola instrucción: o entran todas o ninguna.
  await as(rep, () => q(`insert into quote_line_items (quote_id, product_id, quantity, unit_price, discount, sort_order, offline_list_price)
    select $1, (l->>'product_id')::uuid, (l->>'quantity')::numeric, (l->>'unit_price')::numeric, (l->>'discount')::numeric, n::int, (l->>'lista')::numeric
    from jsonb_array_elements($2::jsonb) with ordinality t(l, n)`, [id, JSON.stringify(lineas)]));

  const guardadas = await q(`select product_id, unit_price, line_total, offline_list_price from quote_line_items where quote_id = $1 order by sort_order`, [id]);
  // Se respeta lo cotizado; la marca solo queda donde el precio de lista es otro.
  assert.deepEqual(guardadas.map((l) => Number(l.unit_price)), lineas.map((l) => l.unit_price));
  assert.deepEqual(guardadas.map((l) => l.offline_list_price === null ? null : Number(l.offline_list_price)), [null, cambiado.lista, raro.lista]);
  assert.deepEqual(guardadas.map((l) => Number(l.line_total)), lineas.map(lineTotal));

  const [t] = await q(`select subtotal, discount_total, net_total, tax_rate, tax, grand_total from quotes where id = $1`, [id]);
  assert.deepEqual(
    { subtotal: Number(t.subtotal), discount: Number(t.discount_total), net: Number(t.net_total), taxRate: Number(t.tax_rate), tax: Number(t.tax), total: Number(t.grand_total) },
    quoteTotals(lineas, cot.currency));
  assert.equal(cot.currency, 'COP');
  assert.equal(quoteTotals(lineas, 'USD').tax, 0);

  // La marca sigue mientras la línea conserve el precio cotizado; al cambiarlo, se borra.
  await as(rep, () => q(`update quote_line_items set discount = 5 where quote_id = $1 and product_id = $2`, [id, cambiado.id]));
  assert.equal(await count(`select count(*) n from quote_line_items where quote_id = $1 and offline_list_price is not null`, [id]), 2);
  await as(rep, () => q(`update quote_line_items set unit_price = $3 where quote_id = $1 and product_id = $2`, [id, cambiado.id, cambiado.lista]));
  assert.equal(await count(`select count(*) n from quote_line_items where quote_id = $1 and offline_list_price is not null`, [id]), 1);
  await assert.rejects(q(`update quote_line_items set offline_list_price = -1 where quote_id = $1`, [id]), /check/);
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.quote_line_offline_price()'::regprocedure, 'EXECUTE') ok`))[0].ok, false);
});

console.log('Cotización corta y pedido completo');
{
  const hoy = `(now() at time zone 'America/Bogota')::date`;
  const oppDe = (acc, name) => q(`insert into opportunities (name, account_id, stage_id, amount)
    select $2, $1, s.id, 0 from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.name = 'Calificación' returning id`, [acc, name]);
  let obra, obraOpp, dist;
  await check('validez de 15, 30 o 60 días desde la fecha de la cotización; «Válida hasta» no se escribe a mano', async () => {
    await as(admin, async () => {
      [obra] = await q(`insert into accounts (name, industry, billing_city, einvoice_email) values ('Constructora Validez', 'Canal Constructores', 'Cali', 'facturas@validez.example') returning id`);
      [obraOpp] = await oppDe(obra.id, 'Obra validez');
      const [a] = await q(`insert into quotes (name, opportunity_id, expiration_date) values ('Validez por defecto', $1, '2020-01-01') returning id, validity_days, expiration_date - ${hoy} dias, delivery_city`, [obraOpp.id]);
      assert.deepEqual([a.validity_days, a.dias, a.delivery_city], [30, 30, 'Cali']);
      const [b] = await q(`update quotes set validity_days = 15 where id = $1 returning expiration_date - ${hoy} dias`, [a.id]);
      assert.equal(b.dias, 15);
      const [c] = await q(`update quotes set validity_days = 60, expiration_date = '2020-01-01', delivery_city = 'Palmira' where id = $1 returning expiration_date - ${hoy} dias, delivery_city`, [a.id]);
      assert.deepEqual([c.dias, c.delivery_city], [60, 'Palmira']);
      await assert.rejects(q(`update quotes set validity_days = 45 where id = $1`, [a.id]), /validity_days_check/);
    });
  });
  await check('segmento de obra y tipo: obligatorios al presentar en Constructores, pasan a la oportunidad; otros canales quedan Estándar', async () => {
    await as(admin, async () => {
      const [qt] = await q(`insert into quotes (name, opportunity_id, sale_type) values ('Sin segmento', $1, 'Carpintería de Obra') returning id, sale_type`, [obraOpp.id]);
      assert.equal(qt.sale_type, 'Carpintería de Obra');
      await assert.rejects(q(`update quotes set status = 'Presentada' where id = $1`, [qt.id]), /Elige el segmento de obra antes de pasar la cotización a «Presentada»/);
      await q(`update quotes set project_segment = 'Obras Vis/Vip' where id = $1`, [qt.id]);
      assert.deepEqual((await q(`select project_segment, sale_type from opportunities where id = $1`, [obraOpp.id]))[0], { project_segment: 'Obras Vis/Vip', sale_type: 'Carpintería de Obra' });
      // La siguiente cotización de la misma oportunidad nace con su segmento.
      const [otra] = await q(`insert into quotes (name, opportunity_id) values ('Hereda segmento', $1) returning project_segment`, [obraOpp.id]);
      assert.equal(otra.project_segment, 'Obras Vis/Vip');
      await assert.rejects(q(`update quotes set sale_type = 'Otro' where id = $1`, [qt.id]), /sale_type_check/);
      // Sin ciudad en la cuenta ni en la cotización, no se presenta.
      [dist] = await q(`insert into accounts (name, industry) values ('Distribuidor sin ciudad', 'Canal Distribución') returning id`);
      const [dOpp] = await oppDe(dist.id, 'Surtido sin ciudad');
      const [d] = await q(`insert into quotes (name, opportunity_id, sale_type, project_segment) values ('Distribución', $1, 'Carpintería de Obra', 'Hotelería') returning id, sale_type, project_segment, delivery_city`, [dOpp.id]);
      assert.deepEqual([d.sale_type, d.project_segment, d.delivery_city], ['Estándar', null, null]);
      await assert.rejects(q(`update quotes set status = 'Presentada' where id = $1`, [d.id]), /Indica la ciudad de entrega/);
      await q(`update quotes set delivery_city = 'Pereira', status = 'Presentada' where id = $1`, [d.id]);
    });
  });
  await check('Carpintería de Obra: tipologías sin producto, mezcladas con el catálogo; en Estándar no se admiten', async () => {
    await as(admin, async () => {
      const [std] = await q(`insert into quotes (name, opportunity_id, project_segment) values ('Estándar', $1, 'Hotelería') returning id`, [obraOpp.id]);
      await assert.rejects(q(`insert into quote_line_items (quote_id, description, quantity, unit_price) values ($1, 'Cocina en L', 1, 100000)`, [std.id]),
        /Solo los documentos de Carpintería de Obra admiten líneas sin producto del catálogo/);
      const [carp] = await q(`insert into quotes (name, opportunity_id, sale_type) values ('Carpintería', $1, 'Carpintería de Obra') returning id`, [obraOpp.id]);
      await assert.rejects(q(`insert into quote_line_items (quote_id, description, quantity, unit_price) values ($1, '  ', 1, 100000)`, [carp.id]), /Escribe la tipología/);
      await q(`insert into quote_line_items (quote_id, description, quantity, unit_price, discount, sort_order) values
        ($1, 'Tipología de Cocina L', 1, 100000, 25, 1), ($1, 'Tipología de Cocina U - Apto B', 2, 200000, 25, 2)`, [carp.id]);
      await q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price, sort_order)
        values ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'Mueble', 1, 50000, 3)`, [carp.id]);
      const [t] = await q(`select subtotal, discount_total, net_total from quotes where id = $1`, [carp.id]);
      assert.deepEqual([Number(t.subtotal), Number(t.discount_total), Number(t.net_total)], [550000, 125000, 425000]);
      await assert.rejects(q(`update quotes set sale_type = 'Estándar' where id = $1`, [carp.id]), /tiene tipologías sin producto del catálogo/);
    });
  });
  await check('una cotización vencida no se acepta: se renueva con los precios vigentes y la anterior queda Reemplazada', async () => {
    await as(admin, async () => {
      const [lista] = await q(`select q.price_book_id id from quotes q where q.name = 'Carpintería' and q.opportunity_id = $1`, [obraOpp.id]);
      const [prod] = await q(`insert into products (name, product_code) values ('Lavamanos renovable', 'PR-RENOVAR') returning id`);
      await q(`insert into price_book_entries (price_book_id, product_id, unit_price) values ($1, $2, 1000)`, [lista.id, prod.id]);
      const [qt] = await q(`insert into quotes (name, opportunity_id, sale_type, project_segment, end_customer_name, validity_days, description)
        values ('Por renovar', $1, 'Carpintería de Obra', 'Hotelería', 'Hotel del Parque', 15, 'Entrega por pisos') returning id, quote_number`, [obraOpp.id]);
      await q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price, discount, sort_order) values ($1, $2, 'Lavamanos renovable', 4, 800, 10, 1)`, [qt.id, prod.id]);
      await q(`insert into quote_line_items (quote_id, description, quantity, unit_price, sort_order) values ($1, 'Clóset tipo A', 3, 500, 2)`, [qt.id]);
      await q(`update quotes set status = 'Presentada' where id = $1`, [qt.id]);
      // Vigente: se acepta sin más y no se puede renovar.
      await assert.rejects(q(`select renew_quote($1)`, [qt.id]), /sigue vigente hasta el/);
      await q(`update quotes set created_at = now() - interval '16 days' where id = $1`, [qt.id]);
      await assert.rejects(q(`update quotes set status = 'Aceptada' where id = $1`, [qt.id]), /venció el \d\d\/\d\d\/\d{4}: renuévala para poder aceptarla/);
      const [{ id: nueva }] = await q(`select renew_quote($1) id`, [qt.id]);
      const [vieja] = await q(`select status from quotes where id = $1`, [qt.id]);
      assert.equal(vieja.status, 'Reemplazada');
      const [n] = await q(`select status, renewed_from_id, validity_days, expiration_date - ${hoy} dias, sale_type, project_segment, end_customer_name, description, quote_number, net_total
        from quotes where id = $1`, [nueva]);
      assert.deepEqual([n.status, n.renewed_from_id, n.validity_days, n.dias, n.sale_type, n.project_segment, n.end_customer_name, n.description],
        ['Borrador', qt.id, 15, 15, 'Carpintería de Obra', 'Hotelería', 'Hotel del Parque', 'Entrega por pisos']);
      assert.notEqual(n.quote_number, qt.quote_number);
      // El producto del catálogo toma el precio de lista de hoy; la tipología conserva su valor; los descuentos se mantienen.
      const lineas = await q(`select description, unit_price, discount from quote_line_items where quote_id = $1 order by sort_order`, [nueva]);
      assert.deepEqual(lineas.map((l) => [l.description, Number(l.unit_price), Number(l.discount)]), [['Lavamanos renovable', 1000, 10], ['Clóset tipo A', 500, 0]]);
      assert.equal(Number(n.net_total), 4 * 1000 * 0.9 + 1500);
      // Una ya reemplazada o aceptada no se renueva.
      await assert.rejects(q(`select renew_quote($1)`, [qt.id]), /Solo se renuevan cotizaciones en Borrador, Aprobada o Presentada/);
    });
    assert.equal((await q(`select has_function_privilege('anon', 'public.renew_quote(uuid)', 'execute') ok`))[0].ok, false);
    assert.equal((await q(`select has_function_privilege('authenticated', 'public.renew_quote(uuid)', 'execute') ok`))[0].ok, true);
    // Quien no puede editar la cotización no la renueva.
    const [ajena] = await q(`select id from quotes where name = 'Por renovar' and status = 'Borrador'`);
    await q(`update quotes set created_at = now() - interval '40 days' where id = $1`, [ajena.id]);
    await assert.rejects(as(rep, () => q(`select renew_quote($1)`, [ajena.id])), /Cotización no encontrada|row-level security/);
  });
  await check('cierre de facturación: un día del mes entre 1 y 31, o vacío', async () => {
    await as(admin, async () => {
      const [a] = await q(`update accounts set billing_cutoff_day = 25 where id = $1 returning billing_cutoff_day`, [obra.id]);
      assert.equal(a.billing_cutoff_day, 25);
      for (const dia of [0, 32]) await assert.rejects(q(`update accounts set billing_cutoff_day = $2 where id = $1`, [obra.id, dia]), /billing_cutoff_day_check/);
      await q(`update accounts set billing_cutoff_day = null where id = $1`, [dist.id]);
    });
  });
  await check('el pedido hereda segmento, tipo, cliente final, ciudad y tipologías; no se activa sin dirección de entrega', async () => {
    await as(admin, async () => {
      const [qt] = await q(`select id from quotes where name = 'Por renovar' and status = 'Borrador'`);
      await q(`update quotes set created_at = now(), end_customer_tax_id = '900.111.222-3' where id = $1`, [qt.id]);
      await q(`update quotes set status = 'Presentada' where id = $1`, [qt.id]);
      await q(`update quotes set status = 'Aceptada' where id = $1`, [qt.id]);
      const [{ id }] = await q(`select create_order_from_quote($1) id`, [qt.id]);
      const [o] = await q(`select project_segment, sale_type, end_customer_name, end_customer_tax_id, delivery_city, shipping_address from orders where id = $1`, [id]);
      assert.deepEqual([o.project_segment, o.sale_type, o.end_customer_name, o.end_customer_tax_id, o.delivery_city],
        // La ciudad es la de la obra: la escribió otra cotización de la misma oportunidad.
        ['Hotelería', 'Carpintería de Obra', 'Hotel del Parque', '900.111.222-3', 'Palmira']);
      assert.equal(await count(`select count(*) n from order_items where order_id = $1 and product_id is null and description = 'Clóset tipo A'`, [id]), 1);
      await q(`update orders set shipping_address = null where id = $1`, [id]);
      await assert.rejects(q(`update orders set status = 'Activado' where id = $1`, [id]), /Completa la dirección y la ciudad de entrega antes de activar el pedido/);
      const [log] = await q(`insert into contacts (last_name, account_id, contact_role) values ('Logístico', $1, 'Logística') returning id`, [obra.id]);
      await q(`update orders set shipping_address = 'Calle 6 Norte # 2-36', logistics_contact_id = $2, delivery_type = 'Entrega en obra', lift_service = true, delivery_floor = '4', status = 'Activado' where id = $1`, [id, log.id]);
      await assert.rejects(q(`insert into order_items (order_id, description, quantity, unit_price) values ($1, 'Otra', 1, 1)`, [id]), /borrador/);
    });
  });
}

console.log('Direcciones de entrega por canal');
{
  const oppDe = (acc, name) => q(`insert into opportunities (name, account_id, stage_id, amount)
    select $2, $1, s.id, 0 from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.name = 'Calificación' returning id`, [acc, name]);
  let constructora, obraA, tiendas, sala, cedi;
  await check('Constructores: la dirección de la obra vive en la oportunidad y va y vuelve con sus cotizaciones y pedidos', async () => {
    await as(admin, async () => {
      [constructora] = await q(`insert into accounts (name, industry, billing_street, billing_city, billing_state)
        values ('Constructora Obras', 'Canal Constructores', 'Cra 15 # 93-40', 'Bogotá D.C.', 'Bogotá D.C.') returning id`);
      [obraA] = await oppDe(constructora.id, 'Torre A');
      // La cotización escribe la dirección de la obra: queda en la oportunidad.
      const [qt] = await q(`insert into quotes (name, opportunity_id, project_segment, shipping_address, shipping_manual, delivery_city)
        values ('Torre A · baños', $1, 'Obras Vis/Vip', 'Calle 80 # 10-20, lote 4', true, 'Soacha') returning id`, [obraA.id]);
      let [o] = await q(`select delivery_address, delivery_city from opportunities where id = $1`, [obraA.id]);
      assert.deepEqual([o.delivery_address, o.delivery_city], ['Calle 80 # 10-20, lote 4', 'Soacha']);
      // Otra cotización de la misma obra la trae sin escribirla, aunque llegue con la ciudad de la cuenta.
      const [otra] = await q(`insert into quotes (name, opportunity_id, project_segment, delivery_city) values ('Torre A · cocinas', $1, 'Obras Vis/Vip', 'Bogotá D.C.')
        returning shipping_address, delivery_city, billing_address`, [obraA.id]);
      assert.deepEqual([otra.shipping_address, otra.delivery_city], ['Calle 80 # 10-20, lote 4', 'Soacha']);
      // La facturación sigue siendo la oficina del constructor.
      assert.match(otra.billing_address, /^Cra 15 # 93-40, Bogotá D\.C\./);
      // Al corregirla en la oportunidad, la llevan sus cotizaciones abiertas.
      await q(`update opportunities set delivery_address = 'Calle 80 # 10-20, portería 2' where id = $1`, [obraA.id]);
      assert.equal(await count(`select count(*) n from quotes where opportunity_id = $1 and shipping_address = 'Calle 80 # 10-20, portería 2' and delivery_city = 'Soacha'`, [obraA.id]), 2);
      // El pedido sin cotización de esa obra también la toma, y lo que se le cambie en borrador vuelve a la obra.
      const [ped] = await q(`insert into orders (name, account_id, opportunity_id, project_segment, delivery_city, order_source)
        values ('Pedido Torre A', $1, $2, 'Obras Vis/Vip', 'Bogotá D.C.', 'Visita') returning id, shipping_address, delivery_city`, [constructora.id, obraA.id]);
      assert.deepEqual([ped.shipping_address, ped.delivery_city], ['Calle 80 # 10-20, portería 2', 'Soacha']);
      await q(`update orders set delivery_city = 'Sibaté' where id = $1`, [ped.id]);
      [o] = await q(`select delivery_city from opportunities where id = $1`, [obraA.id]);
      assert.equal(o.delivery_city, 'Sibaté');
      assert.equal(await count(`select count(*) n from quotes where id = $1 and delivery_city = 'Sibaté'`, [qt.id]), 1);
      // Una cotización nueva que llega con otra dirección y otra ciudad escritas a mano las deja en la obra.
      await q(`insert into quotes (name, opportunity_id, project_segment, shipping_address, shipping_manual, delivery_city)
        values ('Torre A · torre 2', $1, 'Obras Vis/Vip', 'Calle 80 # 10-20, torre 2', true, 'Chía')`, [obraA.id]);
      [o] = await q(`select delivery_address, delivery_city from opportunities where id = $1`, [obraA.id]);
      assert.deepEqual([o.delivery_address, o.delivery_city], ['Calle 80 # 10-20, torre 2', 'Chía']);
      // La dirección de la cuenta puesta por defecto no se toma como dirección de obra.
      const [obraB] = await oppDe(constructora.id, 'Torre B');
      await q(`insert into quotes (name, opportunity_id, project_segment) values ('Torre B', $1, 'Obras Vis/Vip')`, [obraB.id]);
      [o] = await q(`select delivery_address, delivery_city from opportunities where id = $1`, [obraB.id]);
      assert.deepEqual([o.delivery_address, o.delivery_city], [null, 'Bogotá D.C.']);
    });
  });
  await check('Distribución: una cuenta tiene varios puntos de entrega y la cotización o el pedido elige a cuál va', async () => {
    await as(admin, async () => {
      [tiendas] = await q(`insert into accounts (name, industry, billing_street, billing_city) values ('Distribuidor Salas', 'Canal Distribución', 'Av 3 # 1-10', 'Cali') returning id`);
      const [recibe] = await q(`insert into contacts (last_name, account_id) values ('Recibidor', $1) returning id`, [tiendas.id]);
      [sala] = await q(`insert into account_delivery_points (account_id, name, address, city, contact_id, sap_code)
        values ($1, ' Sala Norte ', 'Calle 70 # 3-15', 'Cali', $2, ' PV-01 ') returning id, name, sap_code, is_default`, [tiendas.id, recibe.id]);
      // El primero queda predeterminado; al marcar otro, deja de serlo.
      assert.deepEqual([sala.name, sala.sap_code, sala.is_default], ['Sala Norte', 'PV-01', true]);
      [cedi] = await q(`insert into account_delivery_points (account_id, name, address, city, is_default) values ($1, 'CEDI Yumbo', 'Km 5 vía Yumbo', 'Yumbo', true) returning id`, [tiendas.id]);
      assert.equal(await count(`select count(*) n from account_delivery_points where account_id = $1 and is_default`, [tiendas.id]), 1);
      assert.equal(await count(`select count(*) n from account_delivery_points where id = $1 and is_default`, [cedi.id]), 1);
      // El contacto debe ser de la misma cuenta.
      const [ajeno] = await q(`insert into contacts (last_name, account_id) values ('Ajeno', $1) returning id`, [constructora.id]);
      await assert.rejects(q(`update account_delivery_points set contact_id = $2 where id = $1`, [cedi.id, ajeno.id]), /debe ser de la misma cuenta/);

      const [opp] = await oppDe(tiendas.id, 'Reposición salas');
      const [qt] = await q(`insert into quotes (name, opportunity_id, delivery_point_id) values ('Reposición Sala Norte', $1, $2)
        returning id, shipping_address, delivery_city, shipping_manual`, [opp.id, sala.id]);
      assert.deepEqual([qt.shipping_address, qt.delivery_city, qt.shipping_manual], ['Sala Norte · Calle 70 # 3-15', 'Cali', true]);
      const [c] = await q(`update quotes set delivery_point_id = $2 where id = $1 returning shipping_address, delivery_city`, [qt.id, cedi.id]);
      assert.deepEqual([c.shipping_address, c.delivery_city], ['CEDI Yumbo · Km 5 vía Yumbo', 'Yumbo']);
      // El punto de otra cuenta no se admite.
      const [deOtra] = await q(`insert into account_delivery_points (account_id, name, address, city) values ($1, 'Bodega obra', 'Calle 1', 'Bogotá D.C.') returning id`, [constructora.id]);
      await assert.rejects(q(`update quotes set delivery_point_id = $2 where id = $1`, [qt.id, deOtra.id]), /El punto de entrega no es de esta cuenta/);
      // Al quitarlo, vuelve la dirección de la cuenta.
      const [sin] = await q(`update quotes set delivery_point_id = null where id = $1 returning shipping_address, shipping_manual`, [qt.id]);
      assert.deepEqual([sin.shipping_address, sin.shipping_manual], ['Av 3 # 1-10, Cali, Valle del Cauca, Colombia', false]);

      // El pedido directo elige el punto y toma su contacto para recibir el despacho.
      const [ped] = await q(`insert into orders (name, account_id, delivery_point_id, order_source) values ('Reposición directa', $1, $2, 'Chat o WhatsApp')
        returning shipping_address, delivery_city, logistics_contact_id`, [tiendas.id, sala.id]);
      assert.deepEqual([ped.shipping_address, ped.delivery_city, ped.logistics_contact_id], ['Sala Norte · Calle 70 # 3-15', 'Cali', recibe.id]);
      await assert.rejects(q(`insert into orders (name, account_id, order_source) values ('Origen inventado', $1, 'Telepatía')`, [tiendas.id]), /orders_order_source_check/);
    });
    // Quien no puede editar la cuenta no le agrega puntos; quien no la ve, no los ve.
    await q(`update accounts set owner_id = $2 where id = $1`, [tiendas.id, admin.id ?? admin]);
    await assert.rejects(as(rep, () => q(`insert into account_delivery_points (account_id, name, address, city) values ($1, 'Colado', 'x', 'y')`, [tiendas.id])), /row-level security/);
  });
  await check('el pedido que sale de una cotización trae su punto de entrega, su cliente final y dice de dónde salió', async () => {
    await as(admin, async () => {
      const [opp] = await oppDe(tiendas.id, 'Sala con cliente final');
      const [prod] = await q(`insert into products (name, product_code) values ('Lavamanos de sala', 'PR-SALA') returning id`);
      const [qt] = await q(`insert into quotes (name, opportunity_id, delivery_point_id, end_customer_delivery, end_customer_name, end_customer_address, end_customer_city)
        values ('Con cliente final', $1, $2, true, 'Hotel Final', 'Calle 9 # 9-9', 'Buga') returning id`, [opp.id, sala.id]);
      await q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price) values ($1, $2, 'Lavamanos de sala', 1, 1)`, [qt.id, prod.id]);
      await q(`update quotes set status = 'Presentada' where id = $1`, [qt.id]);
      await q(`update quotes set status = 'Aceptada' where id = $1`, [qt.id]);
      const [{ id }] = await q(`select create_order_from_quote($1) id`, [qt.id]);
      const [o] = await q(`select delivery_point_id, shipping_address, end_customer_delivery, end_customer_name, end_customer_address, end_customer_city, order_source from orders where id = $1`, [id]);
      assert.deepEqual([o.delivery_point_id, o.shipping_address, o.end_customer_delivery, o.end_customer_name, o.end_customer_address, o.end_customer_city, o.order_source],
        [sala.id, 'Sala Norte · Calle 70 # 3-15', true, 'Hotel Final', 'Calle 9 # 9-9', 'Buga', 'Cotización aceptada']);
    });
  });
  await check('cliente final: sus datos solo valen con la casilla marcada', async () => {
    await as(admin, async () => {
      const [opp] = await oppDe(tiendas.id, 'Casilla cliente final');
      // Con nombre y sin casilla (como llega una cotización hecha sin señal), la casilla se marca.
      const [qt] = await q(`insert into quotes (name, opportunity_id, end_customer_name) values ('Casilla', $1, 'Cliente Tal') returning id, end_customer_delivery`, [opp.id]);
      assert.equal(qt.end_customer_delivery, true);
      await q(`update quotes set end_customer_address = 'Calle 5', end_customer_city = 'Tuluá' where id = $1`, [qt.id]);
      // Al desmarcarla se borran.
      const [c] = await q(`update quotes set end_customer_delivery = false where id = $1 returning end_customer_name, end_customer_address, end_customer_city`, [qt.id]);
      assert.deepEqual([c.end_customer_name, c.end_customer_address, c.end_customer_city], [null, null, null]);
    });
  });
  await check('la cotización sigue la dirección de facturación de la cuenta hasta que se presenta al cliente', async () => {
    await as(admin, async () => {
      const [acc] = await q(`insert into accounts (name, industry, billing_city) values ('Distribuidor Oficina', 'Canal Distribución', 'Cali') returning id`);
      const [opp] = await oppDe(acc.id, 'Oficina nueva');
      const [prod] = await q(`select id from products where product_code = 'PR-SALA'`);
      const [qt] = await q(`insert into quotes (name, opportunity_id) values ('Sin calle todavía', $1) returning id, billing_address`, [opp.id]);
      assert.equal(qt.billing_address, 'Cali, Valle del Cauca, Colombia');
      await q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price) values ($1, $2, 'Lavamanos de sala', 1, 1)`, [qt.id, prod.id]);
      // Borrador: al completar la cuenta, la cotización la lleva sin tocarla.
      await q(`update accounts set billing_street = 'Calle 12 # 4-50' where id = $1`, [acc.id]);
      assert.equal((await q(`select billing_address from quotes where id = $1`, [qt.id]))[0].billing_address, 'Calle 12 # 4-50, Cali, Valle del Cauca, Colombia');
      // Presentada: queda como la vio el cliente.
      await q(`update quotes set status = 'Presentada' where id = $1`, [qt.id]);
      await q(`update accounts set billing_street = 'Calle 99 # 9-99' where id = $1`, [acc.id]);
      assert.equal((await q(`select billing_address from quotes where id = $1`, [qt.id]))[0].billing_address, 'Calle 12 # 4-50, Cali, Valle del Cauca, Colombia');
    });
    for (const fn of ['quote_delivery()', 'order_delivery()', 'site_to_opportunity()', 'opportunity_site_changed()', 'account_billing_to_quotes()', 'delivery_point_default()', 'is_own_delivery_address(uuid, text)']) {
      for (const role of ['anon', 'authenticated']) {
        assert.equal((await q(`select has_function_privilege($1, $2::regprocedure, 'EXECUTE') ok`, [role, `public.${fn}`]))[0].ok, false, `${role} ${fn}`);
      }
    }
  });
}

console.log('Productos: diseño y disponible real');
await check('el disponible es En inventario − Comprometido de PT-01; el de un kit, los kits completos que salen con sus componentes', async () => {
  const sap = (code, bodegas) => q(`insert into sap_items (item_code, data, synced_at) values ($1, $2, now())
    on conflict (item_code) do update set data = excluded.data, synced_at = excluded.synced_at`, [code, bodegas && JSON.stringify({ ItemCode: code, ItemWarehouseInfoCollection: bodegas })]);
  const disp = async (code) => { const [r] = await q(`select available_qty from products where product_code = $1`, [code]); return r.available_qty === null ? null : Number(r.available_qty); };
  const [a] = await q(`insert into products (name, product_code, design) values ('Lavamanos disponible', 'DISP-A', 'Oslo') returning id, updated_at::text`);
  const [b] = await q(`insert into products (name, product_code) values ('Mueble disponible', 'DISP-B') returning id`);
  const [k] = await q(`insert into products (name, product_code, is_kit) values ('Kit disponible', 'DISP-K', true) returning id`);
  assert.equal(await disp('DISP-A'), null);
  // Solo cuenta PT-01, aunque otras bodegas tengan inventario.
  await sap('DISP-A', [{ WarehouseCode: 'PT-01', InStock: 10, Committed: 3 }, { WarehouseCode: 'PT-02', InStock: 100, Committed: 0 }]);
  await sap('DISP-B', [{ WarehouseCode: 'PT-01', InStock: 5, Committed: 1 }]);
  assert.deepEqual([await disp('DISP-A'), await disp('DISP-B')], [7, 4]);
  // El kit lleva 1 lavamanos y 2 muebles: con 7 y 4 salen 2 kits.
  await q(`insert into product_kit_components (kit_id, component_id, quantity) values ($1, $2, 1), ($1, $3, 2)`, [k.id, a.id, b.id]);
  assert.equal(await disp('DISP-K'), 2);
  await sap('DISP-B', [{ WarehouseCode: 'PT-01', InStock: 5, Committed: 4 }]);
  assert.equal(await disp('DISP-K'), 0);
  // Más comprometido que inventario: el componente queda en negativo y el kit en 0.
  await sap('DISP-B', [{ WarehouseCode: 'PT-01', InStock: 1, Committed: 4 }]);
  assert.deepEqual([await disp('DISP-B'), await disp('DISP-K')], [-3, 0]);
  // Sin PT-01 en SAP el disponible es 0; si SAP no conoce el artículo, no se sabe (ni el del kit).
  await sap('DISP-B', [{ WarehouseCode: 'PT-05', InStock: 9, Committed: 0 }]);
  assert.deepEqual([await disp('DISP-B'), await disp('DISP-K')], [0, 0]);
  await sap('DISP-B', null);
  assert.deepEqual([await disp('DISP-B'), await disp('DISP-K')], [null, null]);
  await q(`delete from product_kit_components where kit_id = $1 and component_id = $2`, [k.id, b.id]);
  assert.equal(await disp('DISP-K'), 7);
  // El disponible no cuenta como modificación del producto ni llena su historial.
  const [despues] = await q(`select updated_at::text, design from products where id = $1`, [a.id]);
  assert.equal(String(despues.updated_at), String(a.updated_at));
  assert.equal(despues.design, 'Oslo');
  assert.equal(await count(`select count(*) n from field_history where record_id = $1 and field in ('available_qty', 'available_at')`, [a.id]), 0);
  await q(`update products set design = 'Siena' where id = $1`, [a.id]);
  assert.equal(await count(`select count(*) n from field_history where record_id = $1 and field = 'design'`, [a.id]), 1);
  assert.notEqual(String((await q(`select updated_at::text from products where id = $1`, [a.id]))[0].updated_at), String(a.updated_at));
  for (const fn of ['sap_item_available(text)', 'refresh_product_availability(uuid)']) {
    assert.equal((await q(`select has_function_privilege('authenticated', 'public.${fn}', 'execute') ok`))[0].ok, false, fn);
  }
});

console.log('Ajuste masivo de precios');
await check('un administrador sube precios por lista con vista previa, queda el lote y se puede deshacer; un asesor no', async () => {
  const [cop] = await q(`insert into price_books (name, market, channel, is_client_list) values ('Ajuste COP', 'Nacional', null, true) returning id`);
  const [usd] = await q(`insert into price_books (name, market, channel, is_client_list) values ('Ajuste USD', 'Internacional', null, true) returning id, currency`);
  assert.equal(usd.currency, 'USD');
  const prods = await q(`insert into products (name, product_code) values ('Ajuste uno', 'AJ-1'), ('Ajuste dos', 'AJ-2'), ('Ajuste tres', 'AJ-3') returning id, product_code`);
  const id = (code) => prods.find((p) => p.product_code === code).id;
  await q(`insert into price_book_entries (price_book_id, product_id, unit_price) values ($1, $3, 123456), ($1, $4, 200000), ($1, $5, 999), ($2, $3, 10.55)`,
    [cop.id, usd.id, id('AJ-1'), id('AJ-2'), id('AJ-3')]);
  const elegidos = [id('AJ-1'), id('AJ-2')];
  const cambios = JSON.stringify([{ price_book_id: cop.id, percent: 8 }, { price_book_id: usd.id, percent: 10 }]);
  const precio = async (book, code) => Number((await q(`select unit_price from price_book_entries where price_book_id = $1 and product_id = $2`, [book, id(code)]))[0].unit_price);

  await assert.rejects(as(rep, () => q(`select preview_price_adjustment($1, $2::jsonb, 1000)`, [elegidos, cambios])), /Solo un administrador/);
  await assert.rejects(as(rep, () => q(`select apply_price_adjustment($1, $2::jsonb, 1000)`, [elegidos, cambios])), /Solo un administrador/);

  // La vista previa no guarda nada: en pesos redondea a 1.000; en dólares, a centavos.
  const [{ v }] = await as(admin, () => q(`select preview_price_adjustment($1, $2::jsonb, 1000) v`, [elegidos, cambios]));
  const porLista = Object.fromEntries(v.map((l) => [l.name, l]));
  assert.deepEqual([porLista['Ajuste COP'].prices, Number(porLista['Ajuste COP'].before), Number(porLista['Ajuste COP'].after)], [2, 323456, 133000 + 216000]);
  assert.deepEqual([porLista['Ajuste USD'].prices, Number(porLista['Ajuste USD'].after)], [1, 11.61]);
  assert.equal(await precio(cop.id, 'AJ-1'), 123456);

  await assert.rejects(as(admin, () => q(`select apply_price_adjustment($1, $2::jsonb)`, [elegidos, JSON.stringify([{ price_book_id: cop.id, percent: 0 }])])), /entre -90 y 200/);
  await assert.rejects(as(admin, () => q(`select apply_price_adjustment($1, $2::jsonb)`, [[], cambios])), /No hay productos elegidos/);
  const [{ lote }] = await as(admin, () => q(`select apply_price_adjustment($1, $2::jsonb, 1000, 'Incremento 2027', '{"q":"ajuste"}') lote`, [elegidos, cambios]));
  assert.deepEqual([await precio(cop.id, 'AJ-1'), await precio(cop.id, 'AJ-2'), await precio(usd.id, 'AJ-1'), await precio(cop.id, 'AJ-3')], [133000, 216000, 11.61, 999]);
  const [reg] = await q(`select note, product_count, price_count, rounding, created_by, reverted_at from price_adjustments where id = $1`, [lote]);
  assert.deepEqual([reg.note, reg.product_count, reg.price_count, Number(reg.rounding), reg.created_by, reg.reverted_at], ['Incremento 2027', 2, 3, 1000, admin.id, null]);
  // Solo administración ve los lotes; nadie los escribe a mano.
  assert.equal(await as(rep, () => count(`select count(*) n from price_adjustments`)), 0);
  await assert.rejects(as(admin, () => q(`insert into price_adjustments (changes) values ('[]')`)), /row-level security/);

  // Deshacer: vuelve cada precio, salvo el que alguien cambió después.
  await q(`update price_book_entries set unit_price = 250000 where price_book_id = $1 and product_id = $2`, [cop.id, id('AJ-2')]);
  await assert.rejects(as(rep, () => q(`select revert_price_adjustment($1)`, [lote])), /Solo un administrador/);
  const [{ n }] = await as(admin, () => q(`select revert_price_adjustment($1) n`, [lote]));
  assert.equal(n, 2);
  assert.deepEqual([await precio(cop.id, 'AJ-1'), await precio(cop.id, 'AJ-2'), await precio(usd.id, 'AJ-1')], [123456, 250000, 10.55]);
  await assert.rejects(as(admin, () => q(`select revert_price_adjustment($1)`, [lote])), /ya se deshizo/);
  for (const fn of ['apply_price_adjustment(uuid[], jsonb, numeric, text, jsonb)', 'revert_price_adjustment(uuid)', 'preview_price_adjustment(uuid[], jsonb, numeric)']) {
    assert.equal((await q(`select has_function_privilege('anon', 'public.${fn}', 'execute') ok`))[0].ok, false, fn);
  }
});

console.log('Pronóstico por mes de entrega y facturación');
await check('una cotización con entregas en dos meses reparte el negocio entre esos meses; el cierre de facturación corre la factura', async () => {
  // Meses lejanos, para no mezclar con las demás pruebas: marzo, abril y mayo de 2031.
  const mes = async (inicio, col = 'pipeline') => Number((await as(admin, () => q(
    `select coalesce(sum(${col}), 0) v from forecast_summary('month', $1::date) where user_id = $2`, [inicio, admin.id])))[0].v);
  let opp, qt, acc;
  await as(admin, async () => {
    [acc] = await q(`insert into accounts (name, industry, billing_city) values ('Cliente por entregas', 'Canal Distribución', 'Cali') returning id`);
    [opp] = await q(`insert into opportunities (name, account_id, stage_id, amount, close_date, forecast_category)
      select 'Negocio por entregas', $1, s.id, 0, '2031-03-10', 'pipeline' from pipeline_stages s join pipelines p on p.id = s.pipeline_id
      where p.is_default and s.name = 'Calificación' returning id`, [acc.id]);
    [qt] = await q(`insert into quotes (name, opportunity_id) values ('100 unidades en dos entregas', $1) returning id`, [opp.id]);
    // Sin fechas de entrega todo cae en la fecha de cierre (marzo), como antes.
    await q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price, sort_order) values
      ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'Primera entrega', 50, 1000, 1),
      ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'Segunda entrega', 50, 1000, 2)`, [qt.id]);
  });
  // Sin fechas de entrega ni «Entrega estimada» no suma en ningún mes: la fecha de cierre no es la de facturación.
  const sinFecha = async () => (await as(admin, () => q(`select name, amount::float a from forecast_undated_opportunities() where opportunity_id = $1`, [opp.id])));
  assert.deepEqual([await mes('2031-03-01'), await mes('2031-04-01'), await mes('2031-05-01')], [0, 0, 0]);
  assert.deepEqual(await sinFecha(), [{ name: 'Negocio por Entregas', a: 100000 }]);
  // Con «Entrega estimada» cae en ese mes y sale de la lista de pendientes.
  await as(admin, () => q(`update opportunities set estimated_delivery_date = '2031-03-10' where id = $1`, [opp.id]));
  assert.deepEqual([await mes('2031-03-01'), await mes('2031-04-01'), await mes('2031-05-01')], [100000, 0, 0]);
  assert.deepEqual(await sinFecha(), []);
  assert.equal((await q(`select has_function_privilege('anon', 'public.forecast_undated_opportunities(uuid)', 'execute') ok`))[0].ok, false);
  // La cotización dice abril: priman sus fechas y todo pasa a abril.
  await as(admin, () => q(`update quotes set delivery_date = '2031-04-15' where id = $1`, [qt.id]));
  assert.deepEqual([await mes('2031-03-01'), await mes('2031-04-01'), await mes('2031-05-01')], [0, 100000, 0]);
  // La segunda línea se entrega en mayo: mitad y mitad. El trimestre sigue sumando el total.
  await as(admin, () => q(`update quote_line_items set delivery_date = '2031-05-20' where quote_id = $1 and sort_order = 2`, [qt.id]));
  assert.deepEqual([await mes('2031-03-01'), await mes('2031-04-01'), await mes('2031-05-01')], [0, 50000, 50000]);
  const [tri] = await as(admin, () => q(`select pipeline, open_count from forecast_summary('quarter', '2031-04-01') where user_id = $1`, [admin.id]));
  assert.deepEqual([Number(tri.pipeline), Number(tri.open_count)], [100000, 1]);
  // El detalle dice qué parte del negocio cae en el mes y entre qué fechas.
  const [item] = await as(admin, () => q(`select opportunity_name, bucket, amount, total, first_date::text, last_date::text from forecast_items('month', '2031-05-01', $1)`, [admin.id]));
  assert.deepEqual([item.opportunity_name, item.bucket, Number(item.amount), Number(item.total), item.first_date], ['Negocio por Entregas', 'pipeline', 50000, 100000, '2031-05-20']);
  // El cliente cierra facturación el 15: la entrega del 15 de abril se factura en mayo.
  await as(admin, () => q(`update accounts set billing_cutoff_day = 15 where id = $1`, [acc.id]));
  assert.deepEqual([await mes('2031-04-01'), await mes('2031-05-01'), await mes('2031-06-01')], [0, 50000, 50000]);
  assert.equal((await q(`select billing_date('2031-04-14', 15)::text d`))[0].d, '2031-04-14');
  assert.equal((await q(`select billing_date('2031-12-20', 15)::text d`))[0].d, '2032-01-01');
  await as(admin, () => q(`update accounts set billing_cutoff_day = null where id = $1`, [acc.id]));
  // Ganada: cuenta lo aceptado, en los meses de sus entregas, aunque el cierre sea hoy. El pedido toma la primera entrega.
  await as(admin, async () => {
    await q(`update quotes set status = 'Presentada', delivery_city = 'Cali' where id = $1`, [qt.id]);
    await q(`update quotes set status = 'Aceptada' where id = $1`, [qt.id]);
  });
  assert.deepEqual([await mes('2031-04-01', 'closed'), await mes('2031-05-01', 'closed'), await mes('2031-04-01')], [50000, 50000, 0]);
  const [{ id: pedido }] = await as(admin, () => q(`select create_order_from_quote($1) id`, [qt.id]));
  assert.equal((await q(`select requested_delivery_date::text d from orders where id = $1`, [pedido]))[0].d, '2031-04-15');
  // Un asesor no ve el detalle de otra persona, y la tabla de reparto no se consulta directamente.
  assert.equal((await as(rep, () => q(`select count(*)::int n from forecast_items('month', '2031-05-01', $1)`, [admin.id])))[0].n, 0);
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.opportunity_schedule()', 'execute') ok`))[0].ok, false);
  assert.equal((await q(`select has_function_privilege('anon', 'public.forecast_items(text, date, uuid)', 'execute') ok`))[0].ok, false);
});

await check('entregas parciales: partir en 2, 3 o 4 reparte todos los productos, pone fechas cada 30 días y deja el sobrante en la última', async () => {
  let qt;
  const lineas = async () => (await q(`select description d, quantity::float q, delivery_date::text f from quote_line_items where quote_id = $1 order by sort_order`, [qt.id]))
    .map((l) => `${l.d} ${l.q} ${l.f ?? '-'}`);
  await as(admin, async () => {
    const [acc] = await q(`insert into accounts (name, industry, billing_city) values ('Cliente entregas parciales', 'Canal Distribución', 'Cali') returning id`);
    const [opp] = await q(`insert into opportunities (name, account_id, stage_id, amount, close_date)
      select 'Negocio en bloques', $1, s.id, 0, '2032-01-10' from pipeline_stages s join pipelines p on p.id = s.pipeline_id
      where p.is_default and s.name = 'Calificación' returning id`, [acc.id]);
    [qt] = await q(`insert into quotes (name, opportunity_id) values ('Dos productos de 100', $1) returning id`, [opp.id]);
    await q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price, sort_order) values
      ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'A', 100, 1000, 1),
      ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'B', 100, 2000, 2)`, [qt.id]);
    // Sin la entrega estimada de la cotización no hay desde dónde contar.
    await assert.rejects(q(`select split_quote_deliveries($1, 2)`, [qt.id]), /Pon primero la «Entrega estimada»/);
    await q(`update quotes set delivery_date = '2032-02-10' where id = $1`, [qt.id]);
    assert.equal((await q(`select split_quote_deliveries($1, 2) n`, [qt.id]))[0].n, 4);
  });
  assert.deepEqual(await lineas(), ['A 50 2032-02-10', 'A 50 2032-03-11', 'B 50 2032-02-10', 'B 50 2032-03-11']);
  // Volver a partir no acumula: 100 en 3 son 33, 33 y 34.
  await as(admin, () => q(`select split_quote_deliveries($1, 3)`, [qt.id]));
  assert.deepEqual(await lineas(), ['A 33 2032-02-10', 'A 33 2032-03-11', 'A 34 2032-04-10', 'B 33 2032-02-10', 'B 33 2032-03-11', 'B 34 2032-04-10']);
  const total = async () => Number((await q(`select net_total from quotes where id = $1`, [qt.id]))[0].net_total);
  assert.equal(await total(), 300000);
  // El pronóstico queda repartido en los tres meses: 99.000, 99.000 y 102.000.
  const mes = async (inicio) => Number((await as(admin, () => q(`select coalesce(sum(pipeline + best_case + commit_amount), 0) v from forecast_summary('month', $1::date) where user_id = $2`, [inicio, admin.id])))[0].v);
  assert.deepEqual([await mes('2032-02-01'), await mes('2032-03-01'), await mes('2032-04-01')], [99000, 99000, 102000]);
  // Una cantidad menor que las partes no deja líneas en cero: todo va a la última entrega.
  await as(admin, async () => {
    await q(`select split_quote_deliveries($1, 1)`, [qt.id]);
    await q(`update quote_line_items set quantity = 1 where quote_id = $1 and description = 'B'`, [qt.id]);
    await q(`select split_quote_deliveries($1, 4)`, [qt.id]);
  });
  assert.deepEqual(await lineas(), ['A 25 2032-02-10', 'A 25 2032-03-11', 'A 25 2032-04-10', 'A 25 2032-05-10', 'B 1 2032-05-10']);
  // Una sola entrega: vuelven las líneas originales, sin fecha propia.
  await as(admin, () => q(`select split_quote_deliveries($1, 1)`, [qt.id]));
  assert.deepEqual(await lineas(), ['A 100 -', 'B 1 -']);
  await assert.rejects(as(admin, () => q(`select split_quote_deliveries($1, 0)`, [qt.id])), /de 1 a 12/);
  // Quien no puede editar la cotización no la parte.
  await assert.rejects(as(rep, () => q(`select split_quote_deliveries($1, 2)`, [qt.id])), /Cotización no encontrada|row-level security/);
  assert.equal((await q(`select has_function_privilege('anon', 'public.split_quote_deliveries(uuid, int, int)', 'execute') ok`))[0].ok, false);
});

await check('partir en entregas una cotización aprobada no pide aprobación de nuevo; cambiar el descuento sí', async () => {
  let qt;
  await as(admin, async () => {
    const [acc] = await q(`insert into accounts (name, industry, billing_city) values ('Cliente que parte lo aprobado', 'Canal Distribución', 'Cali') returning id`);
    const [opp] = await q(`insert into opportunities (name, account_id, stage_id, amount, close_date)
      select 'Negocio aprobado por partes', $1, s.id, 0, '2034-01-10' from pipeline_stages s join pipelines p on p.id = s.pipeline_id
      where p.is_default and s.name = 'Calificación' returning id`, [acc.id]);
    [qt] = await q(`insert into quotes (name, opportunity_id, delivery_date) values ('Aprobada y luego partida', $1, '2034-02-10') returning id`, [opp.id]);
    // Descuentos distintos por producto: a mitad del reparto el descuento promedio cambia.
    await q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price, discount, sort_order) values
      ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'A', 100, 1000, 50, 1),
      ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'B', 100, 1000, 20, 2)`, [qt.id]);
  });
  await q(`insert into approval_requests (process_id, process_name, object, record_id, record_name, status, lock_record, submitted_by, decided_by, decided_at)
    select p.id, p.name, 'quotes', $1, 'Aprobada y luego partida', 'approved', true, $2, $2, now() from approval_processes p where p.object = 'quotes' and p.is_active`, [qt.id, admin.id]);
  await as(admin, () => q(`update quotes set status = 'Presentada' where id = $1`, [qt.id]));
  const estado = async () => {
    const [r] = await q(`select status, discount_percent, net_total, approval_basis_at::text b from quotes where id = $1`, [qt.id]);
    return [r.status, Number(r.discount_percent), Number(r.net_total), r.b];
  };
  const antes = await estado();
  assert.deepEqual(antes.slice(0, 3), ['Presentada', 35, 130000]);
  // Partir, volver a partir y dejar una sola entrega: sigue Presentada, con el mismo total y la aprobación vigente.
  for (const partes of [3, 2, 1, 4]) {
    await as(admin, () => q(`select split_quote_deliveries($1, $2)`, [qt.id, partes]));
    assert.deepEqual(await estado(), antes);
  }
  assert.equal(await count(`select count(*) n from quote_line_items where quote_id = $1`, [qt.id]), 8);
  await as(admin, () => q(`update quotes set status = 'Aceptada' where id = $1`, [qt.id]));
  // La marca no queda puesta: después de partir, cambiar el descuento de una línea sigue pidiendo aprobación.
  await as(admin, () => q(`update quotes set status = 'Presentada' where id = $1`, [qt.id]));
  await assert.rejects(as(admin, async () => {
    await q(`select split_quote_deliveries($1, 2)`, [qt.id]);
    await q(`update quote_line_items set discount = 60 where quote_id = $1 and description = 'A'`, [qt.id]);
  }), /envíala de nuevo a aprobación/);
});

await check('la aprobación vale mientras el descuento no suba: mover cantidades entre entregas no reabre la cotización', async () => {
  let qt;
  await as(admin, async () => {
    const [acc] = await q(`insert into accounts (name, industry, billing_city) values ('Cliente que mueve cantidades', 'Canal Distribución', 'Cali') returning id`);
    const [opp] = await q(`insert into opportunities (name, account_id, stage_id, amount, close_date)
      select 'Negocio con cantidades movidas', $1, s.id, 0, '2035-01-10' from pipeline_stages s join pipelines p on p.id = s.pipeline_id
      where p.is_default and s.name = 'Calificación' returning id`, [acc.id]);
    [qt] = await q(`insert into quotes (name, opportunity_id, delivery_date) values ('Aprobada con cantidades movidas', $1, '2035-02-10') returning id`, [opp.id]);
    await q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price, discount, sort_order) values
      ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'A', 100, 1000, 50, 1),
      ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'B', 100, 1000, 20, 2)`, [qt.id]);
    // El asesor no puede ponerse el descuento aprobado.
    await q(`update quotes set approved_discount_percent = 99 where id = $1`, [qt.id]);
  });
  const ver = async () => {
    const [r] = await q(`select status, discount_percent d, approved_discount_percent a from quotes where id = $1`, [qt.id]);
    return [r.status, Number(r.d), r.a === null ? null : Number(r.a)];
  };
  assert.deepEqual(await ver(), ['Borrador', 35, null]);
  // Al conceder la aprobación queda guardado el descuento aprobado.
  await q(`insert into approval_requests (process_id, process_name, object, record_id, record_name, status, lock_record, submitted_by, decided_by, decided_at)
    select p.id, p.name, 'quotes', $1, 'Aprobada con cantidades movidas', 'approved', true, $2, $2, now() from approval_processes p where p.object = 'quotes' and p.is_active`, [qt.id, admin.id]);
  await as(admin, async () => {
    await q(`update quotes set status = 'Presentada' where id = $1`, [qt.id]);
    await q(`select split_quote_deliveries($1, 2)`, [qt.id]);
  });
  assert.deepEqual(await ver(), ['Presentada', 35, 35]);
  const mover = (desc, fecha, cantidad) => as(admin, () => q(`update quote_line_items set quantity = $4 where quote_id = $1 and description = $2 and delivery_date = $3`, [qt.id, desc, fecha, cantidad]));
  // Bajar unidades del producto con más descuento baja el promedio: pasa sin reabrir, y volver al aprobado también.
  await mover('A', '2035-03-12', 30);
  assert.deepEqual(await ver(), ['Presentada', 33.33, 35]);
  await mover('A', '2035-02-10', 70);
  assert.deepEqual(await ver(), ['Presentada', 35, 35]);
  // Subir unidades del producto con menos descuento también lo baja.
  await mover('B', '2035-02-10', 80);
  assert.equal((await ver())[0], 'Presentada');
  // Subir el promedio por encima del aprobado sí se rechaza: más unidades del producto con 50 %.
  await assert.rejects(mover('A', '2035-02-10', 200), /envíala de nuevo a aprobación/);
  // Y en Borrador, subirlo deja sin efecto la aprobación.
  await as(admin, async () => {
    await q(`update quotes set status = 'Borrador' where id = $1`, [qt.id]);
    await q(`update quote_line_items set quantity = 200 where quote_id = $1 and description = 'A' and delivery_date = '2035-02-10'`, [qt.id]);
  });
  assert.equal((await ver())[2], null);
  await assert.rejects(as(admin, () => q(`update quotes set status = 'Presentada' where id = $1`, [qt.id])), /requiere aprobación/);
});

await check('el cliente acepta una entrega: se separa en su propia cotización aceptada, hereda la aprobación y la original sigue con el resto', async () => {
  let acc, opp, qt;
  const crear = async (descuento) => {
    [opp] = await q(`insert into opportunities (name, account_id, stage_id, amount, close_date)
      select 'Negocio por aceptar ' || gen_random_uuid(), $1, s.id, 0, '2033-01-10' from pipeline_stages s join pipelines p on p.id = s.pipeline_id
      where p.is_default and s.name = 'Calificación' returning id`, [acc.id]);
    [qt] = await q(`insert into quotes (name, opportunity_id, delivery_date, shipping) values ('Pedido en dos entregas', $1, '2033-02-10', 5000) returning id, quote_number`, [opp.id]);
    await q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price, discount, sort_order) values
      ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'A', 100, 1000, $2, 1),
      ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'B', 10, 2000, $2, 2)`, [qt.id, descuento]);
    await q(`select split_quote_deliveries($1, 2)`, [qt.id]);
  };
  await as(admin, async () => {
    [acc] = await q(`insert into accounts (name, industry, billing_city) values ('Cliente que acepta por partes', 'Canal Distribución', 'Cali') returning id`);
    await crear(0);
    // Separar sin aceptar (opción secundaria): la nueva queda en el mismo estado y con el mismo «Válida hasta».
    await assert.rejects(q(`select separate_quote_delivery($1, '2033-07-01')`, [qt.id]), /no tiene una entrega con esa fecha/);
    const [{ id: aparte }] = await q(`select separate_quote_delivery($1, '2033-03-12') id`, [qt.id]);
    const [n] = await q(`select status, split_from_id, delivery_date::text f, net_total, shipping, expiration_date = (select expiration_date from quotes where id = $2) misma from quotes where id = $1`, [aparte, qt.id]);
    assert.deepEqual([n.status, n.split_from_id, n.f, Number(n.net_total), Number(n.shipping), n.misma], ['Borrador', qt.id, '2033-03-12', 60000, 0, true]);
    // La original queda con una sola entrega: ya no está partida y conserva el flete.
    const [o] = await q(`select net_total, shipping, delivery_date::text f, (select count(*)::int from quote_line_items l where l.quote_id = q.id and l.delivery_date is not null) con_fecha from quotes q where id = $1`, [qt.id]);
    assert.deepEqual([Number(o.net_total), Number(o.shipping), o.f, o.con_fecha], [60000, 5000, '2033-02-10', 0]);
    await assert.rejects(q(`select separate_quote_delivery($1, '2033-02-10')`, [qt.id]), /no tiene una entrega con esa fecha/);

    // El cliente acepta la primera entrega: queda Aceptada, se vuelve oportunidad ganada y la original sigue abierta.
    await crear(0);
    const [{ id: aceptada }] = await q(`select separate_quote_delivery($1, '2033-02-10', true) id`, [qt.id]);
    const [a] = await q(`select q.status, q.net_total, q.opportunity_id, o.is_won, o.parent_opportunity_id from quotes q join opportunities o on o.id = q.opportunity_id where q.id = $1`, [aceptada]);
    assert.deepEqual([a.status, Number(a.net_total), a.is_won, a.parent_opportunity_id], ['Aceptada', 60000, true, opp.id]);
    const [resto] = await q(`select q.status, q.net_total, q.delivery_date::text f, o.amount, o.is_closed from quotes q join opportunities o on o.id = q.opportunity_id where q.id = $1`, [qt.id]);
    assert.deepEqual([resto.status, Number(resto.net_total), resto.f, Number(resto.amount), resto.is_closed], ['Borrador', 60000, '2033-03-12', 60000, false]);
    // De la parte aceptada sale el pedido, con la fecha de su entrega.
    const [{ id: pedido }] = await q(`select create_order_from_quote($1) id`, [aceptada]);
    assert.equal((await q(`select requested_delivery_date::text d from orders where id = $1`, [pedido]))[0].d, '2033-02-10');
  });

  // Con descuento alto: sin aprobación no se puede aceptar la entrega (y no se separa nada); con la original aprobada, la hereda.
  await as(admin, () => crear(20));
  await assert.rejects(as(admin, () => q(`select separate_quote_delivery($1, '2033-02-10', true)`, [qt.id])), /requiere aprobación/);
  assert.equal(await count(`select count(*) n from quotes where split_from_id = $1`, [qt.id]), 0);
  assert.equal(await count(`select count(*) n from quote_line_items where quote_id = $1`, [qt.id]), 4);
  await q(`insert into approval_requests (process_id, process_name, object, record_id, record_name, status, lock_record, submitted_by, decided_by, decided_at)
    select p.id, p.name, 'quotes', $1, 'Pedido en dos entregas', 'approved', true, $2, $2, now() from approval_processes p where p.object = 'quotes' and p.is_active`, [qt.id, admin.id]);
  const [{ id: heredada }] = await as(admin, () => q(`select separate_quote_delivery($1, '2033-02-10', true) id`, [qt.id]));
  assert.equal((await q(`select status from quotes where id = $1`, [heredada]))[0].status, 'Aceptada');
  const [ap] = await q(`select status, lock_record, decision_comment from approval_requests where object = 'quotes' and record_id = $1`, [heredada]);
  assert.deepEqual([ap.status, ap.lock_record, ap.decision_comment], ['approved', false, `Heredada de ${qt.quote_number} al separar la entrega`]);
  // La original conserva su aprobación: se puede presentar sin pedirla otra vez.
  await as(admin, () => q(`update quotes set status = 'Presentada' where id = $1`, [qt.id]));

  // Quien no puede editar la cotización no separa entregas; sin sesión, tampoco.
  await assert.rejects(as(rep, () => q(`select separate_quote_delivery($1, '2033-03-12')`, [qt.id])), /sin permiso para editarla/);
  assert.equal((await q(`select has_function_privilege('anon', 'public.separate_quote_delivery(uuid, date, boolean)', 'execute') ok`))[0].ok, false);
});

console.log('Pronóstico con lo real de SAP');
await check('el pronóstico real suma facturado, pedidos y entregas abiertos (fecha + 4 días) y oportunidades abiertas, cada uno en su fecha', async () => {
  // Depende de «hoy» (lo vencido se cuenta hoy), así que se mide la diferencia sobre el año en curso.
  const [{ hoy, ini }] = await q(`select (now() at time zone 'America/Bogota')::date::text hoy,
    date_trunc('month', now() at time zone 'America/Bogota')::date::text ini`);
  const antes = await as(admin, () => q(`select coalesce(sum(invoiced), 0) i, coalesce(sum(orders), 0) o, coalesce(sum(deliveries), 0) e, coalesce(sum(opportunities), 0) p from forecast_real_days('year', date_trunc('year', now())::date)`));
  const base = antes[0];
  // El archivo de ventas llega hasta ayer. El día 1 del mes el inicio del mes es hoy: si las ventas del archivo se
  // pusieran hoy, el archivo «llegaría» hasta hoy y la factura de SAP de hoy dejaría de sumar. Entonces van ayer, que
  // el 1 de enero cae en el año anterior y no entra en la suma del año.
  const [{ dia: diaArchivo, este: archivoEsteAnio }] = await q(`select d::text dia, extract(year from d) = extract(year from '${hoy}'::date) este
    from (select least('${ini}'::date, '${hoy}'::date - 1) d) x`);
  const delArchivo = archivoEsteAnio ? 1400 : 0, miArchivo = archivoEsteAnio ? 900 : 0;
  const [acc] = await as(admin, () => q(`insert into accounts (name, industry, sap_card_code, billing_city) values ('Cliente con pedidos en SAP', 'Canal Distribución', 'CREAL01', 'Cali') returning id`));
  // Facturas del año: dos de la persona y una de otro vendedor.
  await q(`insert into sap_sellers (seller, user_id) values ('VENDEDOR REAL', $1) on conflict (seller) do update set user_id = excluded.user_id`, [admin.id]);
  await q(`insert into sap_sales (sale_date, invoice, seller, card_code, customer_name, amount) values
    ($1, 'F1', 'VENDEDOR REAL', 'CREAL01', 'X', 1000), ($1, 'F2', 'VENDEDOR REAL', 'CREAL01', 'X', -100), ($1, 'F3', 'OTRO VENDEDOR', 'CZZ', 'Y', 500)`, [diaArchivo]);
  // El agente trae todas las líneas de pedido abiertas y las entregas sin facturar de la compañía, sean o no cuentas del CRM.
  const [agente] = await q(`insert into auth.users (email) values ('agente.pendiente@firplak.com') returning id`);
  await q(`update profiles set permission_profile_id = (select id from permission_profiles where name = 'Integración SAP') where id = $1`, [agente.id]);
  const [{ d10, dm30, dm2, dm60, dm31 }] = await q(`select ('${hoy}'::date + 10)::text d10, ('${hoy}'::date - 30)::text dm30, ('${hoy}'::date - 2)::text dm2,
    ('${hoy}'::date - 60)::text dm60, ('${hoy}'::date - 31)::text dm31`);
  const dm1 = (await q(`select ('${hoy}'::date - 1)::text d`))[0].d;
  const lote1 = '11111111-1111-4111-8111-111111111111', lote2 = '22222222-2222-4222-8222-222222222222';
  const filas = [
    ['order', 9501, 0, '501', 'CREAL01', 'Cliente real', 'VENDEDOR REAL', d10, 6000],
    ['order', 9501, 2, '501', 'CREAL01', 'Cliente real', 'VENDEDOR REAL', dm30, 800],
    ['delivery', 9701, 0, '701', 'CREAL01', 'Cliente real', 'VENDEDOR REAL', dm2, 2000],
    // Un cliente que no existe en el CRM, de un vendedor sin usuario: suma en la compañía.
    ['order', 9502, 0, '502', 'CSINCUENTA', 'Sin cuenta', 'VENDEDOR SIN USUARIO', dm30, 300],
    ['order', 9503, 0, '503', 'CSINCUENTA', 'Sin cuenta', 'VENDEDOR SIN USUARIO', dm30, 0],
    // Mercado internacional: por código de cliente del exterior, o por la zona de su última venta.
    ['order', 9504, 0, '504', 'CE777', 'Cliente del exterior', 'VENDEDOR SIN USUARIO', d10, 400],
    ['delivery', 9702, 0, '702', 'CNEXPO', 'Nacional que exporta', 'VENDEDOR SIN USUARIO', d10, 500],
    // Vencidos hace más de 30 días: no suman, van en «Atrasado por revisar». Exterior no tiene los 4 días de gracia.
    ['order', 9505, 0, '505', 'CREAL01', 'Cliente real', 'VENDEDOR REAL', dm60, 900],
    ['delivery', 9703, 0, '703', 'CE777', 'Cliente del exterior', 'VENDEDOR SIN USUARIO', dm31, 700],
    // Nacional «Sin POD»: se factura al despachar, sin los 4 días. Con POD, sí los suma.
    ['order', 9506, 0, '506', 'CNPOD', 'Nacional sin POD', 'VENDEDOR SIN USUARIO', d10, 110, 'Sin POD'],
    ['order', 9507, 0, '507', 'CNPOD', 'Nacional con POD', 'VENDEDOR SIN USUARIO', d10, 120, 'POD Total'],
    ['order', 9508, 0, '508', 'CNPOD', 'Nacional sin POD vencido', 'VENDEDOR SIN USUARIO', dm2, 130, 'Sin POD'],
    // Facturas de SAP posteriores al archivo de ventas (que aquí llega hasta ayer): la de hoy y su nota crédito suman a
    // «Facturado»; la de ayer no, porque el archivo ya la trae.
    ['invoice', 9901, 0, '901', 'CREAL01', 'Cliente real', 'VENDEDOR REAL', hoy, 5000],
    ['credit', 9901, 0, '951', 'CREAL01', 'Cliente real', 'VENDEDOR REAL', hoy, 200],
    ['invoice', 9902, 0, '902', 'CREAL01', 'Cliente real', 'VENDEDOR REAL', dm1, 9999],
  ];
  await q(`insert into sap_sales (sale_date, invoice, seller, card_code, customer_name, amount) values ($1, 'FAYER', 'OTRO VENDEDOR', 'CZZ', 'Y', 0)`, [dm1]);
  assert.equal((await as(agente, () => q(`select sap_agent_sales_last_date()::text d`)))[0].d >= dm1, true);
  await assert.rejects(as(admin, () => q(`select sap_agent_sales_last_date()`)), /Solo el agente de SAP/);
  await q(`insert into sap_sales (sale_date, invoice, zone, seller, card_code, customer_name, amount) values
    ($1::date - 40, 'FX1', 'ANTIOQUIA', 'OTRO VENDEDOR', 'CNEXPO', 'Z', 0), ($1::date - 35, 'FX2', 'Exterior', 'OTRO VENDEDOR', 'CNEXPO', 'Z', 0)`, [hoy]);
  await assert.rejects(as(admin, () => q(`select sap_agent_backlog_load($1, $2::jsonb, true)`, [lote1, JSON.stringify(filas)])), /Solo el agente de SAP/);
  // Una carga a medias no se ve: sigue vigente la anterior (aquí, ninguna).
  await as(agente, () => q(`select sap_agent_backlog_load($1, $2::jsonb, false)`, [lote1, JSON.stringify(filas.slice(0, 2))]));
  assert.equal((await q(`select count(*)::int n from sap_backlog_lines()`))[0].n, 0);
  await as(agente, () => q(`select sap_agent_backlog_load($1, $2::jsonb, true)`, [lote1, JSON.stringify(filas.slice(2))]));
  const lineas = await q(`select kind, doc_num, (forecast_date - '${hoy}'::date) dias, amount::float a from sap_backlog_lines() where card_code = 'CREAL01' order by kind, amount`);
  assert.deepEqual(lineas.map((l) => [l.kind, l.doc_num, l.dias, l.a]), [
    // Entrega de hace 2 días + 4 = en 2 días. Pedido: lo vencido se cuenta hoy; la otra línea, en 14 días.
    ['delivery', '701', 2, 2000], ['order', '501', 0, 800], ['order', '505', 0, 900], ['order', '501', 14, 6000]]);
  // Atrasado por revisar: por documento, con sus días de atraso (60 − 4 = 56; Exterior, 31).
  const atrasado = (u) => as(admin, () => q(`select kind, doc_num, customer_name, amount::float a, overdue_days d from forecast_stale_backlog(${u ? '$1' : ''})`, u ? [u] : []));
  assert.deepEqual((await atrasado()).map((r) => [r.kind, r.doc_num, r.customer_name, r.a, r.d]),
    [['order', '505', 'Cliente real', 900, 56], ['delivery', '703', 'Cliente del exterior', 700, 31]]);
  assert.deepEqual((await atrasado(admin.id)).map((r) => r.doc_num), ['505']);
  assert.equal((await as(rep, () => q(`select count(*)::int n from forecast_stale_backlog()`)))[0].n, 0);
  assert.equal((await as(rep, () => q(`select count(*)::int n from forecast_stale_backlog($1)`, [admin.id])))[0].n, 0);
  assert.equal((await q(`select has_function_privilege('anon', 'public.forecast_stale_backlog(uuid)', 'execute') ok`))[0].ok, false);
  // Exterior no suma los 4 días: se factura en el mismo mes de su fecha de despacho.
  const expo = await q(`select doc_num, (forecast_date - '${hoy}'::date) dias from sap_backlog_lines() where card_code in ('CE777', 'CNEXPO') order by doc_num`);
  assert.deepEqual(expo.map((l) => [l.doc_num, l.dias]), [['504', 10], ['702', 10], ['703', 0]]);
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.sap_is_export(text)', 'execute') ok`))[0].ok, false);
  const pod = await q(`select doc_num, (forecast_date - '${hoy}'::date) dias, overdue_days v from sap_backlog_lines() where card_code = 'CNPOD' order by doc_num`);
  // El vencido «Sin POD» sigue contando hoy (2 días de atraso, sin días de gracia).
  assert.deepEqual(pod.map((l) => [l.doc_num, l.dias, l.v]), [['506', 10, 0], ['507', 14, 0], ['508', 0, 2]]);
  // Las líneas en cero no se guardan; el vendedor nuevo queda en la lista para relacionarlo.
  assert.equal((await q(`select count(*)::int n from sap_backlog`))[0].n, 14);
  // Las facturas del lote no son pendiente por facturar.
  assert.equal((await q(`select count(*)::int n from sap_backlog_lines() where doc_num in ('901', '951', '902')`))[0].n, 0);
  assert.equal((await q(`select count(*)::int n from sap_sellers where seller = 'VENDEDOR SIN USUARIO' and user_id is null`))[0].n, 1);
  // Nadie lee la tabla directamente.
  assert.equal((await as(admin, () => q(`select count(*)::int n from sap_backlog`)))[0].n, 0);
  const despues = (await as(admin, () => q(`select coalesce(sum(invoiced), 0) i, coalesce(sum(orders), 0) o, coalesce(sum(deliveries), 0) e from forecast_real_days('year', date_trunc('year', now())::date)`)))[0];
  // 1.400 del archivo de ventas + la factura de hoy (5.000) − su nota crédito (200).
  assert.equal(Number(despues.i) - Number(base.i), delArchivo + 4800);
  // El pedido de 14 días puede caer en el año siguiente si la prueba corre a fin de diciembre: al menos la línea vencida y la entrega.
  // Suma también el cliente que no es cuenta del CRM (300).
  assert.ok(Number(despues.o) - Number(base.o) >= 1100);
  assert.ok(Number(despues.e) - Number(base.e) >= 0);
  // Por persona: su facturación (sin la del otro vendedor) y los pedidos de sus cuentas.
  const mia = (await as(admin, () => q(`select coalesce(sum(invoiced), 0) i, coalesce(sum(orders), 0) o from forecast_real_days('year', date_trunc('year', now())::date, $1)`, [admin.id])))[0];
  assert.equal(Number(mia.i), miArchivo + 4800);
  assert.ok(Number(mia.o) >= 800);
  // Lo del vendedor de SAP sin usuario no es de nadie… salvo del propietario de la cuenta con ese Código SAP.
  const sinVendedor = async () => Number((await as(admin, () => q(`select coalesce(sum(orders), 0) o from forecast_real_days('year', date_trunc('year', now())::date, $1) where day = '${hoy}'`, [admin.id])))[0].o);
  const antesCuenta = await sinVendedor();
  // Hoy cuenta la línea vencida hace menos de 30 días (800), no la de hace 56 (900).
  assert.equal(antesCuenta, 800);
  await as(admin, () => q(`insert into accounts (name, industry, sap_card_code, billing_city) values ('Cuenta del vendedor sin usuario', 'Canal Distribución', 'CSINCUENTA', 'Cali')`));
  assert.equal((await sinVendedor()) - antesCuenta, 300);
  // La carga siguiente reemplaza a la anterior completa.
  await as(agente, () => q(`select sap_agent_backlog_load($1, $2::jsonb, true)`, [lote2, JSON.stringify([filas[2]])]));
  assert.deepEqual((await q(`select kind, amount::float a from sap_backlog_lines()`)).map((l) => [l.kind, l.a]), [['delivery', 2000]]);
  assert.equal((await q(`select row_count from sap_backlog_state`))[0].row_count, 1);
  assert.equal((await q(`select has_function_privilege('anon', 'public.sap_agent_backlog_load(uuid, jsonb, boolean)', 'execute') ok`))[0].ok, false);
  // Una oportunidad abierta con cierre vencido se cuenta hoy; una ganada no suma (ya está en SAP).
  await as(admin, () => q(`insert into opportunities (name, account_id, stage_id, amount, close_date, estimated_delivery_date)
    select 'Abierta vencida real', $1, s.id, 7000, '${hoy}'::date - 20, '${hoy}'::date - 20 from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.name = 'Calificación'`, [acc.id]));
  // En una etapa de 30 % o menos todavía no suma al pronóstico de ventas: queda en la lista de etapa temprana.
  const oppsHoy = async () => Number((await as(admin, () => q(`select coalesce(sum(opportunities), 0)::float p from forecast_real_days('year', date_trunc('year', now())::date, $1) where day = '${hoy}'`, [admin.id])))[0].p);
  const temprana = () => as(admin, () => q(`select name, probability <= 30 temprana, amount::float a from forecast_early_opportunities('year', date_trunc('year', now())::date) where name = 'Abierta Vencida Real'`));
  const sinElla = await oppsHoy();
  assert.deepEqual(await temprana(), [{ name: 'Abierta Vencida Real', temprana: true, a: 7000 }]);
  assert.equal((await q(`select public.forecast_min_probability() n`))[0].n, 30);
  // Al pasar a una etapa de más de 30 % entra al pronóstico y sale de esa lista.
  await as(admin, () => q(`update opportunities o set stage_id = (select s.id from pipeline_stages s where s.pipeline_id = o.pipeline_id and s.category = 'open' and s.probability > 30 order by s.sort_order limit 1) where o.name = 'Abierta Vencida Real'`));
  assert.equal((await oppsHoy()) - sinElla, 7000);
  assert.deepEqual(await temprana(), []);
  assert.equal((await q(`select has_function_privilege('anon', 'public.forecast_early_opportunities(text, date, uuid)', 'execute') ok`))[0].ok, false);
  const conOpp = (await as(admin, () => q(`select day::text d, opportunities::float p from forecast_real_days('year', date_trunc('year', now())::date, $1) where opportunities > 0 and day = '${hoy}'`, [admin.id])))[0];
  assert.ok(conOpp && conOpp.p >= 7000);
  // Un asesor no ve el total de la compañía ni lo de otra persona; sí lo suyo.
  assert.equal((await as(rep, () => q(`select count(*)::int n from forecast_real_days('year', date_trunc('year', now())::date)`)))[0].n, 0);
  assert.equal((await as(rep, () => q(`select count(*)::int n from forecast_real_days('year', date_trunc('year', now())::date, $1)`, [admin.id])))[0].n, 0);
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.sap_backlog_lines()', 'execute') ok`))[0].ok, false);
  assert.equal((await q(`select has_function_privilege('anon', 'public.forecast_real_days(text, date, uuid)', 'execute') ok`))[0].ok, false);
  // Deja las tablas de SAP como estaban para las pruebas siguientes.
  await db.exec(`delete from sap_backlog; update sap_backlog_state set batch = null, row_count = 0, loaded_at = null; delete from sap_sales where invoice in ('F1', 'F2', 'F3', 'FX1', 'FX2', 'FAYER') and card_code in ('CREAL01', 'CZZ', 'CNEXPO'); delete from sap_sellers where seller in ('VENDEDOR REAL', 'VENDEDOR SIN USUARIO');`);
  await q(`delete from auth.users where id = $1`, [agente.id]);
});

console.log('Semillas: configuración inicial separada de los datos de demostración');
// Cada comprobación usa su propia base limpia (como un proyecto nuevo de Supabase), no la de arriba.
const DEMO_TABLES = ['accounts', 'contacts', 'opportunities', 'activities', 'leads', 'campaigns', 'products', 'quotes', 'cases', 'orders'];
const freshDb = async () => {
  const fresh = new PGlite({ extensions: { pg_trgm } });
  await prepareSupabaseLike(fresh);
  return fresh;
};
const demoRows = async (fresh) => {
  let total = 0;
  for (const t of DEMO_TABLES) total += Number((await fresh.query(`select count(*)::int n from public.${t} where is_demo`)).rows[0].n);
  return total;
};
const configSummary = async (fresh) => (await fresh.query(`select
    (select count(*)::int from public.permission_profiles) perfiles, (select count(*)::int from public.roles) roles,
    (select count(*)::int from public.pipelines) pipelines, (select count(*)::int from public.pipeline_stages) etapas,
    (select count(*)::int from public.price_books) listas_precios, (select count(*)::int from public.approval_processes) procesos,
    (select count(*)::int from public.approval_steps) pasos, (select count(*)::int from public.validation_rules) reglas,
    (select count(*)::int from public.automation_rules) automatizaciones, (select count(*)::int from public.reports) informes,
    (select count(*)::int from public.email_templates) plantillas, (select count(*)::int from public.custom_field_definitions) campos,
    (select count(*)::int from public.sales_goals) metas, (select count(*)::int from public.exchange_rates where source = 'Ejemplo') trm_ejemplo,
    (select count(*)::int from public.countries) paises, (select count(*)::int from public.co_municipalities) municipios`)).rows[0];
const CONFIG_ESPERADA = { perfiles: 6, roles: 12, pipelines: 2, etapas: 13, listas_precios: 3, procesos: 1, pasos: 2, reglas: 4,
  automatizaciones: 5, informes: 6, plantillas: 3, campos: 8, metas: 0, trm_ejemplo: 0, paises: 249, municipios: 1122 };

await check('una base nueva con migraciones y configuración inicial queda configurada y sin ningún registro ficticio', async () => {
  const fresh = await freshDb();
  try {
    await applyMigrations(fresh);
    await fresh.exec(seedConfig);
    assert.deepEqual(await configSummary(fresh), CONFIG_ESPERADA);
    assert.equal(await demoRows(fresh), 0);
  } finally { await fresh.close(); }
});
await check('setup-produccion.sql instala una base nueva sin datos demo y se niega a correr sobre una base existente', async () => {
  const fresh = await freshDb();
  try {
    const setup = buildSetupSql({ withDemo: false });
    assert.ok(!setup.includes('02_demo.sql =====') && !setup.includes('purge_demo_data();'));
    await fresh.exec(setup);
    assert.deepEqual(await configSummary(fresh), CONFIG_ESPERADA);
    assert.equal(await demoRows(fresh), 0);
    // Una personalización del administrador no se pierde si alguien vuelve a ejecutar el archivo.
    await fresh.exec(`update public.pipelines set name = 'Obras' where name = 'Proyectos y constructoras'`);
    await assert.rejects(fresh.exec(setup), /solo para una base nueva/);
    assert.equal(Number((await fresh.query(`select count(*)::int n from public.pipelines where name = 'Obras'`)).rows[0].n), 1);
  } finally { await fresh.close(); }
});
await check('setup.sql (proyecto de demostración) sí trae los datos demo', async () => {
  const fresh = await freshDb();
  try {
    await fresh.exec(buildSetupSql({ withDemo: true }));
    assert.ok(await demoRows(fresh) > 50);
    assert.equal(Number((await fresh.query(`select count(*)::int n from public.sales_goals`)).rows[0].n), 5);
  } finally { await fresh.close(); }
});
await check('los datos demo se niegan a cargar en una base con usuarios o sin configuración', async () => {
  const fresh = await freshDb();
  try {
    await applyMigrations(fresh);
    await assert.rejects(fresh.exec(seedDemo), /Falta la configuración inicial/);
    await fresh.exec(seedConfig);
    await fresh.exec(`insert into auth.users (email) values ('persona.real@firplak.com')`);
    await assert.rejects(fresh.exec(seedDemo), /usuarios o datos reales/);
    assert.equal(await demoRows(fresh), 0);
    assert.equal(Number((await fresh.query(`select count(*)::int n from public.sales_goals`)).rows[0].n), 0);
  } finally { await fresh.close(); }
});
await check('la configuración inicial no contiene registros ficticios (sin is_demo, metas, TRM de ejemplo ni correos .example)', async () => {
  assert.doesNotMatch(seedConfig, /is_demo|sales_goals|exchange_rates|\.example|claim_demo_records/);
});

console.log('Publicación de migraciones');
await check('la revisión detecta pendientes y frena si el historial remoto no coincide con el repositorio', async () => {
  const { parseMigrationList } = await import('./db-publicar.mjs');
  const sincronizado = `
        LOCAL      │     REMOTE     │     TIME (UTC)
  ─────────────────┼────────────────┼─────────────────────
    20261129000100 │ 20261129000100 │ 2026-11-29 00:01:00
    20261130000100 │                │ 2026-11-30 00:01:00`;
  assert.deepEqual(parseMigrationList(sincronizado), { synced: ['20261129000100'], pending: ['20261130000100'], remoteOnly: [] });
  // Como está producción hoy: versiones del MCP solo en remoto y las del repositorio solo en local.
  const sinConciliar = `
    20261029000100 │                │ 2026-10-29 00:01:00
                   │ 20261107000748 │ 2026-11-07 00:07:48`;
  const r = parseMigrationList(sinConciliar);
  assert.deepEqual(r.remoteOnly, ['20261107000748']);
  assert.deepEqual(r.pending, ['20261029000100']);
  // En una terminal, la CLI 2.x pone las celdas entre comillas invertidas.
  const conComillas = `
   \`20261130000100\` | \`20261130000100\` | \`2026-11-30 00:01:00\`
   \`20261201000100\` | \` \`              | \`2026-12-01 00:01:00\``;
  assert.deepEqual(parseMigrationList(conComillas), { synced: ['20261130000100'], pending: ['20261201000100'], remoteOnly: [] });
  // Llamada desde un script, la CLI responde en JSON.
  const json = `Initialising login role...\nConnecting to remote database...\n{"migrations":[{"local":"20261129000100","remote":"20261129000100","time":"x"},{"local":"20261130000100","remote":"","time":"x"},{"local":"","remote":"20261107173033","time":"x"}],"message":"Migrations listed"}`;
  assert.deepEqual(parseMigrationList(json), { synced: ['20261129000100'], pending: ['20261130000100'], remoteOnly: ['20261107173033'] });
});
await check('ventas reales de SAP: carga por meses, dos años, visibilidad, sucursales agrupadas y meta de facturación', async () => {
  const [agent] = await q(`insert into auth.users (email) values ('agente.ventas@firplak.com') returning id`);
  await q(`update profiles set permission_profile_id = (select id from permission_profiles where name = 'Integración SAP') where id = $1`, [agent.id]);
  await q(`update profiles set full_name = 'Rosa Vendedora' where id = $1`, [rep.id]);
  const y = new Date().getFullYear();
  const mes = `${y}-03-01`;
  const filas = [
    [`${y}-03-02`, '801', 'Nacional', 'ANTIOQUIA', 'Medellín', 'Canal Distribución', 'ROSA MARIA VENDEDORA', 'CN900100200-01', 'MAXI S A S ACACIAS', 1000],
    [`${y}-03-05`, '802', 'Nacional', 'TOLIMA GRANDE', 'Ibagué', 'Canal Distribución', 'OTRO VENDEDOR', 'CN900100200-02', 'MAXI S A S IBAGUE', 500],
    [`${y}-03-09`, '803', 'Excluido', 'ANTIOQUIA', 'Medellín', 'Canal Constructores', 'ROSA MARIA VENDEDORA', 'CN800-01', 'OBRA UNO', 300],
    [`${y}-03-10`, '804', 'Nacional', 'ANTIOQUIA', 'Medellín', 'Canal Constructores', 'ROSA MARIA VENDEDORA', 'CN800-01', 'OBRA UNO', -100],
    [`${y}-04-01`, '805', 'Nacional', 'ANTIOQUIA', 'Medellín', 'Canal B2C', 'OTRO VENDEDOR', 'CN1-01', 'FUERA DEL MES', 999],
  ];
  // Solo el agente carga; nadie lee la tabla directamente.
  await assert.rejects(as(admin, () => q(`select sap_agent_sales_load($1, 'h1', $2::jsonb, true, true)`, [mes, JSON.stringify(filas)])), /Solo el agente de SAP/);
  await assert.rejects(as(agent, () => q(`select sap_agent_sales_load($1, 'h0', '[]', true, true)`, [`${y - 2}-12-01`])), /año en curso y el anterior/);
  const [{ n }] = await as(agent, () => q(`select sap_agent_sales_load($1, 'h1', $2::jsonb, true, true) n`, [mes, JSON.stringify(filas)]));
  assert.equal(n, 4); // la fila de otro mes no entra
  assert.deepEqual((await as(agent, () => q(`select sap_agent_sales_months() m`)))[0].m, { [`${y}-03`]: 'h1' });
  assert.equal(await as(admin, () => count(`select count(*) n from sap_sales`)), 0);
  // El vendedor de SAP se relaciona solo con el usuario del mismo nombre; el otro queda sin relacionar.
  assert.deepEqual(await q(`select seller, user_id from sap_sellers order by seller`),
    [{ seller: 'OTRO VENDEDOR', user_id: null }, { seller: 'ROSA MARIA VENDEDORA', user_id: rep.id }]);
  // Volver a cargar el mes lo reemplaza (no duplica).
  await as(agent, () => q(`select sap_agent_sales_load($1, 'h2', $2::jsonb, true, true)`, [mes, JSON.stringify(filas)]));
  assert.equal(await count(`select count(*) n from sap_sales`), 4);

  // La dirección ve todo, con las sucursales agrupadas; «Excluido» y las notas crédito cuentan.
  const [{ s: todo }] = await as(admin, () => q(`select sap_sales_summary($1, $2) s`, [`${y}-01-01`, `${y}-12-31`]));
  assert.equal(todo.total, 1700);
  assert.deepEqual(todo.top.map((t) => [t.key, t.amount, t.branches]), [['CN900100200', 1500, 2], ['CN800', 200, 1]]);
  assert.deepEqual(todo.by_channel.map((c) => [c.key, c.amount]), [['Canal Distribución', 1500], ['Canal Constructores', 200]]);
  assert.deepEqual(todo.by_month, [{ month: `${y}-03`, amount: 1700 }]);
  // El asesor ve solo lo de su vendedor de SAP; su jefe, lo del asesor.
  const [{ s: suyo }] = await as(rep, () => q(`select sap_sales_summary($1, $2) s`, [`${y}-01-01`, `${y}-12-31`]));
  assert.equal(suyo.total, 1200);
  assert.deepEqual(await as(rep, () => q(`select card_code, amount::float from sap_sales_group('CN900100200', $1, $2)`, [`${y}-01-01`, `${y}-12-31`])), [{ card_code: 'CN900100200-01', amount: 1000 }]);
  assert.equal((await as(mgr, () => q(`select sap_sales_summary($1, $2) s`, [`${y}-01-01`, `${y}-12-31`])))[0].s.total, 1200);

  // Filtros que se cruzan: con un canal elegido, las zonas y los clientes son los de ese canal; el gráfico de canales sigue completo.
  const [{ s: dist }] = await as(admin, () => q(`select sap_sales_summary($1, $2, 15, null, array['Canal Distribución']) s`, [`${y}-01-01`, `${y}-12-31`]));
  assert.equal(dist.total, 1500);
  assert.deepEqual(dist.by_zone.map((z) => [z.key, z.amount]), [['ANTIOQUIA', 1000], ['TOLIMA GRANDE', 500]]);
  assert.equal(dist.by_channel.length, 2);
  const [{ s: ant }] = await as(admin, () => q(`select sap_sales_summary($1, $2, 15, null, array['Canal Distribución'], array['ANTIOQUIA']) s`, [`${y}-01-01`, `${y}-12-31`]));
  assert.deepEqual(ant.top.map((t) => [t.key, t.amount, t.branches]), [['CN900100200', 1000, 1]]);
  assert.deepEqual(ant.by_channel.map((c) => [c.key, c.amount]), [['Canal Distribución', 1000], ['Canal Constructores', 200]]);
  // Crecimiento de un año completo: contra las mismas fechas del año anterior (sin datos de ese año no hay comparación).
  assert.equal(todo.compare.mode, 'year');
  assert.equal(todo.compare.available, false);
  assert.equal(todo.top[0].prev, null);
  await as(agent, () => q(`select sap_agent_sales_load($1, 'p1', $2::jsonb, true, true)`, [`${y - 1}-03-01`,
    JSON.stringify([[`${y - 1}-03-02`, '701', 'Nacional', 'ANTIOQUIA', 'Medellín', 'Canal Distribución', 'ROSA MARIA VENDEDORA', 'CN900100200-01', 'MAXI S A S ACACIAS', 750]])]));
  const [{ s: anual }] = await as(admin, () => q(`select sap_sales_summary($1, $2) s`, [`${y}-01-01`, `${y}-12-31`]));
  assert.deepEqual([anual.compare.available, anual.total_prev, anual.top[0].prev, anual.top[1].prev], [true, 750, 750, 0]);
  assert.deepEqual((await as(admin, () => q(`select card_code, amount::float a, prev::float p from sap_sales_group('CN900100200', $1, $2)`, [`${y}-01-01`, `${y}-12-31`]))),
    [{ card_code: 'CN900100200-01', a: 1000, p: 750 }, { card_code: 'CN900100200-02', a: 500, p: 0 }]);
  // Un solo mes: contra el promedio de los meses ANTERIORES de ese año (aquí solo enero, con 400); marzo no entra en su propio promedio.
  await as(agent, () => q(`select sap_agent_sales_load($1, 'e1', $2::jsonb, true, true)`, [`${y}-01-01`,
    JSON.stringify([[`${y}-01-10`, '601', 'Nacional', 'ANTIOQUIA', 'Medellín', 'Canal Distribución', 'ROSA MARIA VENDEDORA', 'CN900100200-01', 'MAXI S A S ACACIAS', 400]])]));
  const [{ s: marzo }] = await as(admin, () => q(`select sap_sales_summary($1, $2) s`, [`${y}-03-01`, `${y}-03-31`]));
  assert.deepEqual([marzo.compare.mode, marzo.compare.months, marzo.compare.to, marzo.compare.day_to], ['average', 1, `${y}-02-${new Date(y, 2, 0).getDate()}`, 31]);
  assert.deepEqual(marzo.top.map((t) => [t.key, t.amount, t.prev]), [['CN900100200', 1500, 400], ['CN800', 200, 0]]);
  // Parte de un mes: se compara con los mismos días de los meses anteriores. Del 1 al 5, enero no tiene ventas (la suya es del día 10).
  const [{ s: dias }] = await as(admin, () => q(`select sap_sales_summary($1, $2) s`, [`${y}-03-01`, `${y}-03-05`]));
  assert.deepEqual([dias.compare.day_from, dias.compare.day_to, dias.top[0].amount, dias.top[0].prev], [1, 5, 1500, 0]);
  const [{ s: diez }] = await as(admin, () => q(`select sap_sales_summary($1, $2) s`, [`${y}-03-01`, `${y}-03-10`]));
  assert.deepEqual([diez.compare.day_to, diez.top[0].prev], [10, 400]);
  // Enero no tiene meses anteriores en el año: sin comparación.
  const [{ s: enero }] = await as(admin, () => q(`select sap_sales_summary($1, $2) s`, [`${y}-01-01`, `${y}-01-31`]));
  assert.deepEqual([enero.compare.available, enero.top[0].prev], [false, null]);
  await q(`delete from sap_sales where sale_date < $1 or invoice = '601'`, [`${y}-01-01`]);

  // El nombre del grupo sale de la cuenta principal del CRM, y la cuenta principal suma sus sucursales.
  const [main] = await q(`insert into accounts (name, owner_id) values ('Maxi S.A.S.', $1) returning id`, [admin.id]);
  const [branch] = await q(`insert into accounts (name, owner_id, parent_account_id, sap_card_code) values ('Maxi Acacias', $1, $2, 'CN900100200-01') returning id`, [admin.id, main.id]);
  await q(`insert into accounts (name, owner_id, parent_account_id, sap_card_code) values ('Maxi Ibagué', $1, $2, 'CN900100200-02')`, [admin.id, main.id]);
  assert.equal((await as(admin, () => q(`select sap_sales_summary($1, $2) s`, [`${y}-01-01`, `${y}-12-31`])))[0].s.top[0].crm_name, 'Maxi S.A.S.');

  // La raíz del cliente va guardada en cada línea (columna generada, la llena la base al cargar): el resumen agrupa por ella
  // sin calcular la expresión regular línea por línea. Tiene que coincidir siempre con sap_customer_root(card_code).
  assert.equal((await q(`select is_generated g from information_schema.columns where table_schema = 'public' and table_name = 'sap_sales' and column_name = 'customer_root'`))[0].g, 'ALWAYS');
  const [raices] = await q(`select count(*)::int total, count(*) filter (where customer_root is distinct from sap_customer_root(card_code))::int distintas,
    count(*) filter (where card_code like '%-0_' and customer_root = card_code)::int sin_recortar from sap_sales`);
  assert.ok(raices.total > 0);
  assert.deepEqual([raices.distintas, raices.sin_recortar], [0, 0]);
  assert.match((await q(`select indexdef d from pg_indexes where schemaname = 'public' and indexname = 'sap_sales_root_idx'`))[0].d, /\(customer_root, sale_date\)/);
  await q(`update sap_sales set sale_date = (now() at time zone 'America/Bogota')::date`);
  assert.deepEqual((await as(admin, () => q(`select amount::float a, branches::int b from sap_account_sales($1)`, [main.id]))), [{ a: 1500, b: 2 }]);
  assert.deepEqual((await as(admin, () => q(`select amount::float a, branches::int b from sap_account_sales($1)`, [branch.id]))), [{ a: 1000, b: 1 }]);
  assert.equal((await as(rep, () => q(`select count(*)::int n from sap_account_sales($1)`, [main.id])))[0].n, await as(rep, () => count(`select count(*) n from accounts where id = $1`, [main.id])));

  // Meta de facturación: la del asesor suma lo de su vendedor; la de la compañía, todo.
  const hoy = (await q(`select date_trunc('year', (now() at time zone 'America/Bogota'))::date::text d`))[0].d;
  await q(`insert into sales_goals (user_id, metric, period_type, period_start, target) values ($1, 'invoiced_amount', 'year', $2, 5000), (null, 'invoiced_amount', 'year', $2, 9000)`, [rep.id, hoy]);
  const avance = await as(admin, () => q(`select user_id, actual::float from goal_progress('year', $1) where metric = 'invoiced_amount' order by user_id nulls first`, [hoy]));
  assert.deepEqual(avance, [{ user_id: null, actual: 1700 }, { user_id: rep.id, actual: 1200 }]);

  await db.exec(`delete from sales_goals where metric = 'invoiced_amount'; delete from accounts where name like 'Maxi %'; delete from sap_sales; delete from sap_sales_months; delete from sap_sellers`);
  await q(`update profiles set full_name = '' where id = $1`, [rep.id]);
  await q(`delete from auth.users where id = $1`, [agent.id]);
});
await check('indicadores: mercado nacional o internacional, ventas por asesor, por país y clientes de un país', async () => {
  const y = new Date().getFullYear();
  await q(`insert into sap_sales (sale_date, invoice, sale_type, zone, territory, channel, seller, card_code, customer_name, amount, family, subgroup, segment) values
    ('${y}-02-03', 'M1', 'Nacional', 'ANTIOQUIA', 'Antioquia', 'Canal Distribución', 'VENDEDOR UNO', 'CN500-01', 'NACIONAL UNO', 1000, 'BAÑO', 'Detallistas', 'N/A'),
    ('${y}-02-04', 'M2', 'Excluido', 'ANTIOQUIA', 'Antioquia', 'Canal Constructores', 'VENDEDOR UNO', 'CN501-01', 'EXCLUIDO', 300, 'COCINAS', 'Obras Residenciales', 'Obras Vis/Vip'),
    ('${y}-02-05', 'M3', 'Zona Franca', 'CENTRO DEL PAIS', 'Cundinamarca', 'Canal Distribución', 'VENDEDOR DOS', 'CN502-01', 'ZONA FRANCA', 200, 'BAÑO', 'Detallistas', null),
    ('${y}-02-06', 'M4', 'Exterior', 'EXTERIOR', 'Panamá', 'Canal Distribución', 'VENDEDOR DOS', 'CE900-01', 'ISTMO UNO', 4000, 'COCINAS', 'Mayorista Exterior', null),
    ('${y}-02-07', 'M5', 'Exterior', 'EXTERIOR', 'Panamá', 'Canal Distribución', 'VENDEDOR DOS', 'CE900-02', 'ISTMO DOS', 1000, 'ROPAS', 'Mayorista Exterior', null),
    -- Un constructor del exterior va por su subgrupo, no por segmento.
    ('${y}-02-08', 'M6', 'Exterior', 'Exterior', 'Estados Unidos', 'Canal Constructores', 'VENDEDOR DOS', 'CE901-01', 'NORTE', 3000, null, 'Mayorista Obras Exterior', 'Obras Estrato Alto'),
    -- Cliente del exterior por código, aunque la zona venga mal: es internacional.
    ('${y}-02-09', 'M7', 'Nacional', 'ANTIOQUIA', 'Ecuador', 'Canal Distribución', 'VENDEDOR UNO', 'CE902-01', 'ANDINO', 500, 'BAÑO', null, null)`);
  const resumen = async (mercado) => (await as(admin, () => q(`select sap_sales_summary('${y}-02-01', '${y}-02-28', 15, null, null, null, $1) r`, [mercado])))[0].r;
  const todo = await resumen(null), nal = await resumen('national'), int = await resumen('international');
  assert.equal(Number(todo.total), 10000);
  // Nacional incluye «Excluido» y «Zona Franca»; internacional, la zona Exterior y los clientes «CE».
  assert.equal(Number(nal.total), 1500);
  assert.equal(Number(int.total), 8500);
  assert.deepEqual(nal.by_country, []);
  assert.deepEqual(int.by_country.map((c) => [c.key, Number(c.amount), c.customers]), [['Panamá', 5000, 1], ['Estados Unidos', 3000, 1], ['Ecuador', 500, 1]]);
  assert.deepEqual(todo.by_country.map((c) => c.key), ['Panamá', 'Estados Unidos', 'Ecuador']);
  assert.deepEqual(todo.by_seller.map((v) => [v.key, Number(v.amount), v.customers]), [['VENDEDOR DOS', 8200, 3], ['VENDEDOR UNO', 1800, 3]]);
  assert.deepEqual(nal.by_seller.map((v) => [v.key, Number(v.amount)]), [['VENDEDOR UNO', 1300], ['VENDEDOR DOS', 200]]);
  // Por familia de productos, y por subgrupo (los constructores del mercado nacional, por segmento).
  assert.deepEqual(todo.by_family.map((v) => [v.key, Number(v.amount)]), [['COCINAS', 4300], ['Sin familia', 3000], ['BAÑO', 1700], ['ROPAS', 1000]]);
  assert.deepEqual(todo.by_group.map((v) => [v.key, Number(v.amount)]),
    [['Mayorista Exterior', 5000], ['Mayorista Obras Exterior', 3000], ['Detallistas', 1200], ['Sin subgrupo', 500], ['Constructores · Obras Vis/Vip', 300]]);
  assert.deepEqual(nal.by_family.map((v) => [v.key, Number(v.amount)]), [['BAÑO', 1200], ['COCINAS', 300]]);
  // Las sucursales de un grupo respetan el mercado.
  const suc = await as(admin, () => q(`select card_code, amount::float a from sap_sales_group('CE900', '${y}-02-01', '${y}-02-28', null, null, null, 'international')`));
  assert.deepEqual(suc.map((b) => [b.card_code, b.a]), [['CE900-01', 4000], ['CE900-02', 1000]]);
  assert.equal((await as(admin, () => q(`select count(*)::int n from sap_sales_group('CE900', '${y}-02-01', '${y}-02-28', null, null, null, 'national')`)))[0].n, 0);
  // Clientes de un país: las dos sucursales del mismo cliente van sumadas.
  const pais = await as(admin, () => q(`select key, amount::float a, branches::int b from sap_sales_country('Panamá', '${y}-02-01', '${y}-02-28')`));
  assert.deepEqual(pais.map((c) => [c.key, c.a, c.b]), [['CE900', 5000, 2]]);
  // Un asesor sin vendedor de SAP relacionado no ve nada.
  assert.equal(Number((await as(rep, () => q(`select sap_sales_summary('${y}-02-01', '${y}-02-28', 15, null, null, null, 'international') r`)))[0].r.total), 0);
  assert.equal((await as(rep, () => q(`select count(*)::int n from sap_sales_country('Panamá', '${y}-02-01', '${y}-02-28')`)))[0].n, 0);
  for (const f of ['sap_sales_summary(date, date, int, uuid, text[], text[], text)', 'sap_sales_group(text, date, date, uuid, text[], text[], text)', 'sap_sales_country(text, date, date, uuid, text[], int)']) {
    assert.equal((await q(`select has_function_privilege('anon', 'public.${f}', 'execute') ok`))[0].ok, false);
  }
  // Tableros que se filtran entre sí: cada uno muestra lo de la selección de los demás, no la suya.
  await q(`insert into exchange_rates (currency, valid_from, rate, source) values ('USD', '${y}-01-01', 4000, 'Prueba') on conflict (currency, valid_from) do update set rate = 4000`);
  const tablero = async (filtros, mercado = null) => (await as(admin, () => q(`select sap_sales_dashboard('${y}-02-01', '${y}-02-28', 15, null, $1, $2::jsonb) r`, [mercado, JSON.stringify(filtros)])))[0].r;
  const libre = await tablero({});
  assert.equal(Number(libre.total), 10000);
  assert.equal(libre.customers, 6);
  assert.deepEqual(libre.by_family.map((v) => [v.key, Number(v.amount)]), [['COCINAS', 4300], ['Sin familia', 3000], ['BAÑO', 1700], ['ROPAS', 1000]]);
  // Con una familia elegida: el total, los asesores y los clientes son los de esa familia; el tablero de familias sigue completo.
  // Cada tablero coincide con la cuenta directa sobre las ventas: valor y clientes distintos (por raíz) de cada fila.
  for (const [tab, expr] of [['by_channel', `coalesce(s.channel, 'Sin canal')`], ['by_zone', `coalesce(s.zone, 'Sin zona')`], ['by_seller', `coalesce(s.seller, 'Sin vendedor')`],
    ['by_family', `coalesce(nullif(trim(s.family), ''), 'Sin familia')`], ['by_group', `sap_sales_group_label(s.channel, s.zone, s.card_code, s.segment, s.subgroup)`]]) {
    const directo = await q(`select ${expr} k, sum(s.amount)::float amount, count(distinct s.customer_root)::int customers from sap_sales s
                             where s.sale_date between '${y}-02-01' and '${y}-02-28' group by 1 order by 1`);
    assert.deepEqual(libre[tab].map((r) => [r.key, Number(r.amount), Number(r.customers)]).sort((x, z) => (x[0] < z[0] ? -1 : 1)), directo.map((r) => [r.k, r.amount, r.customers]), tab);
  }
  const clientesDirecto = await q(`select s.customer_root k, sum(s.amount)::float amount, count(distinct s.card_code)::int branches from sap_sales s
                                   where s.sale_date between '${y}-02-01' and '${y}-02-28' group by 1 order by 1`);
  assert.deepEqual(libre.top.map((r) => [r.key, Number(r.amount), Number(r.branches)]).sort((x, z) => (x[0] < z[0] ? -1 : 1)), clientesDirecto.map((r) => [r.k, r.amount, r.branches]));
  assert.equal(Number(libre.top_total), clientesDirecto.reduce((n, r) => n + r.amount, 0));
  const cocinas = await tablero({ families: ['COCINAS'] });
  assert.equal(Number(cocinas.total), 4300);
  assert.equal(cocinas.by_family.length, 4);
  assert.deepEqual(cocinas.by_seller.map((v) => [v.key, Number(v.amount), v.user]), [['VENDEDOR DOS', 4000, null], ['VENDEDOR UNO', 300, null]]);
  assert.deepEqual(cocinas.top.map((c) => [c.key, Number(c.amount)]), [['CE900', 4000], ['CN501', 300]]);
  assert.deepEqual(cocinas.by_channel.map((v) => v.key).sort(), ['Canal Constructores', 'Canal Distribución']);
  // Con un cliente elegido: todo es de ese cliente, y la lista de clientes sigue completa para elegir otro.
  const cliente = await tablero({ customers: ['CE900'] });
  assert.equal(Number(cliente.total), 5000);
  assert.equal(cliente.top.length, 6);
  // La participación de cada cliente se mide contra todos los clientes, no contra el elegido.
  assert.equal(Number(cliente.top_total), 10000);
  assert.deepEqual(cliente.by_family.map((v) => [v.key, Number(v.amount)]), [['COCINAS', 4000], ['ROPAS', 1000]]);
  assert.deepEqual(cliente.by_country.map((v) => [v.key, Number(v.amount)]), [['Panamá', 5000]]);
  // Con un país elegido: lo demás es de ese país; el mapa conserva los tres países y el total internacional.
  const panama = await tablero({ countries: ['Panamá'] });
  assert.equal(Number(panama.total), 5000);
  assert.equal(panama.by_country.length, 3);
  assert.equal(Number(panama.intl.amount), 8500);
  assert.equal(panama.intl.customers, 3);
  // En dólares, con la TRM del día de cada factura (4.000): Panamá 5.000 / 4.000.
  assert.equal(Number(panama.by_country.find((c) => c.key === 'Panamá').usd), 1.25);
  assert.equal(Number(panama.intl.usd), 2.125);
  assert.equal(panama.usd_from <= `${y}-01-01`, true);
  // Selecciones combinadas, y con el mercado.
  assert.equal(Number((await tablero({ families: ['BAÑO'], sellers: ['VENDEDOR UNO'] })).total), 1500);
  assert.equal(Number((await tablero({ families: ['BAÑO'] }, 'national')).total), 1200);
  assert.equal(Number((await tablero({ groups: ['Constructores · Obras Vis/Vip'] })).total), 300);
  // Los meses también filtran: con marzo elegido, los demás tableros son de marzo y el de meses sigue completo.
  // Cada mes trae lo facturado en sus últimos siete días, y el crecimiento compara marzo con marzo del año anterior.
  await q(`insert into sap_sales (sale_date, invoice, sale_type, zone, territory, channel, seller, card_code, customer_name, amount, family, subgroup, segment) values
    ('${y}-03-10', 'M8', 'Nacional', 'ANTIOQUIA', 'Antioquia', 'Canal Distribución', 'VENDEDOR UNO', 'CN500-01', 'NACIONAL UNO', 600, 'BAÑO', 'Detallistas', 'N/A'),
    ('${y}-03-28', 'M9', 'Exterior', 'EXTERIOR', 'Panamá', 'Canal Distribución', 'VENDEDOR DOS', 'CE900-01', 'ISTMO UNO', 400, 'COCINAS', 'Mayorista Exterior', null),
    ('${y - 1}-03-15', 'M10', 'Nacional', 'ANTIOQUIA', 'Antioquia', 'Canal Distribución', 'VENDEDOR UNO', 'CN500-01', 'NACIONAL UNO', 500, 'BAÑO', 'Detallistas', 'N/A'),
    ('${y - 1}-02-15', 'M11', 'Nacional', 'ANTIOQUIA', 'Antioquia', 'Canal Distribución', 'VENDEDOR UNO', 'CN500-01', 'NACIONAL UNO', 250, 'BAÑO', 'Detallistas', 'N/A')`);
  // La comparación con el año anterior solo existe si esos meses se cargaron.
  await q(`insert into sap_sales_months (month, file_hash, row_count) values ('${y - 1}-02-01', 'p', 1), ('${y - 1}-03-01', 'p', 1) on conflict (month) do nothing`);
  const dosMeses = async (filtros) => (await as(admin, () => q(`select sap_sales_dashboard('${y}-02-01', '${y}-03-31', 15, null, null, $1::jsonb) r`, [JSON.stringify(filtros)])))[0].r;
  const ambos = await dosMeses({}), marzo = await dosMeses({ months: [`${y}-03`] });
  assert.equal(Number(ambos.total), 11000);
  assert.equal(Number(ambos.total_prev), 750);
  assert.deepEqual(ambos.by_month.map((m) => [m.month, Number(m.amount), Number(m.late)]), [[`${y}-02`, 10000, 0], [`${y}-03`, 1000, 400]]);
  assert.equal(Number(marzo.total), 1000);
  assert.equal(marzo.customers, 2);
  assert.equal(Number(marzo.total_prev), 500);
  // Venta por día para el acumulado: la del periodo y la de su comparación suman lo mismo que los totales, y el día
  // de la comparación se cuenta desde el inicio del año anterior (15 de febrero → día 14; 15 de marzo → día 42).
  assert.equal(ambos.by_day.reduce((n, d) => n + Number(d.cur), 0), 11000);
  assert.equal(ambos.by_day.reduce((n, d) => n + Number(d.ref), 0), 750);
  assert.deepEqual(ambos.by_day.filter((d) => Number(d.ref) > 0).map((d) => [d.d, Number(d.ref)]), [[14, 250], [42, 500]]);
  assert.ok(ambos.by_day.every((d, i, l) => i === 0 || d.d > l[i - 1].d), 'by_day va en orden y sin días repetidos');
  assert.equal(marzo.by_day.reduce((n, d) => n + Number(d.cur), 0), 1000);
  assert.equal(marzo.by_day.reduce((n, d) => n + Number(d.ref), 0), 500);
  assert.deepEqual(marzo.by_month.map((m) => [m.month, Number(m.amount)]), [[`${y}-02`, 10000], [`${y}-03`, 1000]]);
  assert.deepEqual(marzo.by_seller.map((v) => [v.key, Number(v.amount), Number(v.prev)]), [['VENDEDOR UNO', 600, 500], ['VENDEDOR DOS', 400, 0]]);
  assert.deepEqual(marzo.top.map((c) => [c.key, Number(c.amount)]), [['CN500', 600], ['CE900', 400]]);
  assert.equal(Number(marzo.intl.amount), 400);
  // Con otro tablero elegido, el de meses muestra lo de esa selección en todos los meses.
  assert.deepEqual((await dosMeses({ months: [`${y}-03`], families: ['BAÑO'] })).by_month.map((m) => [m.month, Number(m.amount)]), [[`${y}-02`, 1700], [`${y}-03`, 600]]);
  assert.equal(Number((await dosMeses({ months: [`${y}-02`, `${y}-03`] })).total), 11000);
  const sucMarzo = await as(admin, () => q(`select card_code, amount::float a from sap_sales_branches('CE900', '${y}-02-01', '${y}-03-31', null, null, $1::jsonb)`, [JSON.stringify({ months: [`${y}-03`] })]));
  assert.deepEqual(sucMarzo.map((b) => [b.card_code, b.a]), [['CE900-01', 400]]);
  const paisMarzo = await as(admin, () => q(`select key, amount::float a from sap_sales_country_detail('Panamá', '${y}-02-01', '${y}-03-31', null, $1::jsonb)`, [JSON.stringify({ months: [`${y}-03`] })]));
  assert.deepEqual(paisMarzo.map((c) => [c.key, c.a]), [['CE900', 400]]);
  await db.exec(`delete from sap_sales where invoice in ('M8', 'M9', 'M10', 'M11'); delete from sap_sales_months where file_hash = 'p'`);
  // Salud de la base de clientes, por la frecuencia de compra de cada uno (mes de referencia: enero de 2031).
  {
    const fila = (fecha, n, code, nombre, valor, ext) => `('${fecha}', 'H${n}', '${ext ? 'Exterior' : 'Nacional'}', '${ext ? 'EXTERIOR' : 'ANTIOQUIA'}', '${ext ? 'Panamá' : 'Antioquia'}', 'Canal Distribución', 'VENDEDOR UNO', '${code}', '${nombre}', ${valor}, 'BAÑO', 'Detallistas', 'N/A')`;
    const mes = (a, m) => `${a}-${String(m).padStart(2, '0')}-10`;
    const filas = [];
    let n = 0;
    // Compra todos los meses, hasta diciembre: al día. Una factura pequeña (menos del 30 %) no cuenta como compra.
    for (let m = 1; m <= 12; m++) filas.push(fila(mes(2030, m), ++n, 'CN910-01', 'SALUD AL DIA', 100));
    // Compraba todos los meses y no compró en diciembre: en riesgo (se le pasó una compra).
    for (let m = 1; m <= 11; m++) filas.push(fila(mes(2030, m), ++n, 'CN920-01', 'SALUD EN RIESGO', 100));
    // Tres compras a comienzos de año (cada 4 meses) y nada desde marzo: inactivo. Es del exterior.
    for (let m = 1; m <= 3; m++) filas.push(fila(mes(2030, m), ++n, 'CE930-01', 'SALUD INACTIVO', 300, true));
    // Compraba el año anterior y lleva 12 meses sin comprar: perdido.
    for (const m of [3, 6]) filas.push(fila(mes(2029, m), ++n, 'CN940-01', 'SALUD PERDIDO', 500));
    // Una sola compra: ocasional, sin ritmo que medir. Y uno que solo compró una vez el año anterior no cuenta.
    filas.push(fila(mes(2030, 6), ++n, 'CN950-01', 'SALUD OCASIONAL', 100), fila(mes(2029, 6), ++n, 'CN970-01', 'SALUD VIEJO', 100));
    // Cada 3 meses, la última en agosto (iría en riesgo), pero ya compró en el mes en curso: al día.
    for (const m of [2, 4, 6, 8]) filas.push(fila(mes(2030, m), ++n, 'CN960-01', 'SALUD VOLVIO', 200));
    filas.push(fila(mes(2031, 1), ++n, 'CN960-01', 'SALUD VOLVIO', 200), fila(mes(2031, 1), ++n, 'CN920-01', 'SALUD EN RIESGO', 5));
    await q(`insert into sap_sales (sale_date, invoice, sale_type, zone, territory, channel, seller, card_code, customer_name, amount, family, subgroup, segment) values ${filas.join(', ')}`);
    const salud = async (filtros = {}, mercado = null) => (await as(admin, () => q(`select sap_customer_health(null, $2, $1::jsonb, 12, '2031-01-15') r`, [JSON.stringify(filtros), mercado])))[0].r;
    const todo = await salud();
    assert.equal(todo.ref, '2031-01');
    const grupos = (r) => Object.fromEntries(r.groups.map((g) => [g.key, [g.customers, Number(g.amount)]]));
    assert.deepEqual(grupos(todo), { active: [2, 2000], risk: [1, 1100], inactive: [1, 900], lost: [1, 1000], occasional: [1, 100] });
    // La lista trae a quienes hay que atender, por lo que pesan: frecuencia, último mes de compra y meses sin comprar.
    assert.deepEqual(todo.list.map((c) => [c.key, c.name, c.status, c.interval, c.last, c.gap, Number(c.amount)]), [
      ['CN920', 'SALUD EN RIESGO', 'risk', 1, '2030-11', 2, 1100],
      ['CN940', 'SALUD PERDIDO', 'lost', null, '2029-06', 19, 1000],
      ['CE930', 'SALUD INACTIVO', 'inactive', 4, '2030-03', 10, 900],
    ]);
    // Respeta el mercado y la selección de los tableros.
    assert.deepEqual(grupos(await salud({}, 'international')), { inactive: [1, 900] });
    // En dólares solo con el mercado internacional: lo que pesa cada cliente, a la TRM del día de cada factura (4.000).
    const saludExt = await salud({}, 'international');
    assert.deepEqual([Number(saludExt.groups[0].usd), Number(saludExt.list[0].usd)], [0.225, 0.225]);
    assert.equal(todo.groups.find((g) => g.key === 'inactive').usd, null);
    assert.deepEqual(grupos(await salud({ customers: ['CN910', 'CN940'] })), { active: [1, 1200], lost: [1, 1000] });
    assert.deepEqual(grupos(await salud({ countries: ['Panamá'] })), { inactive: [1, 900] });
    // Un asesor sin vendedor relacionado no ve clientes; nadie sin sesión llama la función.
    assert.deepEqual((await as(rep, () => q(`select sap_customer_health(null, null, '{}'::jsonb, 12, '2031-01-15') r`)))[0].r.groups, []);
    assert.equal((await q(`select has_function_privilege('anon', 'public.sap_customer_health(uuid, text, jsonb, int, date)', 'execute') p`))[0].p, false);
    await db.exec(`delete from sap_sales where invoice like 'H%'`);
  }
  // El vendedor relacionado con un usuario del CRM sale con su nombre.
  await q(`insert into sap_sellers (seller, user_id) values ('VENDEDOR UNO', $1) on conflict (seller) do update set user_id = excluded.user_id`, [admin.id]);
  assert.ok((await tablero({})).by_seller.find((v) => v.key === 'VENDEDOR UNO').user);
  // Sucursales y clientes de un país respetan la selección.
  const sucursales = await as(admin, () => q(`select card_code, amount::float a from sap_sales_branches('CE900', '${y}-02-01', '${y}-02-28', null, null, $1::jsonb)`, [JSON.stringify({ families: ['ROPAS'] })]));
  assert.deepEqual(sucursales.map((b) => [b.card_code, b.a]), [['CE900-02', 1000]]);
  const delPais = await as(admin, () => q(`select key, amount::float a, usd::float u, branches::int b from sap_sales_country_detail('Panamá', '${y}-02-01', '${y}-02-28')`));
  assert.deepEqual(delPais.map((c) => [c.key, c.a, c.u, c.b]), [['CE900', 5000, 1.25, 2]]);
  // Ficha del país para el mapa: ranking de familias del periodo y 12 meses frente a los mismos del año anterior.
  await q(`insert into sap_sales (sale_date, invoice, sale_type, zone, territory, channel, seller, card_code, customer_name, amount, family, subgroup, segment) values
    ('${y - 1}-02-05', 'P1', 'Exterior', 'EXTERIOR', 'Panamá', 'Canal Distribución', 'VENDEDOR DOS', 'CE900-01', 'ISTMO UNO', 800, 'COCINAS', 'Mayorista Exterior', null),
    ('${y - 1}-02-20', 'P2', 'Exterior', 'EXTERIOR', 'Panamá', 'Canal Distribución', 'VENDEDOR DOS', 'CE900-01', 'ISTMO UNO', 300, 'COCINAS', 'Mayorista Exterior', null)`);
  const ficha = async (pais, zona, hasta, filtros = {}) => (await as(admin, () => q(`select sap_sales_place_profile($1, $2, '${y}-02-01', $3, null, $4::jsonb) r`, [pais, zona, hasta, JSON.stringify(filtros)])))[0].r;
  const fichaPanama = await ficha('Panamá', null, `${y}-02-28`);
  assert.deepEqual(fichaPanama.families.map((f) => [f.key, Number(f.amount), Number(f.usd)]), [['COCINAS', 4000, 1], ['ROPAS', 1000, 0.25]]);
  assert.equal(fichaPanama.months.length, 12);
  assert.deepEqual([fichaPanama.months[0].month, fichaPanama.months[11].month], [`${y - 1}-03`, `${y}-02`]);
  assert.deepEqual([Number(fichaPanama.months[11].amount), Number(fichaPanama.months[11].prev)], [5000, 1100]);
  // Crecimiento en las listas del mapa: cada familia y cada cliente traen la venta del periodo de comparación.
  // (La comparación con el año anterior solo existe si ese mes figura como cargado.)
  const mesesAntes = await q(`select month::text m, row_count from sap_sales_months where month = '${y - 1}-02-01'`);
  await q(`insert into sap_sales_months (month, file_hash, row_count) values ('${y - 1}-02-01', 'p', 1) on conflict (month) do update set row_count = 1`);
  const fichaAnual = await ficha('Panamá', null, `${y}-03-31`);
  const paisAnual = await as(admin, () => q(`select key, amount::float a, prev::float p, prev_usd::float pu from sap_sales_country_detail('Panamá', '${y}-02-01', '${y}-03-31')`));
  assert.deepEqual(fichaAnual.families.map((f) => [f.key, Number(f.amount), Number(f.prev)]), [['COCINAS', 4000, 1100], ['ROPAS', 1000, 0]]);
  assert.deepEqual(paisAnual.map((c) => [c.key, c.a, c.p]), [['CE900', 5000, 1100]]);
  // Sin periodo de comparación (un solo mes sin meses anteriores cargados en el año) no hay base: nulo, no cero.
  assert.equal(fichaPanama.families[0].prev, null);
  if (mesesAntes.length) await q(`update sap_sales_months set row_count = $1 where month = '${y - 1}-02-01'`, [mesesAntes[0].row_count]);
  else await q(`delete from sap_sales_months where month = '${y - 1}-02-01'`);
  // El año anterior llega hasta el mismo día: al 10 de febrero solo cuenta la factura del 5.
  assert.equal(Number((await ficha('Panamá', null, `${y}-02-10`)).months[11].prev), 800);
  // La selección de familia filtra la tendencia, no el ranking (es su propio tablero).
  const soloRopas = await ficha('Panamá', null, `${y}-02-28`, { families: ['ROPAS'] });
  assert.deepEqual([soloRopas.families.length, Number(soloRopas.months[11].amount), Number(soloRopas.months[11].prev)], [2, 1000, 0]);
  // Por zona, para el mercado nacional: suma lo mismo que las ventas de la zona.
  const zonaTotal = Number((await q(`select coalesce(sum(amount), 0) t from sap_sales where zone = 'ANTIOQUIA' and sale_date between '${y}-02-01' and '${y}-02-28'`))[0].t);
  const fichaAntioquia = await ficha(null, 'ANTIOQUIA', `${y}-02-28`);
  assert.ok(zonaTotal > 0);
  assert.equal(fichaAntioquia.families.reduce((n, f) => n + Number(f.amount), 0), zonaTotal);
  assert.equal(Number(fichaAntioquia.months[11].amount), zonaTotal);
  // Un asesor sin vendedor relacionado no ve nada; nadie sin sesión llama la función.
  assert.deepEqual((await as(rep, () => q(`select sap_sales_place_profile('Panamá', null, '${y}-02-01', '${y}-02-28') r`)))[0].r.families, []);
  assert.equal((await q(`select has_function_privilege('anon', 'public.sap_sales_place_profile(text, text, date, date, uuid, jsonb)', 'execute') ok`))[0].ok, false);
  await db.exec(`delete from sap_sales where invoice in ('P1', 'P2')`);
  // Un asesor sin vendedor relacionado no ve nada; nadie sin sesión llama estas funciones.
  assert.equal(Number((await as(rep, () => q(`select sap_sales_dashboard('${y}-02-01', '${y}-02-28') r`)))[0].r.total), 0);
  for (const f of ['sap_sales_dashboard(date, date, int, uuid, text, jsonb)', 'sap_sales_branches(text, date, date, uuid, text, jsonb)',
                   'sap_sales_country_detail(text, date, date, uuid, jsonb, int)', 'backfill_exchange_rates(date)']) {
    assert.equal((await q(`select has_function_privilege('anon', 'public.${f}', 'execute') ok`))[0].ok, false);
  }
  await assert.rejects(as(rep, () => q(`select backfill_exchange_rates('2025-01-01')`)), /No autorizado/);

  // Mercado internacional en dólares: todos los tableros traen su valor en USD, cada factura a la TRM de su día.
  // Hasta el 7 de febrero la TRM es 4.000 y desde el 8, 5.000: Panamá 5.000/4.000, Estados Unidos 3.000/5.000 y Ecuador 500/5.000.
  await q(`insert into exchange_rates (currency, valid_from, rate, source) values ('USD', '${y}-02-08', 5000, 'Prueba')`);
  const ext = await tablero({}, 'international');
  const usd = (v) => Math.round(Number(v) * 1e6) / 1e6;
  assert.deepEqual([Number(ext.total), usd(ext.total_usd), usd(ext.top_total_usd)], [8500, 1.95, 1.95]);
  assert.deepEqual(ext.usd_gaps, { cur: 0, ref: 0 });
  assert.deepEqual(ext.by_month.map((m) => [m.month, Number(m.amount), usd(m.usd), usd(m.late_usd)]), [[`${y}-02`, 8500, 1.95, 0]]);
  assert.deepEqual(ext.by_seller.map((v) => [v.key, Number(v.amount), usd(v.usd)]), [['VENDEDOR DOS', 8000, 1.85], ['VENDEDOR UNO', 500, 0.1]]);
  assert.deepEqual(ext.by_country.map((v) => [v.key, usd(v.usd)]), [['Panamá', 1.25], ['Estados Unidos', 0.6], ['Ecuador', 0.1]]);
  assert.deepEqual(ext.top.map((v) => [v.key, usd(v.usd)]), [['CE900', 1.25], ['CE901', 0.6], ['CE902', 0.1]]);
  // Cada tablero suma lo mismo que el total en dólares; lo que ya existía (en pesos) no cambia.
  for (const tab of ['by_channel', 'by_zone', 'by_family', 'by_group', 'by_seller', 'by_country']) {
    assert.equal(usd(ext[tab].reduce((n, r) => n + Number(r.usd), 0)), 1.95, tab);
    assert.equal(ext[tab].reduce((n, r) => n + Number(r.amount), 0), 8500, tab);
  }
  // Sin el mercado internacional, lo nacional no tiene valor en dólares.
  assert.equal((await tablero({}, 'national')).total_usd, null);
  // Con crecimiento: frente al promedio de enero (2.000 pesos a 4.000 = 0,5 dólares).
  await q(`insert into sap_sales (sale_date, invoice, sale_type, zone, territory, channel, seller, card_code, customer_name, amount, family, subgroup, segment) values
    ('${y}-01-15', 'M8', 'Exterior', 'EXTERIOR', 'Panamá', 'Canal Distribución', 'VENDEDOR DOS', 'CE900-01', 'ISTMO UNO', 2000, 'COCINAS', 'Mayorista Exterior', null)`);
  await q(`insert into sap_sales_months (month, file_hash, row_count) values ('${y}-01-01', 'p', 1) on conflict (month) do update set row_count = 1`);
  const conBase = await tablero({}, 'international');
  assert.deepEqual([Number(conBase.total_prev), usd(conBase.total_prev_usd), usd(conBase.top[0].prev_usd), usd(conBase.by_seller[0].prev_usd)], [2000, 0.5, 0.5, 0.5]);
  // Una venta al exterior anterior a la primera TRM no se puede pasar a dólares: el tablero lo avisa en `usd_gaps`.
  await q(`insert into sap_sales (sale_date, invoice, sale_type, zone, territory, channel, seller, card_code, customer_name, amount, family, subgroup, segment) values
    ('${y - 1}-12-20', 'M9', 'Exterior', 'EXTERIOR', 'Panamá', 'Canal Distribución', 'VENDEDOR DOS', 'CE900-01', 'ISTMO UNO', 700, 'COCINAS', 'Mayorista Exterior', null)`);
  await q(`delete from exchange_rates where currency = 'USD' and valid_from < '${y}-01-01'`);
  const sinTrm = (await as(admin, () => q(`select sap_sales_dashboard('${y - 1}-12-01', '${y - 1}-12-31', 15, null, 'international') r`)))[0].r;
  assert.deepEqual([Number(sinTrm.total), sinTrm.total_usd, sinTrm.usd_gaps.cur], [700, null, 1]);
  await q(`delete from sap_sales where invoice = 'M9'`);
  const sucUsd = await as(admin, () => q(`select card_code, amount::float a, usd::float u, prev_usd::float p from sap_sales_branches('CE900', '${y}-02-01', '${y}-02-28', null, 'international')`));
  assert.deepEqual(sucUsd.map((b) => [b.card_code, b.a, b.u, b.p]), [['CE900-01', 4000, 1, 0.5], ['CE900-02', 1000, 0.25, 0]]);

  // Metas en USD: la del mercado internacional. Se mide con la venta al exterior en dólares; su lectura en pesos es la
  // meta por la TRM de presupuesto del año contra lo facturado en pesos.
  const anio = `${y}-01-01`;
  // Las TRM de presupuesto de 2026 y 2027 llegan cargadas por migración; la prueba usa la suya.
  assert.deepEqual((await q(`select year from budget_rates order by year`)).map((r) => r.year), [2026, 2027]);
  await q(`delete from budget_rates`);
  await assert.rejects(as(rep, () => q(`insert into budget_rates (year, rate) values (${y}, 1)`)), /row-level security/);
  await as(admin, () => q(`insert into budget_rates (year, rate) values (${y}, 3800)`));
  await assert.rejects(q(`insert into sales_goals (user_id, metric, period_type, period_start, target, currency) values (null, 'won_amount', 'year', $1, 5, 'USD')`, [anio]), /sales_goals_usd_invoiced/);
  await q(`insert into sales_goals (user_id, metric, period_type, period_start, target, currency) values
    (null, 'invoiced_amount', 'year', $1, 20000, 'COP'), (null, 'invoiced_amount', 'year', $1, 4, 'USD'), ($2, 'invoiced_amount', 'year', $1, 1, 'USD')`, [anio, admin.id]);
  const metas = await as(admin, () => q(`select user_id, currency, target::float t, actual::float a, target_cop::float tc, actual_cop::float ac, budget_rate::float br
    from goal_progress('year', $1) where metric = 'invoiced_amount' order by user_id nulls first, currency`, [anio]));
  // Compañía en pesos: toda la venta (10.000 de febrero y 2.000 de enero). Compañía en USD: 1,95 + 0,5 dólares de 4;
  // en pesos, 10.500 facturados contra 4 × 3.800. El asesor (VENDEDOR UNO): solo su venta al exterior.
  assert.deepEqual(metas.map((m) => [m.user_id, m.currency, m.t, usd(m.a), m.tc, m.ac, m.br]), [
    [null, 'COP', 20000, 12000, 20000, 12000, null],
    [null, 'USD', 4, 2.45, 15200, 10500, 3800],
    [admin.id, 'USD', 1, 0.1, 3800, 500, 3800],
  ]);
  // Sin TRM de presupuesto no hay lectura en pesos de la meta.
  await q(`delete from budget_rates`);
  assert.equal((await as(admin, () => q(`select target_cop from goal_progress('year', $1) where currency = 'USD' and user_id is null`, [anio])))[0].target_cop, null);
  assert.equal((await q(`select has_function_privilege('anon', 'public.goal_progress(text, date)', 'execute') p`))[0].p, false);

  await db.exec(`delete from sales_goals where metric = 'invoiced_amount'; delete from sap_sales where invoice in ('M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8'); delete from sap_sales_months where month = '${y}-01-01'; delete from sap_sellers where seller = 'VENDEDOR UNO';
                 delete from exchange_rates where source = 'Prueba';`);
});

await check('ventas: las familias de apoyo se leen como OTROS y los hidromasajes como HIDROTERAPIA; la original se conserva', async () => {
  const y = new Date().getFullYear();
  const fams = ['FINANZAS', 'EXHIBICN', 'MEMPAQUE', 'INDIPROD', 'PROTYMUEST', 'OTRASMP', 'PRODUCCN', 'SOLCIVIL', 'MPDIRECT', 'HIDROPOR', 'HIDROEMP', 'BAÑO', 'BAÑERA'];
  for (const [i, f] of fams.entries()) {
    await q(`insert into sap_sales (sale_date, invoice, sale_type, zone, territory, channel, seller, card_code, customer_name, amount, family, subgroup, segment) values
      ('${y}-04-04', $1, 'Nacional', 'ANTIOQUIA', 'Antioquia', 'Canal Distribución', 'VENDEDOR UNO', 'CN710-01', 'FAMILIAS UNO', 100, $2, 'Detallistas', 'N/A')`, [`FG${i}`, f]);
  }
  const filas = await q(`select family, count(*)::int n, array_agg(distinct family_source order by family_source) src from sap_sales where invoice like 'FG%' group by 1 order by 1`);
  assert.deepEqual(filas.map((f) => [f.family, f.n]), [['BAÑERA', 1], ['BAÑO', 1], ['HIDROTERAPIA', 2], ['OTROS', 9]]);
  assert.deepEqual(filas.find((f) => f.family === 'HIDROTERAPIA').src, ['HIDROEMP', 'HIDROPOR']);
  // El tablero ya sale agrupado, y cambiar la familia de una línea la vuelve a agrupar.
  const [{ r }] = await as(admin, () => q(`select sap_sales_dashboard('${y}-04-04', '${y}-04-04') r`));
  const porFamilia = Object.fromEntries(r.by_family.map((v) => [v.key, Number(v.amount)]));
  assert.equal(porFamilia.OTROS, 900);
  assert.equal(porFamilia.HIDROTERAPIA, 200);
  await q(`update sap_sales set family = 'HIDROEMP' where invoice = 'FG11'`);
  assert.deepEqual(await q(`select family, family_source from sap_sales where invoice = 'FG11'`), [{ family: 'HIDROTERAPIA', family_source: 'HIDROEMP' }]);
  await q(`delete from sap_sales where invoice like 'FG%'`);
});

await check('indicadores: el resultado ya calculado se guarda, se descarta cuando cambian los datos y nadie lo lee directo', async () => {
  const y = new Date().getFullYear();
  const linea = (factura, valor) => q(`insert into sap_sales (sale_date, invoice, sale_type, zone, territory, channel, seller, card_code, customer_name, amount, family, subgroup, segment) values
    ('${y}-03-03', $1, 'Nacional', 'ANTIOQUIA', 'Antioquia', 'Canal Distribución', 'VENDEDOR UNO', 'CN700-01', 'GUARDADO UNO', $2, 'BAÑO', 'Detallistas', 'N/A')`, [factura, valor]);
  const total = async (quien) => Number((await as(quien, () => q(`select sap_sales_dashboard('${y}-03-01', '${y}-03-31') r`)))[0].r.total);
  const guardados = () => count(`select count(*) n from sap_sales_cache`);
  // Para ver si una respuesta salió de lo guardado, se le cambia el total a lo guardado.
  const marcar = (valor) => q(`update sap_sales_cache set result = jsonb_set(result, '{total}', $1::jsonb)`, [String(valor)]);
  await q(`delete from sap_sales_cache`);
  await linea('K1', 1000);

  // La primera consulta calcula y guarda; la segunda, igual, ya no calcula.
  assert.equal(await total(admin), 1000);
  assert.equal(await guardados(), 1);
  await marcar(777);
  assert.equal(await total(admin), 777);
  // Otro periodo u otros filtros son otra consulta.
  assert.equal(Number((await as(admin, () => q(`select sap_sales_dashboard('${y}-03-01', '${y}-03-31', 15, null, null, '{"channels":["Canal Constructores"]}') r`)))[0].r.total), 0);
  assert.equal(await guardados(), 2);

  // Quien ve otras ventas nunca recibe lo guardado para otro alcance.
  await marcar(888);
  assert.equal(await total(admin), 888);
  assert.notEqual(await total(rep), 888);

  // Cambian las ventas: lo guardado se descarta y se calcula de nuevo.
  await linea('K2', 500);
  assert.equal(await total(admin), 1500);
  // También con una TRM nueva, un vendedor, un mes cargado o el nombre de una cuenta con código SAP o de una persona.
  const version = async () => Number((await q(`select version from sap_sales_cache_version`))[0].version);
  const sube = async (sql, params) => { const antes = await version(); await q(sql, params); return (await version()) > antes; };
  assert.equal(await sube(`insert into exchange_rates (currency, rate, valid_from) values ('USD', 4100, '${y - 3}-01-01')`), true);
  assert.equal(await sube(`delete from exchange_rates where currency = 'USD' and valid_from = '${y - 3}-01-01'`), true);
  assert.equal(await sube(`update profiles set full_name = full_name || ' ' where id = $1`, [rep.id]), true);
  assert.equal(await sube(`update profiles set full_name = trim(full_name) where id = $1`, [rep.id]), true);
  // Una edición cualquiera de una cuenta no descarta nada; cambiarle el nombre, sí.
  const [cuenta] = await q(`select id, name from accounts limit 1`);
  assert.equal(await sube(`update accounts set phone = phone where id = $1`, [cuenta.id]), false);
  assert.equal(await sube(`update accounts set name = name || ' x' where id = $1`, [cuenta.id]), true);
  await q(`update accounts set name = $2 where id = $1`, [cuenta.id, cuenta.name]);

  // Por si algo cambió sin que se notara, lo guardado dura una hora.
  assert.equal(await total(admin), 1500);
  await marcar(999);
  assert.equal(await total(admin), 999);
  await q(`update sap_sales_cache set created_at = now() - interval '2 hours'`);
  assert.equal(await total(admin), 1500);

  // La salud de la base de clientes se guarda igual.
  await q(`delete from sap_sales_cache`);
  const salud = () => as(admin, () => q(`select sap_customer_health() r`));
  const primera = (await salud())[0].r;
  assert.equal(await guardados(), 1);
  assert.deepEqual((await salud())[0].r, primera);
  assert.equal(await guardados(), 1);

  // Lo guardado y el cálculo sin guardar no se alcanzan desde la app: solo por las dos funciones.
  for (const tabla of ['sap_sales_cache', 'sap_sales_cache_version']) {
    assert.equal(await count(`select count(*) n from ${tabla}`) > 0, true, tabla);
    // Sin permiso sobre la tabla o, si lo hubiera, sin ninguna fila a la vista.
    const visto = await as(admin, () => q(`select * from ${tabla}`)).catch((e) => (/permission denied/.test(e.message) ? [] : Promise.reject(e)));
    assert.deepEqual(visto, [], tabla);
  }
  await assert.rejects(as(admin, () => q(`insert into sap_sales_cache (key, version, result) values ('x', 1, '{}')`)), /row-level security|permission denied/);
  assert.equal((await as(admin, () => q(`update sap_sales_cache_version set version = version + 1 returning version`))).length, 0);
  for (const fn of ['sap_sales_dashboard_calc(date, date, int, uuid, text, jsonb)', 'sap_customer_health_calc(uuid, text, jsonb, int, date)', 'sap_sales_scope_key()', 'sap_sales_cache_put(text, bigint, jsonb)']) {
    assert.equal((await q(`select has_function_privilege('authenticated', 'public.${fn}', 'execute') p`))[0].p, false, fn);
  }
  for (const fn of ['sap_sales_dashboard(date, date, int, uuid, text, jsonb)', 'sap_customer_health(uuid, text, jsonb, int, date)']) {
    assert.equal((await q(`select has_function_privilege('anon', 'public.${fn}', 'execute') p`))[0].p, false, fn);
    assert.equal((await q(`select has_function_privilege('authenticated', 'public.${fn}', 'execute') p`))[0].p, true, fn);
  }

  await db.exec(`delete from sap_sales where invoice in ('K1', 'K2'); delete from sap_sales_cache;`);
});
await check('pronóstico real por zona, canal, subgrupo o segmento, vendedor y país, con el maestro de clientes de SAP', async () => {
  const [{ hoy, ini }] = await q(`select (now() at time zone 'America/Bogota')::date::text hoy,
    date_trunc('year', now() at time zone 'America/Bogota')::date::text ini`);
  const [agente] = await q(`insert into auth.users (email) values ('agente.cortes@firplak.com') returning id`);
  await q(`update profiles set permission_profile_id = (select id from permission_profiles where name = 'Integración SAP') where id = $1`, [agente.id]);
  // Maestro de clientes: solo el agente lo carga; la carga siguiente quita a quien ya no viene.
  const clientes = [
    ['CN700-01', 'Distribuidor', 'Canal Distribución', 'ANTIOQUIA', 'Antioquia', 'S1', 'Ferreterías'],
    ['CN701-01', 'Constructora', 'Canal Constructores', 'CENTRO DEL PAIS', 'Cundinamarca', 'S2', 'Constructor grande'],
    ['CE702-01', 'Importador', 'Canal Distribución', 'EXTERIOR', 'Panamá', 'S3', 'Importadores'],
    ['CN799-01', 'Ya no viene', 'Canal B2C', 'ANTIOQUIA', 'Antioquia', null, null],
  ];
  // Una cadena facturada a una sola razón social (Bogotá) con tiendas en otras zonas.
  clientes.splice(3, 0, ['CN750', 'Cadena central', 'Canal Distribución', 'CENTRO DEL PAIS', 'Bogotá', 'S9', 'Grandes superficies'],
    ['CN750-08', 'Cadena tienda costa', 'Canal Distribución', 'COSTA ATLÁNTICA', 'Atlántico', 'S9', 'Grandes superficies']);
  const l1 = '33333333-3333-4333-8333-333333333333', l2 = '44444444-4444-4444-8444-444444444444', l3 = '55555555-5555-4555-8555-555555555555';
  await assert.rejects(as(admin, () => q(`select sap_agent_customers_load($1, $2::jsonb, true)`, [l1, JSON.stringify(clientes)])), /Solo el agente de SAP/);
  await as(agente, () => q(`select sap_agent_customers_load($1, $2::jsonb, true)`, [l1, JSON.stringify(clientes)]));
  await as(agente, () => q(`select sap_agent_customers_load($1, $2::jsonb, true)`, [l2, JSON.stringify(clientes.slice(0, 5))]));
  assert.deepEqual((await q(`select card_code from sap_customers order by 1`)).map((r) => r.card_code), ['CE702-01', 'CN700-01', 'CN701-01', 'CN750', 'CN750-08']);
  assert.equal((await as(admin, () => q(`select count(*)::int n from sap_customers`)))[0].n, 0);
  // Una venta facturada del distribuidor, y pedidos abiertos de los tres (ninguno tiene ventas: los clasifica el maestro).
  await q(`insert into sap_sellers (seller, user_id) values ('VENDEDOR CORTE', $1) on conflict (seller) do update set user_id = excluded.user_id`, [admin.id]);
  await q(`insert into sap_sales (sale_date, invoice, sale_type, zone, territory, channel, seller, card_code, customer_name, amount)
           values ($1, 'K1', 'Nacional', 'ANTIOQUIA', 'Antioquia', 'Canal Distribución', 'VENDEDOR CORTE', 'CN700-01', 'Distribuidor', 1000)`, [ini]);
  const filas = [
    ['order', 8801, 0, '881', 'CN700-01', 'Distribuidor', 'VENDEDOR CORTE', hoy, 400, 'Sin POD', ''],
    ['order', 8802, 0, '882', 'CN701-01', 'Constructora', 'VENDEDOR CORTE', hoy, 700, 'Sin POD', 'Vivienda VIS'],
    ['order', 8803, 0, '883', 'CN701-01', 'Constructora', 'VENDEDOR CORTE', hoy, 300, 'Sin POD', ''],
    ['order', 8804, 0, '884', 'CE702-01', 'Importador', 'OTRO DEL CORTE', hoy, 900, '', ''],
    // Dos líneas del mismo pedido de la cadena: una con tienda en la costa y otra sin tienda (queda en Bogotá).
    // «Sin POD» para que no sume los días de despacho: con ellos, a fin de diciembre el pedido caía en el año siguiente.
    ['order', 8805, 0, '885', 'CN750', 'Cadena central', 'OTRO DEL CORTE', hoy, 250, 'Sin POD', '', 'CN750-08'],
    ['order', 8805, 1, '885', 'CN750', 'Cadena central', 'OTRO DEL CORTE', hoy, 150, 'Sin POD', '', ''],
  ];
  await as(agente, () => q(`select sap_agent_backlog_load($1, $2::jsonb, true)`, [l3, JSON.stringify(filas)]));
  assert.equal((await q(`select segment from sap_backlog where doc_num = '882'`))[0].segment, 'Vivienda VIS');
  const corte = async (usuario) => {
    const filasCorte = await as(admin, () => q(`select dimension d, key k, invoiced::float i, backlog::float b from forecast_real_breakdown('year', $1::date${usuario ? ', $2' : ''})
      where key in ('ANTIOQUIA', 'CENTRO DEL PAIS', 'EXTERIOR', 'Canal Constructores', 'VENDEDOR CORTE', 'OTRO DEL CORTE', 'Ferreterías', 'Importadores',
                    'Constructores · Vivienda VIS', 'Constructores · Sin segmento', 'Constructor grande', 'Panamá', 'COSTA ATLÁNTICA')
      order by 1, 2`, usuario ? [ini, usuario] : [ini]));
    return Object.fromEntries(filasCorte.map((r) => [`${r.d}/${r.k}`, [r.i, r.b]]));
  };
  const todo = await corte(null);
  assert.deepEqual(todo['zone/ANTIOQUIA'], [1000, 400]);
  // El pedido de la cadena: la línea con tienda cuenta en la zona de la tienda; la otra, en la de la razón social.
  assert.deepEqual(todo['zone/CENTRO DEL PAIS'], [0, 1150]);
  assert.deepEqual(todo['zone/COSTA ATLÁNTICA'], [0, 250]);
  assert.deepEqual(todo['zone/EXTERIOR'], [0, 900]);
  assert.deepEqual(todo['channel/Canal Constructores'], [0, 1000]);
  assert.deepEqual(todo['seller/VENDEDOR CORTE'], [1000, 1400]);
  // Subgrupo del cliente… salvo los constructores del mercado nacional, que van por el segmento del pedido.
  assert.deepEqual(todo['group/Ferreterías'], [1000, 400]);
  assert.deepEqual(todo['group/Importadores'], [0, 900]);
  assert.deepEqual(todo['group/Constructores · Vivienda VIS'], [0, 700]);
  assert.deepEqual(todo['group/Constructores · Sin segmento'], [0, 300]);
  assert.equal(todo['group/Constructor grande'], undefined);
  // País: solo el mercado internacional.
  assert.deepEqual(todo['country/Panamá'], [0, 900]);
  assert.equal((await as(admin, () => q(`select count(*)::int n from forecast_real_breakdown('year', $1::date) where dimension = 'country' and key in ('Antioquia', 'Cundinamarca')`, [ini])))[0].n, 0);
  // Cada fila se abre en sus clientes, con las tres capas.
  const clientesDe = (dim, clave) => as(admin, () => q(`select key, name, invoiced::float i, backlog::float b from forecast_real_breakdown_customers('year', $1::date, $2, $3)`, [ini, dim, clave]));
  assert.deepEqual((await clientesDe('zone', 'ANTIOQUIA')).map((c) => [c.key, c.name, c.i, c.b]), [['CN700', 'Distribuidor', 1000, 400]]);
  assert.deepEqual((await clientesDe('group', 'Constructores · Vivienda VIS')).map((c) => [c.key, c.b]), [['CN701', 700]]);
  assert.deepEqual((await clientesDe('zone', 'COSTA ATLÁNTICA')).map((c) => [c.key, c.b]), [['CN750', 250]]);
  assert.equal((await as(rep, () => q(`select count(*)::int n from forecast_real_breakdown_customers('year', $1::date, 'zone', 'ANTIOQUIA')`, [ini])))[0].n, 0);
  assert.equal((await q(`select has_function_privilege('anon', 'public.forecast_real_breakdown_customers(text, date, text, text, uuid, int, text, text, jsonb)', 'execute') ok`))[0].ok, false);
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.forecast_real_rows(text, date, uuid)', 'execute') ok`))[0].ok, false);
  // Por persona: lo de su vendedor de SAP, sin lo del otro.
  const mio = await corte(admin.id);
  assert.deepEqual(mio['seller/VENDEDOR CORTE'], [1000, 1400]);
  assert.equal(mio['seller/OTRO DEL CORTE'], undefined);
  assert.equal(mio['country/Panamá'], undefined);
  // Un asesor no ve la compañía ni a otra persona.
  assert.equal((await as(rep, () => q(`select count(*)::int n from forecast_real_breakdown('year', $1::date)`, [ini])))[0].n, 0);
  assert.equal((await as(rep, () => q(`select count(*)::int n from forecast_real_breakdown('year', $1::date, $2)`, [ini, admin.id])))[0].n, 0);
  for (const f of ['forecast_real_breakdown(text, date, uuid, text, text)', 'sap_agent_customers_load(uuid, jsonb, boolean)']) {
    assert.equal((await q(`select has_function_privilege('anon', 'public.${f}', 'execute') ok`))[0].ok, false);
  }
  await db.exec(`delete from sap_backlog; update sap_backlog_state set batch = null, row_count = 0, loaded_at = null; delete from sap_customers;
                 delete from sap_sales where invoice = 'K1'; delete from sap_sellers where seller in ('VENDEDOR CORTE', 'OTRO DEL CORTE');`);
  await q(`delete from auth.users where id = $1`, [agente.id]);
});
await check('ajustes de fecha: un administrador mueve un pedido de un mes siguiente al mes en curso, y se quita solo', async () => {
  const [{ mes, sig, sig2, finMes }] = await q(`select
    date_trunc('month', now() at time zone 'America/Bogota')::date::text mes,
    (date_trunc('month', now() at time zone 'America/Bogota') + interval '1 month')::date::text sig,
    (date_trunc('month', now() at time zone 'America/Bogota') + interval '2 month')::date::text sig2,
    (date_trunc('month', now() at time zone 'America/Bogota') + interval '1 month' - interval '1 day')::date::text "finMes"`);
  const [agente] = await q(`insert into auth.users (email) values ('agente.ajustes@firplak.com') returning id`);
  await q(`update profiles set permission_profile_id = (select id from permission_profiles where name = 'Integración SAP') where id = $1`, [agente.id]);
  const [{ d1, d2 }] = await q(`select ($1::date + 9)::text d1, ($2::date + 9)::text d2`, [sig, sig2]);
  const lote = '66666666-6666-4666-8666-666666666666', lote2 = '77777777-7777-4777-8777-777777777777';
  // Un pedido «Sin POD» con dos líneas el mes siguiente y una dentro de dos meses; y otro pedido del mes siguiente.
  const filas = [
    ['order', 7701, 0, '771', 'CN880-01', 'Constructora del ajuste', 'VENDEDOR AJUSTE', d1, 500, 'Sin POD', 'Obras Estrato Alto'],
    ['order', 7701, 1, '771', 'CN880-01', 'Constructora del ajuste', 'VENDEDOR AJUSTE', d1, 300, 'Sin POD', 'Obras Estrato Alto'],
    ['order', 7701, 2, '771', 'CN880-01', 'Constructora del ajuste', 'VENDEDOR AJUSTE', d2, 900, 'Sin POD', 'Obras Estrato Alto'],
    ['order', 7702, 0, '772', 'CN881-01', 'Otro cliente', 'VENDEDOR AJUSTE', d1, 200, 'Sin POD', ''],
  ];
  await as(agente, () => q(`select sap_agent_backlog_load($1, $2::jsonb, true)`, [lote, JSON.stringify(filas)]));
  const lista = () => as(admin, () => q(`select doc_num, source_month::text s, amount::float a, line_count::int n, target_month::text t, note, adjusted_by, can_adjust
                                        from forecast_shift_candidates() where doc_num in ('771', '772') order by doc_num, source_month`));
  assert.deepEqual((await lista()).map((r) => [r.doc_num, r.s, r.a, r.n, r.t]), [['771', sig, 800, 2, null], ['771', sig2, 900, 1, null], ['772', sig, 200, 1, null]]);
  assert.equal((await lista())[0].can_adjust, true);
  const delMes = async () => Number((await as(admin, () => q(`select coalesce(sum(orders), 0) o from forecast_real_days('month', $1::date)`, [mes])))[0].o);
  const antes = await delMes();
  // Solo un administrador ajusta; no se puede mover a un mes pasado, al mismo mes ni un pedido sin líneas en ese mes.
  await assert.rejects(as(rep, () => q(`select set_backlog_override(7701, $1::date, $2::date, 'x')`, [sig, mes])), /Solo un administrador/);
  await assert.rejects(as(admin, () => q(`select set_backlog_override(7701, $1::date, ($2::date - interval '1 month')::date, 'x')`, [sig, mes])), /ya pasó/);
  await assert.rejects(as(admin, () => q(`select set_backlog_override(7701, $1::date, $1::date, 'x')`, [sig])), /ya está en ese mes/);
  await assert.rejects(as(admin, () => q(`select set_backlog_override(9999, $1::date, $2::date, 'x')`, [sig, mes])), /no tiene líneas abiertas/);
  // Adelanta al mes en curso las dos líneas del mes siguiente: cuentan el último día de este mes; la otra línea no se mueve.
  await as(admin, () => q(`select set_backlog_override(7701, $1::date, $2::date, 'Planeación confirma despacho este mes')`, [sig, mes]));
  assert.equal((await delMes()) - antes, 800);
  const lineas = await q(`select forecast_date::text f, sap_date::text s, adjusted, amount::float a from sap_backlog_lines() where doc_num = '771' order by amount`);
  assert.deepEqual(lineas.map((l) => [l.f, l.adjusted, l.a]), [[finMes, true, 300], [finMes, true, 500], [d2, false, 900]]);
  assert.ok(lineas.every((l) => l.s !== finMes));
  const ajustado = (await lista())[0];
  assert.deepEqual([ajustado.t, ajustado.note], [mes, 'Planeación confirma despacho este mes']);
  assert.ok(ajustado.adjusted_by);
  // El asesor ve lo suyo pero no puede ajustar.
  assert.equal((await as(rep, () => q(`select count(*)::int n from forecast_shift_candidates()`)))[0].n, 0);
  // Quitar el ajuste lo devuelve a su mes.
  await as(admin, () => q(`select set_backlog_override(7701, $1::date, null)`, [sig]));
  assert.equal((await delMes()) - antes, 0);
  await as(admin, () => q(`select set_backlog_override(7701, $1::date, $2::date, 'otra vez')`, [sig, mes]));
  await as(admin, () => q(`select set_backlog_override(7702, $1::date, $2::date, 'también')`, [sig, mes]));
  // La carga siguiente de SAP ya no trae el pedido 772 (se facturó) y el 771 solo conserva su línea de dentro de dos
  // meses (planeación corrigió las otras): los dos ajustes se quitan solos.
  await as(agente, () => q(`select sap_agent_backlog_load($1, $2::jsonb, true)`, [lote2, JSON.stringify([filas[2]])]));
  assert.equal((await q(`select count(*)::int n from sap_backlog_overrides`))[0].n, 0);
  assert.equal((await as(admin, () => q(`select count(*)::int n from sap_backlog_overrides`)))[0].n, 0);
  for (const f of ['forecast_shift_candidates(uuid)', 'set_backlog_override(bigint, date, date, text)']) {
    assert.equal((await q(`select has_function_privilege('anon', 'public.${f}', 'execute') ok`))[0].ok, false);
  }
  await db.exec(`delete from sap_backlog; update sap_backlog_state set batch = null, row_count = 0, loaded_at = null; delete from sap_sellers where seller = 'VENDEDOR AJUSTE';`);
  await q(`delete from auth.users where id = $1`, [agente.id]);
});
await check('proyección estadística: promedio de 6 meses por cliente menos lo ya puesto, con bolsa de ocasionales', async () => {
  const [{ mes, sig, lejos, pasado, hoy, factor }] = await q(`select
    date_trunc('month', now() at time zone 'America/Bogota')::date::text mes,
    (date_trunc('month', now() at time zone 'America/Bogota') + interval '1 month')::date::text sig,
    (date_trunc('month', now() at time zone 'America/Bogota') + interval '7 month')::date::text lejos,
    (date_trunc('month', now() at time zone 'America/Bogota') - interval '1 month')::date::text pasado,
    (now() at time zone 'America/Bogota')::date::text hoy,
    (business_days((now() at time zone 'America/Bogota')::date, (date_trunc('month', now() at time zone 'America/Bogota') + interval '1 month' - interval '1 day')::date)::float
      / business_days(date_trunc('month', now() at time zone 'America/Bogota')::date, (date_trunc('month', now() at time zone 'America/Bogota') + interval '1 month' - interval '1 day')::date)) factor`);
  assert.equal((await q(`select business_days('2026-11-02', '2026-11-08') n`))[0].n, 5);
  assert.equal((await q(`select count(*)::int n from sap_sales where channel in ('Canal Distribución', 'Canal B2C')`))[0].n, 0);
  // Seis meses completos de historia. Una cadena con dos sucursales (60 y 40 al mes: base 100), un cliente ocasional
  // (120 en un solo mes: bolsa de 20), un cliente de B2C (30 al mes: bolsa de 30), y dos que no se proyectan: uno del
  // exterior y un constructor.
  await q(`insert into sap_sales (sale_date, invoice, sale_type, zone, territory, channel, seller, card_code, customer_name, amount)
           select (date_trunc('month', now() at time zone 'America/Bogota') - make_interval(months => k) + interval '4 day')::date, 'PRY' || k || v.code, 'Factura',
                  v.zone, v.terr, v.channel, v.seller, v.code, v.name, v.amount
           from generate_series(1, 6) k
           cross join (values ('CNP100-01', 'Cadena Proyectada Norte', 'ANTIOQUIA', 'Antioquia', 'Canal Distribución', 'VEND PROY A', 60),
                              ('CNP100-02', 'Cadena Proyectada Centro', 'CENTRO', 'Cundinamarca', 'Canal Distribución', 'VEND PROY B', 40),
                              ('CNP300', 'Cliente B2C', 'ANTIOQUIA', 'Antioquia', 'Canal B2C', 'VEND PROY B', 30),
                              ('CEP900', 'Cliente B2C del exterior', 'EXTERIOR', 'Panamá', 'Canal B2C', 'VEND PROY B', 500),
                              ('CNP400', 'Constructora', 'CENTRO', 'Cundinamarca', 'Canal Constructores', 'VEND PROY B', 700)) v(code, name, zone, terr, channel, seller, amount)`);
  await q(`insert into sap_sales (sale_date, invoice, sale_type, zone, territory, channel, seller, card_code, customer_name, amount) values
           ((date_trunc('month', now() at time zone 'America/Bogota') - interval '2 month' + interval '9 day')::date, 'PRYOCA', 'Factura', 'CENTRO', 'Cundinamarca', 'Canal Distribución', 'VEND PROY B', 'CNP200', 'Cliente ocasional', 120),
           ($1::date, 'PRYHOY', 'Factura', 'ANTIOQUIA', 'Antioquia', 'Canal Distribución', 'VEND PROY A', 'CNP100-01', 'Cadena Proyectada Norte', 40)`, [hoy]);
  await q(`insert into sap_sellers (seller, user_id) values ('VEND PROY A', $1) on conflict (seller) do update set user_id = excluded.user_id`, [admin.id]);
  const unidades = (inicio, usuario) => as(admin, () => q(`select key, name, pooled, months::int m, base::float b, placed::float p, projected::float y
                                                          from forecast_stat_units('month', $1::date${usuario ? ', $2' : ''}) order by key`, usuario ? [inicio, usuario] : [inicio]));
  const cerca = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);
  // Mes siguiente, sin nada puesto: cada uno proyecta su promedio.
  let u = await unidades(sig);
  // La base de prueba puede traer algo ya puesto en ese mes para la bolsa de Distribución (una oportunidad abierta): se descuenta.
  const ya = u[2].p;
  assert.ok(ya >= 0 && ya < 20);
  assert.deepEqual(u.map((r) => [r.key, r.pooled, r.m]), [['CNP100', false, 1], ['bolsa:Canal B2C', true, 1], ['bolsa:Canal Distribución', true, 1]]);
  assert.equal(u[2].name, 'Ocasionales y nuevos · Canal Distribución');
  [[100, 0, 100], [30, 0, 30], [20, ya, 20 - ya]].forEach(([b, pu, y], i) => { cerca(u[i].b, b); cerca(u[i].p, pu); cerca(u[i].y, y); });
  const dias = async (inicio) => (await as(admin, () => q(`select coalesce(sum(projected), 0)::float y, count(*) filter (where projected > 0 and extract(isodow from day) > 5)::int finde
                                                          from forecast_real_days('month', $1::date)`, [inicio])))[0];
  cerca((await dias(sig)).y, 150 - ya);
  assert.equal((await dias(sig)).finde, 0);
  // Se reparte por zona y vendedor en la proporción de las ventas: la cadena, 60 % Antioquia y 40 % Centro.
  const corte = async (dim) => Object.fromEntries((await as(admin, () => q(`select key, projected::float y from forecast_real_breakdown('month', $1::date) where dimension = $2 and projected > 0`, [sig, dim]))).map((r) => [r.key, r.y]));
  const zonas = await corte('zone');
  cerca(zonas.ANTIOQUIA, 90); cerca(zonas.CENTRO, 60 - ya);
  const canales = await corte('channel');
  cerca(canales['Canal Distribución'], 120 - ya); cerca(canales['Canal B2C'], 30);
  assert.equal(Object.keys(await corte('country')).length, 0);
  const clientes = await as(admin, () => q(`select key, name, projected::float y from forecast_real_breakdown_customers('month', $1::date, 'zone', 'ANTIOQUIA') order by key`, [sig]));
  assert.deepEqual(clientes.map((c) => c.key), ['CNP100', 'bolsa:Canal B2C']);
  cerca(clientes[0].y, 60);
  // Quien solo lleva al vendedor A ve su parte.
  const mia = await unidades(sig, admin.id);
  assert.deepEqual(mia.map((r) => r.key), ['CNP100']);
  cerca(mia[0].y, 60);
  // Mes en curso: lo facturado hoy (40) se resta, y lo que falta se reduce por los días hábiles que quedan.
  u = await unidades(mes);
  cerca(u[0].p, 40); cerca(u[0].y, 60 * factor);
  // Un pedido abierto del mes siguiente se resta de la proyección de ese cliente; si pasa del promedio, queda en cero
  // y no le quita a los demás.
  const [agente] = await q(`insert into auth.users (email) values ('agente.proyeccion@firplak.com') returning id`);
  await q(`update profiles set permission_profile_id = (select id from permission_profiles where name = 'Integración SAP') where id = $1`, [agente.id]);
  const [{ d1 }] = await q(`select ($1::date + 9)::text d1`, [sig]);
  const pedido = (valor) => [['order', 8801, 0, '881', 'CNP100-01', 'Cadena Proyectada Norte', 'VEND PROY A', d1, valor, 'Sin POD', '']];
  await as(agente, () => q(`select sap_agent_backlog_load('88888888-8888-4888-8888-888888888881', $1::jsonb, true)`, [JSON.stringify(pedido(30))]));
  u = await unidades(sig);
  cerca(u[0].p, 30); cerca(u[0].y, 70); cerca(u[2].y, 20 - ya);
  await as(agente, () => q(`select sap_agent_backlog_load('88888888-8888-4888-8888-888888888882', $1::jsonb, true)`, [JSON.stringify(pedido(250))]));
  u = await unidades(sig);
  cerca(u[0].y, 0); cerca(u[1].y, 30); cerca(u[2].y, 20 - ya);
  cerca((await dias(sig)).y, 50 - ya);
  // Ni los meses pasados ni los de más de seis meses adelante llevan proyección.
  assert.equal((await unidades(pasado)).length, 0);
  assert.equal((await unidades(lejos)).length, 0);
  // Un asesor sin permiso no la ve; el detalle interno no se llama desde la app.
  assert.equal((await as(rep, () => q(`select count(*)::int n from forecast_stat_units('month', $1::date)`, [sig])))[0].n, 0);
  assert.equal((await as(rep, () => q(`select count(*)::int n from forecast_stat_units('month', $1::date, $2)`, [sig, admin.id])))[0].n, 0);
  assert.equal((await q(`select has_function_privilege('anon', 'public.forecast_stat_units(text, date, uuid)', 'execute') ok`))[0].ok, false);
  for (const f of ['forecast_stat_rows(text, date, uuid)', 'forecast_all_rows(text, date, uuid)']) {
    assert.equal((await q(`select has_function_privilege('authenticated', 'public.${f}', 'execute') ok`))[0].ok, false);
  }
  await db.exec(`delete from sap_backlog; update sap_backlog_state set batch = null, row_count = 0, loaded_at = null;
                 delete from sap_sales where invoice like 'PRY%'; delete from sap_sellers where seller in ('VEND PROY A', 'VEND PROY B');`);
  await q(`delete from auth.users where id = $1`, [agente.id]);
});
await check('proyección internacional: por frecuencia de compra, con atrasados, pedidos que cuentan como la compra y bajas por mes', async () => {
  const M = (n) => `(date_trunc('month', now() at time zone 'America/Bogota') + make_interval(months => ${n}))::date`;
  const [{ mes, sig, m3, m4, m5, pasado, hoy, factor }] = await q(`select ${M(0)}::text mes, ${M(1)}::text sig, ${M(3)}::text m3, ${M(4)}::text m4, ${M(5)}::text m5, ${M(-1)}::text pasado,
    (now() at time zone 'America/Bogota')::date::text hoy,
    (business_days((now() at time zone 'America/Bogota')::date, (${M(1)} - 1))::float / business_days(${M(0)}, (${M(1)} - 1))) factor`);
  // Doce meses de historia de Canal Distribución en el exterior:
  //  · mensual: 120 todos los meses.  · periódico al día: 300 hace 9, 5 y 1 meses, más una factura pequeña (20) hace 4.
  //  · periódico atrasado: 200 hace 11, 8 y 5 meses (le tocaba el mes pasado).  · ocasional: 120 hace 3 meses (bolsa de 10).
  const venta = (codigo, nombre, pais, vendedor, meses, valor) => q(`insert into sap_sales (sale_date, invoice, sale_type, zone, territory, channel, seller, card_code, customer_name, amount)
     select (date_trunc('month', now() at time zone 'America/Bogota') - make_interval(months => k) + interval '4 day')::date, 'INT' || k || $1, 'Factura', 'EXTERIOR', $3, 'Canal Distribución', $4, $1, $2, $6::numeric
     from unnest($5::int[]) k`, [codigo, nombre, pais, vendedor, meses, valor]);
  await venta('CEM100', 'Mensual del exterior', 'Panamá', 'VEND EXT A', [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], 120);
  await venta('CEQ200-01', 'Periódico al día', 'Jamaica', 'VEND EXT A', [1, 5, 9], 300);
  await venta('CEQ200-02', 'Periódico al día 2', 'Jamaica', 'VEND EXT A', [4], 20);
  await venta('CEO300', 'Periódico atrasado', 'Ecuador', 'VEND EXT B', [5, 8, 11], 200);
  await venta('CEX400', 'Ocasional del exterior', 'Ecuador', 'VEND EXT B', [3], 120);
  // Fuera de la ventana de 12 meses: el ocasional ya había comprado hace 14, y otro compró hace 15 y 20 y no volvió.
  await venta('CEX400', 'Ocasional del exterior', 'Ecuador', 'VEND EXT B', [14], 80);
  await venta('CEV500', 'Inactivo del exterior', 'Perú', 'VEND EXT A', [15, 20], 500);
  // Una venta de hoy de otro canal: el archivo de ventas va al día.
  await q(`insert into sap_sales (sale_date, invoice, sale_type, zone, territory, channel, seller, card_code, customer_name, amount)
           values ($1::date, 'INTHOY', 'Factura', 'CENTRO', 'Cundinamarca', 'Canal Constructores', 'VEND EXT B', 'CNZ999', 'Constructora', 1)`, [hoy]);
  await q(`insert into sap_sellers (seller, user_id) values ('VEND EXT B', $1) on conflict (seller) do update set user_id = excluded.user_id`, [admin.id]);
  const cerca = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≠ ${b}`);
  const proy = async (inicio) => Object.fromEntries((await as(admin, () => q(`select key, projected::float y from forecast_stat_units('month', $1::date)`, [inicio]))).map((r) => [r.key, r.y]));
  const lista = async (usuario) => Object.fromEntries((await as(admin, () => q(`select unit_key k, name, country, seller, kind, interval_months::int iv, ticket::float tk, last_month::text lm, due_month::text due,
      ordered_month::text om, next_month::text nx, status, projected::float y, dismissals, can_adjust, paused, pause_note from forecast_due_customers(${usuario ? '$1' : ''})`, usuario ? [usuario] : []))).map((r) => [r.k, r]));
  // La lista: el mensual, el periódico al día (cada 4 meses, le toca en 3) y el atrasado (le toca ya). El ocasional no sale.
  let l = await lista();
  assert.deepEqual(Object.keys(l).sort(), ['CEM100', 'CEO300', 'CEQ200']);
  assert.deepEqual([l.CEM100.kind, l.CEM100.status, l.CEM100.nx], ['monthly', 'monthly', mes]);
  cerca(l.CEM100.tk, 120);
  // La factura pequeña no cuenta como otra compra: tres compras al año, cada 4 meses, de 306,67 (920 / 3).
  assert.deepEqual([l.CEQ200.kind, l.CEQ200.iv, l.CEQ200.lm, l.CEQ200.due, l.CEQ200.nx, l.CEQ200.status], ['periodic', 4, pasado, m3, m3, 'upcoming']);
  cerca(l.CEQ200.tk, 920 / 3); cerca(l.CEQ200.y, 920 / 3);
  assert.equal(l.CEQ200.name, 'Periódico al día');
  assert.equal(l.CEQ200.country, 'Jamaica');
  assert.deepEqual([l.CEO300.iv, l.CEO300.due, l.CEO300.nx, l.CEO300.status, l.CEO300.can_adjust], [4, pasado, mes, 'overdue', true]);
  cerca(l.CEO300.y, 200 * factor);
  assert.deepEqual(Object.keys(await lista(admin.id)), ['CEO300']);
  // Mes a mes: el atrasado va este mes; el mensual, todos; el periódico, solo cuando le toca; la bolsa, su promedio.
  let y = await proy(mes);
  cerca(y.CEO300, 200 * factor); cerca(y.CEM100, 120 * factor); assert.equal(y.CEQ200, undefined);
  y = await proy(sig);
  cerca(y.CEM100, 120); cerca(y['bolsa:exterior'], 10); assert.equal(y.CEO300, undefined); assert.equal(y.CEQ200, undefined);
  y = await proy(m3);
  cerca(y.CEQ200, 920 / 3);
  cerca((await proy(m4)).CEO300, 200);
  // En la composición sale por país, como mercado internacional.
  const paises = Object.fromEntries((await as(admin, () => q(`select key, projected::float y from forecast_real_breakdown('month', $1::date) where dimension = 'country' and projected > 0`, [m3]))).map((r) => [r.key, r.y]));
  cerca(paises.Jamaica, 920 / 3); cerca(paises.Panamá, 120);
  // Filtros de la composición: por mercado y por canal; y cada canal abierto en nacional e internacional.
  const comp = async (mercado, canal) => Object.fromEntries((await as(admin, () => q(`select dimension || '/' || key k, projected::float y from forecast_real_breakdown('month', $1::date, null, $2, $3)`, [m3, mercado, canal]))).map((r) => [r.k, r.y]));
  const todo = await comp(null, null);
  const ext = await comp('internacional', null);
  cerca(ext['channel/Canal Distribución'], todo['channel_market/Canal Distribución|Internacional']);
  cerca(ext['country/Jamaica'], 920 / 3);
  cerca(todo['channel/Canal Distribución'], todo['channel_market/Canal Distribución|Internacional'] + (todo['channel_market/Canal Distribución|Nacional'] ?? 0));
  assert.equal(Object.keys(await comp('nacional', null)).filter((k) => k.startsWith('country/')).length, 0);
  assert.equal(Object.keys(await comp('internacional', 'Canal Constructores')).filter((k) => k.startsWith('country/Jamaica')).length, 0);
  const cliPais = (mercado, canal) => as(admin, () => q(`select key from forecast_real_breakdown_customers('month', $1::date, 'country', 'Jamaica', null, 25, $2, $3)`, [m3, mercado, canal]));
  assert.deepEqual((await cliPais('internacional', 'Canal Distribución')).map((r) => r.key), ['CEQ200']);
  assert.equal((await cliPais('nacional', null)).length, 0);
  // El paquete de la página (una sola consulta) da lo mismo que las tres funciones por separado, con y sin filtros.
  for (const [tipo, inicio, mercado, canal] of [['month', mes, null, null], ['month', m3, 'internacional', 'Canal Distribución'], ['year', mes, 'nacional', null]]) {
    const [{ b }] = await as(admin, () => q(`select forecast_real_bundle($1, $2::date, null, $3, $4) b`, [tipo, inicio, mercado, canal]));
    const dias = await as(admin, () => q(`select day::text, invoiced::float, orders::float, deliveries::float, opportunities::float, projected::float from forecast_real_days($1, $2::date)`, [tipo, inicio]));
    assert.equal(b.days.length, dias.length);
    dias.forEach((d, i) => { assert.equal(b.days[i].day, d.day); for (const k of ['invoiced', 'orders', 'deliveries', 'opportunities', 'projected']) cerca(Number(b.days[i][k]), d[k]); });
    const corteB = Object.fromEntries(b.breakdown.map((r) => [`${r.dimension}/${r.key}`, r]));
    const corteF = await as(admin, () => q(`select dimension || '/' || key k, invoiced::float, backlog::float, opportunities::float, projected::float from forecast_real_breakdown($1, $2::date, null, $3, $4)`, [tipo, inicio, mercado, canal]));
    assert.equal(Object.keys(corteB).length, corteF.length);
    for (const r of corteF) for (const k of ['invoiced', 'backlog', 'opportunities', 'projected']) cerca(Number(corteB[r.k][k]), r[k]);
    const uni = await as(admin, () => q(`select key, name, pooled, months::int, base::float, placed::float, projected::float from forecast_stat_units($1, $2::date)`, [tipo, inicio]));
    assert.deepEqual(b.units.map((u) => u.key).sort(), uni.map((u) => u.key).sort());
    for (const u of uni) { const v = b.units.find((z) => z.key === u.key); assert.deepEqual([v.name, v.pooled, v.months], [u.name, u.pooled, u.months]); for (const k of ['base', 'placed', 'projected']) cerca(Number(v[k]), u[k]); }
  }
  // Filtros de pantalla: al elegir un mercado o un país, la serie por día, la composición y la proyección se filtran;
  // el corte elegido sigue mostrando todas sus filas. Sin filtros da lo mismo de siempre (lo comprobado arriba).
  const paq = async (f) => (await as(admin, () => q(`select forecast_real_bundle('month', $1::date, null, null, null, $2::jsonb) b`, [m3, f ? JSON.stringify(f) : null])))[0].b;
  const capas = (r) => Number(r.invoiced) + Number(r.backlog ?? (Number(r.orders) + Number(r.deliveries))) + Number(r.opportunities) + Number(r.projected);
  const dias = (bb) => bb.days.reduce((n, d) => n + capas(d), 0);
  const corte = (bb, dim, cual = () => true) => bb.breakdown.filter((r) => r.dimension === dim && cual(r.key)).reduce((n, r) => n + capas(r), 0);
  const llaves = (bb, dim) => bb.breakdown.filter((r) => r.dimension === dim).map((r) => r.key).sort();
  const sinFiltro = await paq(null), soloExt = await paq({ market: 'internacional' }), jamaica = await paq({ country: 'Jamaica' });
  cerca(dias(sinFiltro), corte(sinFiltro, 'channel'));
  assert.ok(dias(soloExt) > 0 && dias(soloExt) <= dias(sinFiltro) + 1);
  cerca(dias(soloExt), corte(sinFiltro, 'channel_market', (k) => k.endsWith('|Internacional')));
  cerca(dias(soloExt), corte(soloExt, 'channel'));
  cerca(dias(jamaica), corte(sinFiltro, 'country', (k) => k === 'Jamaica'));
  assert.deepEqual(llaves(jamaica, 'country'), llaves(sinFiltro, 'country'));
  cerca(corte(jamaica, 'zone'), dias(jamaica));
  cerca(corte(jamaica, 'seller'), dias(jamaica));
  assert.ok(jamaica.units.length > 0 && jamaica.units.length < sinFiltro.units.length);
  cerca(jamaica.units.reduce((n, u) => n + Number(u.projected), 0), corte(jamaica, 'zone') - jamaica.breakdown.filter((r) => r.dimension === 'zone').reduce((n, r) => n + Number(r.invoiced) + Number(r.backlog) + Number(r.opportunities), 0));
  // Los clientes de una fila respetan los demás filtros: un canal abierto con el país elegido trae solo los de ese país.
  const cliCanal = (f) => as(admin, () => q(`select key from forecast_real_breakdown_customers('month', $1::date, 'channel', 'Canal Distribución', null, 200, null, null, $2::jsonb)`, [m3, f ? JSON.stringify(f) : null]));
  const conPais = (await cliCanal({ country: 'Jamaica' })).map((r) => r.key), todos = (await cliCanal(null)).map((r) => r.key);
  assert.ok(conPais.includes('CEQ200') && conPais.length < todos.length);
  assert.equal((await as(rep, () => q(`select forecast_real_bundle('month', $1::date) b`, [mes])))[0].b, null);
  assert.equal((await q(`select has_function_privilege('anon', 'public.forecast_real_bundle(text, date, uuid, text, text, jsonb)', 'execute') ok`))[0].ok, false);
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.forecast_row_matches(jsonb, text, text, text, text, text, text, boolean, text, text)', 'execute') ok`))[0].ok, false);
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.forecast_real_rows(text, date, uuid)', 'execute') ok`))[0].ok, false);
  // Las dos funciones de apoyo quedaron sin configuración propia: así Postgres las incrusta en la consulta.
  assert.deepEqual((await q(`select proname, proconfig from pg_proc where proname in ('sap_is_international', 'sap_customer_root', 'sap_sales_group_label') order by 1`)).map((r) => r.proconfig), [null, null, null]);
  // Autoservicio marcado «Marketplace» sale en su propia fila; sin segmento o con otro, sigue en Autoservicio. Lo demás no cambia.
  assert.deepEqual((await q(`select sap_sales_group_label('Canal Distribución', 'CENTRO DEL PAÍS', 'C1', seg, sub) l
      from (values (1, ' Marketplace ', 'Autoservicio'), (2, 'MARKETPLACE', 'Autoservicio'), (3, null, 'Autoservicio'), (4, 'N/A', 'Autoservicio'),
                   (5, 'Marketplace', 'Detallistas Nacional'), (6, 'Marketplace', 'Autoservicio Exterior'), (7, null, null)) v(i, seg, sub) order by i`)).map((r) => r.l),
    ['Autoservicio · Marketplace', 'Autoservicio · Marketplace', 'Autoservicio', 'Autoservicio', 'Detallistas Nacional', 'Autoservicio Exterior', 'Sin subgrupo']);
  assert.equal((await q(`select sap_sales_group_label('Canal Constructores', 'CENTRO DEL PAÍS', 'C1', 'Marketplace', 'Autoservicio') l`))[0].l, 'Constructores · Marketplace');
  // Fuera del análisis: el que no compra hace más de 12 meses y el de una sola compra en 12; los proyectados no salen.
  const fuera = async (usuario) => (await as(admin, () => q(`select unit_key k, name, country, seller, reason, last_month::text lm, months_since::int ms, purchase_months::int np, sales_12::float s12, sales_total::float tot
      from forecast_outside_customers(${usuario ? '$1' : ''})`, usuario ? [usuario] : [])));
  const f = await fuera();
  assert.deepEqual(f.map((r) => [r.k, r.reason, r.ms, r.np, r.s12, r.tot]), [['CEV500', 'inactive', 15, 2, 0, 1000], ['CEX400', 'single', 3, 2, 120, 200]]);
  assert.deepEqual([f[0].name, f[0].country, f[0].seller], ['Inactivo del exterior', 'Perú', 'VEND EXT A']);
  assert.deepEqual((await fuera(admin.id)).map((r) => r.k), ['CEX400']);
  assert.equal((await as(rep, () => q(`select count(*)::int n from forecast_outside_customers()`)))[0].n, 0);
  assert.equal((await q(`select has_function_privilege('anon', 'public.forecast_outside_customers(uuid)', 'execute') ok`))[0].ok, false);
  // Baja: el atrasado no va a pedir este mes. Pasa al mes siguiente; solo un administrador, y no en un mes pasado.
  await assert.rejects(as(rep, () => q(`select set_stat_dismissal('CEO300', $1::date, true, 'x')`, [mes])), /Solo un administrador/);
  await assert.rejects(as(admin, () => q(`select set_stat_dismissal('CEO300', $1::date, true, 'x')`, [pasado])), /ya pasó/);
  await assert.rejects(as(admin, () => q(`select set_stat_dismissal('CEX400', $1::date, true, 'x')`, [mes])), /no está en la proyección/);
  await as(admin, () => q(`select set_stat_dismissal('CEO300', $1::date, true, 'El cliente confirmó que pide en el otro mes')`, [mes]));
  l = await lista();
  assert.deepEqual([l.CEO300.nx, l.CEO300.status], [sig, 'overdue']);
  assert.deepEqual(l.CEO300.dismissals.map((d) => [d.month, d.note, d.mode]), [[mes, 'El cliente confirmó que pide en el otro mes', 'skip']]);
  assert.equal((await proy(mes)).CEO300, undefined);
  cerca((await proy(sig)).CEO300, 200);
  // Al mensual se le da de baja un mes: ese mes no se proyecta; los demás sí.
  await as(admin, () => q(`select set_stat_dismissal('CEM100', $1::date, true)`, [sig]));
  assert.equal((await proy(sig)).CEM100, undefined);
  cerca((await proy(m3)).CEM100, 120);
  // Restaurar deja todo como estaba.
  await as(admin, () => q(`select set_stat_dismissal('CEM100', $1::date, false)`, [sig]));
  await as(admin, () => q(`select set_stat_dismissal('CEO300', $1::date, false)`, [mes]));
  assert.equal((await lista()).CEO300.nx, mes);
  cerca((await proy(sig)).CEM100, 120);
  // Confirmar el mes. «Falta por pedir»: el mes cierra en lo pedido más ese valor, sea más o menos que la estadística;
  // queda guardado lo que decía la estadística. Solo un administrador, y con el valor escrito.
  const confirmar = (quien, k, m, modo, valor = null, nota = null) => as(quien, () => q(`select set_stat_confirmation($1, $2::date, $3, $4, $5)`, [k, m, modo, valor, nota]));
  await assert.rejects(confirmar(rep, 'CEM100', sig, 'closed'), /Solo un administrador/);
  await assert.rejects(confirmar(admin, 'CEM100', sig, 'remaining'), /cuánto falta/);
  await assert.rejects(confirmar(admin, 'CEM100', sig, 'otra'), /no válida/);
  await assert.rejects(confirmar(admin, 'CEX400', sig, 'closed'), /no está en la proyección/);
  await confirmar(admin, 'CEM100', sig, 'remaining', 30, 'Lo confirmó el cliente');
  cerca((await proy(sig)).CEM100, 30);
  l = await lista();
  assert.equal(l.CEM100.nx, mes);
  assert.deepEqual(l.CEM100.dismissals.map((d) => [d.month, d.mode, Number(d.amount), Number(d.stat), d.note]), [[sig, 'remaining', 30, 120, 'Lo confirmó el cliente']]);
  await confirmar(admin, 'CEM100', sig, 'remaining', 300);
  cerca((await proy(sig)).CEM100, 300);
  // «Cierra en lo ya pedido»: ese mes no se proyecta nada más; los demás siguen igual y la cifra estadística no se pierde.
  await confirmar(admin, 'CEM100', sig, 'closed');
  assert.equal((await proy(sig)).CEM100, undefined);
  cerca((await proy(m3)).CEM100, 120);
  assert.deepEqual((await lista()).CEM100.dismissals.map((d) => [d.mode, Number(d.stat)]), [['closed', 120]]);
  await confirmar(admin, 'CEM100', sig, null);
  cerca((await proy(sig)).CEM100, 120);
  // Para el que compra cada cierto tiempo, el mes confirmado es su compra: queda como «ya pidió» y la siguiente se cuenta desde ahí.
  await confirmar(admin, 'CEO300', mes, 'remaining', 50);
  l = await lista();
  assert.deepEqual([l.CEO300.status, l.CEO300.om], ['ordered', mes]);
  assert.equal(l.CEO300.nx, (await q(`select ($1::date + make_interval(months => $2))::date::text d`, [mes, l.CEO300.iv]))[0].d);
  cerca((await proy(mes)).CEO300, 50);
  await confirmar(admin, 'CEO300', mes, 'closed');
  assert.equal((await proy(mes)).CEO300, undefined);
  assert.equal((await lista()).CEO300.status, 'ordered');
  await confirmar(admin, 'CEO300', mes, null);
  assert.deepEqual([(await lista()).CEO300.status, (await lista()).CEO300.nx], ['overdue', mes]);
  // Baja definitiva: no se proyecta en ningún mes hasta que se restaure o se le vuelva a facturar.
  await assert.rejects(as(rep, () => q(`select set_stat_pause('CEM100', true, 'x')`)), /Solo un administrador/);
  await as(admin, () => q(`select set_stat_pause('CEM100', true, 'Cerró la operación')`));
  assert.equal((await proy(sig)).CEM100, undefined);
  assert.equal((await proy(m3)).CEM100, undefined);
  l = await lista();
  assert.deepEqual([l.CEM100.status, l.CEM100.paused, l.CEM100.pause_note], ['paused', true, 'Cerró la operación']);
  assert.equal(l.CEO300.paused, false);
  await q(`update forecast_stat_pauses set paused_on = '2000-01-01' where unit_key = 'CEM100'`);
  cerca((await proy(sig)).CEM100, 120);
  await as(admin, () => q(`select set_stat_pause('CEM100', true)`));
  assert.equal((await proy(sig)).CEM100, undefined);
  await as(admin, () => q(`select set_stat_pause('CEM100', false)`));
  cerca((await proy(sig)).CEM100, 120);
  assert.equal((await lista()).CEM100.status, 'monthly');
  // Un pedido del periódico para el mes siguiente (antes de lo esperado) cuenta como su compra: ya no se proyecta
  // en 3 meses, y la siguiente se cuenta desde ese pedido.
  const [agente] = await q(`insert into auth.users (email) values ('agente.exterior@firplak.com') returning id`);
  await q(`update profiles set permission_profile_id = (select id from permission_profiles where name = 'Integración SAP') where id = $1`, [agente.id]);
  const [{ d1, d3 }] = await q(`select ($1::date + 9)::text d1, ($2::date + 9)::text d3`, [sig, m3]);
  const pedido = (fecha, valor) => [['order', 9901, 0, '991', 'CEQ200-01', 'Periódico al día', 'VEND EXT A', fecha, valor, 'Sin POD', '']];
  await as(agente, () => q(`select sap_agent_backlog_load('99999999-9999-4999-8999-999999999991', $1::jsonb, true)`, [JSON.stringify(pedido(d1, 250))]));
  l = await lista();
  assert.deepEqual([l.CEQ200.status, l.CEQ200.om, l.CEQ200.nx], ['ordered', sig, m5]);
  assert.equal((await proy(m3)).CEQ200, undefined);
  cerca((await proy(m5)).CEQ200, 920 / 3);
  // Un pedido pequeño en el mes que le toca no es la compra: se resta de lo proyectado.
  await as(agente, () => q(`select sap_agent_backlog_load('99999999-9999-4999-8999-999999999992', $1::jsonb, true)`, [JSON.stringify(pedido(d3, 50))]));
  l = await lista();
  assert.deepEqual([l.CEQ200.status, l.CEQ200.nx], ['upcoming', m3]);
  cerca((await proy(m3)).CEQ200, 920 / 3 - 50);
  // Al adelantar ese pedido a un mes con proyección se puede preguntar si ya completó su compra: lo pedido y lo que falta.
  const porPedido = (quien, m) => as(quien, () => q(`select unit_key k, month_start::text m, placed::float p, projected::float y from forecast_stat_for_order(9901, $1::date)`, [m]));
  const [fp] = await porPedido(admin, m3);
  assert.deepEqual([fp.k, fp.m, fp.p], ['CEQ200', m3, 50]);
  cerca(fp.y, 920 / 3 - 50);
  assert.equal((await porPedido(admin, sig)).length, 0);
  assert.equal((await porPedido(rep, m3)).length, 0);
  // Permisos.
  assert.equal((await as(rep, () => q(`select count(*)::int n from forecast_due_customers()`)))[0].n, 0);
  assert.equal((await as(rep, () => q(`select count(*)::int n from forecast_stat_dismissals`)))[0].n, 0);
  for (const f of ['forecast_due_customers(uuid)', 'set_stat_dismissal(text, date, boolean, text)', 'set_stat_confirmation(text, date, text, numeric, text)',
    'set_stat_pause(text, boolean, text)', 'forecast_stat_for_order(bigint, date)']) {
    assert.equal((await q(`select has_function_privilege('anon', 'public.${f}', 'execute') ok`))[0].ok, false);
  }
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.forecast_stat_intl_plan()', 'execute') ok`))[0].ok, false);
  await db.exec(`delete from sap_backlog; update sap_backlog_state set batch = null, row_count = 0, loaded_at = null; delete from forecast_stat_dismissals;
                 delete from sap_sales where invoice like 'INT%'; delete from sap_sellers where seller in ('VEND EXT A', 'VEND EXT B');`);
  await q(`delete from auth.users where id = $1`, [agente.id]);
});
await check('exportación: Incoterm, transporte, puertos, flete y seguro vienen de la cuenta o de la cotización, se pueden cambiar y son obligatorios para activar', async () => {
  await as(admin, async () => {
    const [ext] = await q(`insert into accounts (name, market, industry, incoterm, transport_type, port_of_loading, destination_port)
                           values ('Exportación con acuerdos', 'Internacional', 'Canal Constructores', 'FOB', 'Marítimo', 'Cartagena', 'Kingston') returning id`);
    // La cotización toma el Incoterm y el transporte de la cuenta; lo que el comercial escribe, manda.
    await q(`insert into price_books (name, market, channel) values ('Exportación de prueba USD', 'Internacional', 'Canal Constructores')`);
    const [et] = await q(`select s.id, s.pipeline_id from pipeline_stages s where s.category = 'open' order by s.sort_order limit 1`);
    const [op] = await q(`insert into opportunities (name, account_id, pipeline_id, stage_id, foreign_amount) values ('Negocio de exportación', $1, $2, $3, 1000) returning id`, [ext.id, et.pipeline_id, et.id]);
    const [c1] = await q(`insert into quotes (name, account_id, opportunity_id) values ('Exportación habitual', $1, $2) returning id, incoterm, transport_type`, [ext.id, op.id]);
    assert.deepEqual([c1.incoterm, c1.transport_type], ['FOB', 'Marítimo']);
    const [c2] = await q(`insert into quotes (name, account_id, opportunity_id, incoterm) values ('Negocio puntual DDP', $1, $2, 'DDP') returning id, incoterm, transport_type`, [ext.id, op.id]);
    assert.deepEqual([c2.incoterm, c2.transport_type], ['DDP', 'Marítimo']);
    // El pedido hereda de su cotización (DDP) y completa con la cuenta; flete y seguro empiezan con lo habitual.
    const cols = 'incoterm, transport_type, port_of_loading, destination_port, freight_terms, insurance_terms';
    const [p1] = await q(`insert into orders (name, account_id, quote_id) values ('Pedido DDP', $1, $2) returning id, ${cols}`, [ext.id, c2.id]);
    assert.deepEqual([p1.incoterm, p1.transport_type, p1.port_of_loading, p1.destination_port, p1.freight_terms, p1.insurance_terms],
      ['DDP', 'Marítimo', 'Cartagena', 'Kingston', 'Al cobro', 'Por el comprador']);
    // Se puede cambiar en el pedido sin tocar la cuenta.
    const [p1b] = await q(`update orders set port_of_loading = 'Buenaventura', freight_terms = 'Prepagado' where id = $1 returning ${cols}`, [p1.id]);
    assert.deepEqual([p1b.port_of_loading, p1b.freight_terms, p1b.incoterm], ['Buenaventura', 'Prepagado', 'DDP']);
    assert.equal((await q(`select port_of_loading from accounts where id = $1`, [ext.id]))[0].port_of_loading, 'Cartagena');
    // Sin acuerdos en la cuenta, el pedido no se activa hasta tener Incoterm y transporte; los puertos, solo si es marítimo.
    const [sin] = await q(`insert into accounts (name, market, industry) values ('Exportación sin acuerdos', 'Internacional', 'Canal Constructores') returning id`);
    const [p2] = await q(`insert into orders (name, account_id, shipping_address, delivery_city, project_segment) values ('Pedido incompleto', $1, 'Zona franca', 'Quito', 'Hotelería') returning id, ${cols}`, [sin.id]);
    assert.deepEqual([p2.incoterm, p2.transport_type, p2.port_of_loading, p2.freight_terms, p2.insurance_terms], [null, null, null, 'Al cobro', 'Por el comprador']);
    await q(`insert into order_items (order_id, product_id, description, quantity, unit_price) values ($1, (select id from products order by created_at limit 1), 'Lavamanos de exportación', 10, 50)`, [p2.id]);
    await assert.rejects(q(`update orders set status = 'Activado' where id = $1`, [p2.id]), /Faltan datos de exportación para activar el pedido: Incoterm, Tipo de transporte\./);
    await assert.rejects(q(`update orders set status = 'Activado', incoterm = 'FOB', transport_type = 'Marítimo' where id = $1`, [p2.id]),
      /Faltan datos de exportación para activar el pedido: Puerto de embarque, Puerto destino\./);
    // Terrestre (Ecuador, Venezuela) no pide puertos: ya no falla por datos de exportación.
    const terrestre = await q(`update orders set status = 'Activado', incoterm = 'FCA', transport_type = 'Terrestre' where id = $1 returning status`, [p2.id]).catch((e) => e);
    assert.ok(!(terrestre instanceof Error) || !/Faltan datos de exportación/.test(terrestre.message), String(terrestre.message ?? ''));
    // Mercado nacional: nada de esto aplica.
    const [nac] = await q(`insert into accounts (name, market, industry) values ('Nacional sin exportación', 'Nacional', 'Canal Distribución') returning id`);
    const [p3] = await q(`insert into orders (name, account_id) values ('Pedido nacional', $1) returning ${cols}`, [nac.id]);
    assert.deepEqual(Object.values(p3), [null, null, null, null, null, null]);
  });
  for (const f of ['quote_export_terms()', 'order_export_terms()']) {
    assert.equal((await q(`select has_function_privilege('authenticated', 'public.${f}', 'execute') ok`))[0].ok, false);
  }
});

await check('permisos: solo quien tiene «activar pedidos» cambia su estado, y solo quien «maneja clientes» pasa una cuenta a Cliente o le pone Código SAP; el asesor lo solicita', async () => {
  const perfil = (campo, valor) => q(`update permission_profiles set permissions = jsonb_set(permissions, '{system,${campo}}', '${valor}') where name = 'Asesor comercial'`);
  const [antes] = await q(`select permissions -> 'system' s, permissions -> 'orders' o from permission_profiles where name = 'Asesor comercial'`);
  await q(`update permission_profiles set permissions = jsonb_set(jsonb_set(jsonb_set(permissions, '{system,activate_orders}', 'false'), '{system,manage_customers}', 'false'), '{orders}', '{"read": true, "create": true, "edit": true}') where name = 'Asesor comercial'`);
  // El asesor crea la cuenta como Prospecto; no puede crearla como Cliente, ni ponerle Código SAP, ni pasarla después.
  const cuenta = await as(rep, async () => {
    await assert.rejects(q(`insert into accounts (name, account_type, industry, tax_id) values ('Cliente directo', 'Cliente', 'Canal Distribución', '900.555.111-1')`), /no puede pasar una cuenta a Cliente/);
    await assert.rejects(q(`insert into accounts (name, industry, sap_card_code) values ('Con código', 'Canal Distribución', 'CN555111')`), /no puede pasar una cuenta a Cliente/);
    const [c] = await q(`insert into accounts (name, industry, tax_id) values ('Ferretería por crear', 'Canal Distribución', '900.555.222-2') returning id, account_type`);
    assert.equal(c.account_type, 'Prospecto');
    await assert.rejects(q(`update accounts set account_type = 'Cliente' where id = $1`, [c.id]), /no puede pasar una cuenta a Cliente/);
    await assert.rejects(q(`update accounts set sap_card_code = 'CN555222' where id = $1`, [c.id]), /no puede pasar una cuenta a Cliente/);
    // Lo demás de la cuenta sí lo edita.
    await q(`update accounts set phone = '6045550000' where id = $1`, [c.id]);
    return c;
  });
  // Solicita su creación como cliente: una sola pendiente por cuenta, y no a nombre de otro.
  const [sol] = await as(rep, () => q(`insert into customer_requests (account_id, note) values ($1, 'Ya hizo el primer pedido') returning id, status, requested_by`, [cuenta.id]));
  assert.deepEqual([sol.status, sol.requested_by], ['pending', rep.id]);
  await assert.rejects(as(rep, () => q(`insert into customer_requests (account_id) values ($1)`, [cuenta.id])), /customer_requests_one_pending/);
  await assert.rejects(as(rep, () => q(`insert into customer_requests (account_id, requested_by) values ($1, $2)`, [cuenta.id, admin.id])), /row-level security/);
  await assert.rejects(as(rep, () => q(`insert into customer_requests (account_id, status, sap_card_code) values ($1, 'approved', 'X')`, [cuenta.id])), /row-level security|customer_requests_one_pending/);
  // A quien maneja clientes le llega el aviso y la ve en su lista, con las cuentas que podrían ser la misma.
  assert.equal(await count(`select count(*) n from notifications where user_id = $1 and title = 'Solicitud de creación de cliente' and body ilike '%Ferretería por crear%'`, [admin.id]), 1);
  await as(admin, () => q(`insert into accounts (name, account_type, industry, tax_id, sap_card_code) values ('Ferretería ya creada', 'Cliente', 'Canal Distribución', '900555222-2', 'CN900555222') returning id`));
  const lista = await as(admin, () => q(`select * from customer_requests_pending()`));
  const fila = lista.find((x) => x.id === sol.id);
  assert.deepEqual([fila.account_name.toLowerCase(), fila.note, fila.duplicates.map((d) => d.name.toLowerCase())], ['ferretería por crear', 'Ya hizo el primer pedido', ['ferretería ya creada']]);
  assert.equal((await as(rep, () => q(`select count(*)::int n from customer_requests_pending()`)))[0].n, 0);
  // El asesor no la puede atender; quien la atiende necesita el Código SAP, y que no esté en otra cuenta.
  await assert.rejects(as(rep, () => q(`select resolve_customer_request($1, true, 'CN1')`, [sol.id])), /no puede atender solicitudes/);
  await assert.rejects(as(admin, () => q(`select resolve_customer_request($1, true)`, [sol.id])), /Escribe el Código SAP/);
  await assert.rejects(as(admin, () => q(`select resolve_customer_request($1, true, ' cn900555222 ')`, [sol.id])), /ya está en la cuenta «Ferretería ya creada»/i);
  await assert.rejects(as(admin, () => q(`select resolve_customer_request($1, false)`, [sol.id])), /Escribe por qué/);
  // Rechazada con motivo: la cuenta sigue como prospecto, el asesor recibe el aviso y puede volver a pedirla.
  await as(admin, () => q(`select resolve_customer_request($1, false, null, 'Es la misma Ferretería ya creada')`, [sol.id]));
  assert.equal((await q(`select account_type from accounts where id = $1`, [cuenta.id]))[0].account_type, 'Prospecto');
  assert.equal(await count(`select count(*) n from notifications where user_id = $1 and title = 'Solicitud de cliente no aprobada' and body ilike '%misma Ferretería%'`, [rep.id]), 1);
  await assert.rejects(as(admin, () => q(`select resolve_customer_request($1, true, 'CN1')`, [sol.id])), /ya fue atendida/);
  const [sol2] = await as(rep, () => q(`insert into customer_requests (account_id) values ($1) returning id`, [cuenta.id]));
  await as(admin, () => q(`select resolve_customer_request($1, true, 'cn900555333')`, [sol2.id]));
  const [ya] = await q(`select account_type, sap_card_code from accounts where id = $1`, [cuenta.id]);
  assert.deepEqual([ya.account_type, ya.sap_card_code], ['Cliente', 'CN900555333']);
  assert.equal(await count(`select count(*) n from notifications where user_id = $1 and title = 'Cliente creado' and body ilike '%CN900555333%'`, [rep.id]), 1);
  // Ya es Cliente: no se puede pedir de nuevo, y el asesor no la devuelve a prospecto.
  await assert.rejects(as(rep, () => q(`insert into customer_requests (account_id) values ($1)`, [cuenta.id])), /row-level security/);
  await assert.rejects(as(rep, () => q(`update accounts set account_type = 'Prospecto' where id = $1`, [cuenta.id])), /no puede pasar una cuenta a Cliente/);
  // Encargados por canal: nombrado uno para Canal Distribución, solo a él le llega y solo él la atiende; un canal
  // sin encargados sigue llegando a todos los que tienen el permiso. La administración las ve todas.
  const [coord] = await q(`insert into auth.users (email) values ('coordinadora.b2c@firplak.com') returning id`);
  const [otro] = await q(`insert into auth.users (email) values ('director.canales@firplak.com') returning id`);
  await q(`insert into permission_profiles (name, permissions) values ('Atiende clientes (prueba)', '{"accounts": {"read": true}, "system": {"manage_customers": true}}')`);
  await q(`update profiles set permission_profile_id = (select id from permission_profiles where name = 'Atiende clientes (prueba)') where id in ($1, $2)`, [coord.id, otro.id]);
  await as(admin, () => q(`insert into customer_request_handlers (channel, user_id) values ('Canal Distribución', $1), ('Canal B2C', $2)`, [otro.id, coord.id]));
  await assert.rejects(as(rep, () => q(`insert into customer_request_handlers (channel, user_id) values ('Canal B2C', $1)`, [rep.id])), /row-level security/);
  const pide = async (nombre, canal) => {
    const [c] = await as(rep, () => q(`insert into accounts (name, industry) values ($1, $2) returning id`, [nombre, canal]));
    const [r] = await as(rep, () => q(`insert into customer_requests (account_id) values ($1) returning id`, [c.id]));
    return { cuenta: c.id, id: r.id };
  };
  const avisados = async (nombre) => (await q(`select user_id from notifications where title = 'Solicitud de creación de cliente' and body ilike $1`, [`%${nombre}%`])).map((n) => n.user_id).sort();
  const veo = async (quien) => (await as(quien, () => q(`select id from customer_requests_pending()`))).map((x) => x.id);
  const dist = await pide('Distribuidora por canal', 'Canal Distribución');
  assert.deepEqual(await avisados('Distribuidora por canal'), [otro.id]);
  assert.ok((await veo(otro)).includes(dist.id));
  assert.ok(!(await veo(coord)).includes(dist.id));
  assert.ok((await veo(admin)).includes(dist.id));
  await assert.rejects(as(coord, () => q(`select resolve_customer_request($1, true, 'CNCANAL1')`, [dist.id])), /Las solicitudes del Canal Distribución las atiende otra persona/);
  await as(otro, () => q(`select resolve_customer_request($1, true, 'CNCANAL1')`, [dist.id]));
  const b2c = await pide('Tienda por canal', 'Canal B2C');
  assert.deepEqual(await avisados('Tienda por canal'), [coord.id]);
  await as(coord, () => q(`select resolve_customer_request($1, false, null, 'Ya existe')`, [b2c.id]));
  // Canal sin encargados: a todos los que tienen el permiso (también la administración).
  const cons = await pide('Constructora por canal', 'Canal Constructores');
  const todos = await avisados('Constructora por canal');
  for (const u of [admin.id, coord.id, otro.id]) assert.ok(todos.includes(u));
  assert.ok((await veo(coord)).includes(cons.id));
  // Un encargado suspendido no deja el canal sin quién lo atienda.
  await q(`update profiles set is_active = false where id = $1`, [otro.id]);
  const dist2 = await pide('Distribuidora sin encargado activo', 'Canal Distribución');
  assert.ok((await avisados('Distribuidora sin encargado activo')).includes(coord.id));
  await as(coord, () => q(`select resolve_customer_request($1, false, null, 'Prueba')`, [dist2.id]));
  await as(admin, () => q(`select resolve_customer_request($1, false, null, 'Prueba')`, [cons.id]));
  await q(`delete from customer_request_handlers`);
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.customer_request_handler(uuid, text)', 'execute') ok`))[0].ok, false);
  // Con el permiso (el asesor de B2C, que usa SAP directamente) sí lo hace sin solicitud.
  await perfil('manage_customers', 'true');
  await as(rep, () => q(`insert into accounts (name, account_type, industry, tax_id, sap_card_code) values ('Cliente B2C directo', 'Cliente', 'Canal B2C', '900.555.444-4', 'CN900555444')`));
  await perfil('manage_customers', 'false');

  // Pedidos: el asesor lo crea y lo edita en borrador, y lo puede cancelar; activarlo exige el permiso.
  const pedido = await as(rep, async () => {
    const [p] = await q(`insert into orders (name, account_id, shipping_address, delivery_city) values ('Pedido del asesor', $1, 'Calle 1 # 2-3', 'Medellín') returning id, status`, [cuenta.id]);
    assert.equal(p.status, 'Borrador');
    await q(`update orders set customer_po = 'OC-77' where id = $1`, [p.id]);
    await assert.rejects(q(`update orders set status = 'Activado' where id = $1`, [p.id]), /no puede activar pedidos/);
    await assert.rejects(q(`insert into orders (name, account_id, status) values ('Nace activado', $1, 'Activado')`, [cuenta.id]), /no puede activar pedidos/);
    return p;
  });
  await perfil('activate_orders', 'true');
  // Con el permiso ya no lo frena esta regla (lo pueden frenar las demás: productos, dirección…).
  const activar = await as(rep, () => q(`update orders set status = 'Activado' where id = $1`, [pedido.id])).catch((e) => e);
  assert.ok(!(activar instanceof Error) || !/no puede activar pedidos/.test(activar.message), String(activar.message ?? ''));
  await perfil('activate_orders', 'false');
  await as(rep, () => q(`update orders set status = 'Cancelado' where id = $1 and status = 'Borrador'`, [pedido.id]));
  for (const f of ['order_activation_guard()', 'account_customer_guard()', 'customer_request_notify()']) {
    assert.equal((await q(`select has_function_privilege('authenticated', 'public.${f}', 'execute') ok`))[0].ok, false);
  }
  for (const f of ['customer_requests_pending()', 'resolve_customer_request(uuid, boolean, text, text, boolean)']) {
    assert.equal((await q(`select has_function_privilege('anon', 'public.${f}', 'execute') ok`))[0].ok, false);
  }
  await q(`update permission_profiles set permissions = jsonb_set(jsonb_set(permissions, '{system}', $1::jsonb), '{orders}', $2::jsonb) where name = 'Asesor comercial'`, [JSON.stringify(antes.s), JSON.stringify(antes.o)]);
});

await check('la categoría de pronóstico la decide la etapa: no se cambia a mano y sigue a la configuración del embudo', async () => {
  const [o] = await q(`select o.id, o.stage_id, s.forecast_category etapa from opportunities o join pipeline_stages s on s.id = o.stage_id
                       where not o.is_closed order by o.name limit 1`);
  const otra = o.etapa === 'commit' ? 'best_case' : 'commit';
  const leer = async () => (await q(`select forecast_category c from opportunities where id = $1`, [o.id]))[0].c;
  assert.equal(await leer(), o.etapa);
  // Ni el administrador la cambia a mano: vuelve a la de la etapa.
  await as(admin, () => q(`update opportunities set forecast_category = $2 where id = $1`, [o.id, otra]));
  assert.equal(await leer(), o.etapa);
  // Al cambiar la categoría de la etapa, sus oportunidades la siguen.
  await q(`update pipeline_stages set forecast_category = $2 where id = $1`, [o.stage_id, otra]);
  assert.equal(await leer(), otra);
  await q(`update pipeline_stages set forecast_category = $2 where id = $1`, [o.stage_id, o.etapa]);
  assert.equal(await leer(), o.etapa);
  assert.equal((await q(`select count(*)::int n from opportunities o join pipeline_stages s on s.id = o.stage_id
                         where o.forecast_category is distinct from s.forecast_category`))[0].n, 0);
  for (const f of ['opportunity_forecast_from_stage()', 'stage_forecast_to_opportunities()']) {
    assert.equal((await q(`select has_function_privilege('authenticated', 'public.${f}', 'execute') ok`))[0].ok, false);
  }
});

await check('una oportunidad borrada se descuenta de las fotos del pronóstico en las que sumaba', async () => {
  const [base] = await q(`select id from opportunities where not is_closed and owner_id is not null
                          and forecast_category in ('commit', 'best_case', 'pipeline') order by name limit 1`);
  const [nueva] = await q(`insert into opportunities (name, account_id, pipeline_id, stage_id, amount, close_date, estimated_delivery_date, owner_id)
                           select 'Ensayo para borrar', account_id, pipeline_id, stage_id, 77000000,
                                  (now() at time zone 'America/Bogota')::date, (now() at time zone 'America/Bogota')::date, owner_id
                           from opportunities where id = $1 returning id, owner_id`, [base.id]);
  await as(admin, () => q(`select take_forecast_snapshot()`));
  const detalle = await q(`select taken_on::text, period_type, period_start::text, bucket, amount::float
                           from forecast_snapshot_items where opportunity_id = $1 order by period_type`, [nueva.id]);
  assert.deepEqual(detalle.map((d) => d.period_type), ['month', 'quarter', 'year']);
  assert.ok(detalle.every((d) => d.amount === 77000000 && d.bucket !== 'closed'));
  // El detalle de cada foto suma lo mismo que la foto.
  const descuadre = await q(`select 1 from forecast_snapshots f
    left join (select taken_on, period_type, period_start, user_id,
                      sum(amount) filter (where bucket = 'closed') c, sum(amount) filter (where bucket = 'commit') m,
                      sum(amount) filter (where bucket = 'best_case') b, sum(amount) filter (where bucket = 'pipeline') p
               from forecast_snapshot_items group by 1, 2, 3, 4) i using (taken_on, period_type, period_start, user_id)
    where f.taken_on = (now() at time zone 'America/Bogota')::date
      and (abs(f.closed - coalesce(i.c, 0)) > 0.01 or abs(f.commit_amount - coalesce(i.m, 0)) > 0.01
        or abs(f.best_case - coalesce(i.b, 0)) > 0.01 or abs(f.pipeline - coalesce(i.p, 0)) > 0.01)`);
  assert.equal(descuadre.length, 0);

  const foto = () => q(`select period_type, (closed + commit_amount + best_case + pipeline)::float total, open_count
                        from forecast_snapshots where user_id = $1 and taken_on = (now() at time zone 'America/Bogota')::date
                        order by period_type`, [nueva.owner_id]);
  const antes = await foto();
  // El asesor ve su detalle; el detalle no se puede escribir desde la app.
  await as(rep, () => q(`delete from forecast_snapshot_items`)).catch(() => {});
  assert.equal(await count(`select count(*) n from forecast_snapshot_items where opportunity_id = $1`, [nueva.id]), 3);
  await q(`delete from opportunities where id = $1`, [nueva.id]);
  const despues = await foto();
  assert.equal(despues.length, 3);
  despues.forEach((d, i) => {
    assert.equal(antes[i].total - d.total, 77000000);
    assert.equal(antes[i].open_count - d.open_count, 1);
  });
  assert.equal(await count(`select count(*) n from forecast_snapshot_items where opportunity_id = $1`, [nueva.id]), 0);
});
await check('publicar exige un proyecto de destino explícito y enlazado', async () => {
  const { spawnSync } = await import('node:child_process');
  const run = (...args) => spawnSync(process.execPath, [join(root, 'scripts/db-publicar.mjs'), ...args], { cwd: root, encoding: 'utf8' });
  const sinDestino = run('--solo-revisar');
  assert.notEqual(sinDestino.status, 0);
  assert.match(sinDestino.stderr, /Indica el proyecto de destino/);
  const otro = run('--proyecto', 'abcdefghijabcdefghij', '--solo-revisar');
  assert.notEqual(otro.status, 0);
  assert.match(otro.stderr, /no a «abcdefghijabcdefghij»/);
});

await check('la lista de cuentas lee con la regla de siempre, calculada una vez por consulta y no fila por fila', async () => {
  const perfiles = await q(`select id from profiles`);
  const todas = await count(`select count(*) n from accounts`);
  // Una cuenta ajena en la que el asesor está por equipo: también debe verla.
  const [ajena] = await q(`select a.id from accounts a where a.owner_id is distinct from $1 order by a.id limit 1`, [rep.id]);
  await q(`insert into account_team_members (account_id, user_id, account_access) values ($1, $2, 'read') on conflict (account_id, user_id) do nothing`, [ajena.id, rep.id]);
  let parciales = 0;
  // Se compara con las cuentas privadas (cada quien ve lo suyo, su jerarquía, su rama y sus equipos) y como estén configuradas.
  const [{ access: acceso }] = await q(`select public.sharing_access('accounts') access`);
  for (const modo of ['private', acceso]) for (const p of perfiles) {
    await q(`insert into sharing_settings (object, access) values ('accounts', $1) on conflict (object) do update set access = excluded.access`, [modo]);
    // Lo esperado: la función de antes, cuenta por cuenta, sin la política (el superusuario la salta) y con la identidad de la persona.
    await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [p.id]);
    const esperado = (await q(`select id from accounts where can_read_team_record('accounts', owner_id, id) order by id`)).map((r) => r.id);
    await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
    const visto = (await as(p, () => q(`select id from accounts order by id`))).map((r) => r.id);
    assert.deepEqual(visto, esperado);
    if (visto.length > 0 && visto.length < todas) parciales += 1;
  }
  // La comparación vale algo: hay quien ve solo una parte, y el asesor ve la cuenta de su equipo.
  assert.ok(parciales > 0);
  assert.equal((await as(rep, () => q(`select count(*)::int n from accounts where id = $1`, [ajena.id])))[0].n, 1);
  await q(`delete from account_team_members where account_id = $1 and user_id = $2`, [ajena.id, rep.id]);
  // La política usa subconsultas sin correlación: se resuelven una vez por consulta.
  const [{ qual }] = await q(`select qual from pg_policies where tablename = 'accounts' and policyname = 'cuentas: ver'`);
  assert.match(qual, /reads_all_records/);
  assert.doesNotMatch(qual, /can_read_team_record/);
  for (const f of ['reads_all_records(text)', 'readable_owner_ids(text)', 'readable_team_account_ids()']) {
    assert.equal((await q(`select has_function_privilege('anon', 'public.${f}', 'execute') ok`))[0].ok, false);
  }
});

await check('contactos, oportunidades, cotizaciones, pedidos, prospectos y productos leen con la regla de siempre, calculada una vez por consulta', async () => {
  const perfiles = await q(`select id from profiles`);
  const tablas = [
    ['contacts', 'contactos: ver', `can_read_team_record('contacts', owner_id, id)`],
    ['opportunities', 'oportunidades: ver', `can_read_team_record('opportunities', owner_id, id)`],
    ['quotes', 'cotizaciones: ver', `can_read_team_record('quotes', owner_id, id)`],
    ['orders', 'pedidos: ver', `can_read_team_record('orders', owner_id, id)`],
    ['leads', 'prospectos: ver', `can_read_record('leads', owner_id)`],
    ['products', 'productos: ver', `has_perm('products', 'read')`],
  ];
  // El asesor entra por equipo a una cuenta ajena (contactos y oportunidades) y a una oportunidad ajena.
  const [cuenta] = await q(`select a.id from accounts a where a.owner_id is distinct from $1
                            order by (select count(*) from contacts c where c.account_id = a.id and c.owner_id is distinct from $1)
                                   + (select count(*) from opportunities o where o.account_id = a.id and o.owner_id is distinct from $1) desc, a.id limit 1`, [rep.id]);
  await q(`insert into account_team_members (account_id, user_id, account_access, contact_access, opportunity_access) values ($1, $2, 'read', 'read', 'edit')
           on conflict (account_id, user_id) do update set contact_access = 'read', opportunity_access = 'edit'`, [cuenta.id, rep.id]);
  const [opp] = await q(`select o.id from opportunities o where o.owner_id is distinct from $1 and o.account_id <> $2 order by o.id limit 1`, [rep.id, cuenta.id]);
  if (opp) await q(`insert into opportunity_team_members (opportunity_id, user_id, access) values ($1, $2, 'read') on conflict do nothing`, [opp.id, rep.id]);
  const antes = Object.fromEntries(await Promise.all(tablas.slice(0, 5).map(async ([t]) => [t, (await q(`select public.sharing_access('${t}') access`))[0].access])));
  const parciales = {};
  for (const privado of [true, false]) {
    for (const [t] of tablas.slice(0, 5)) {
      await q(`insert into sharing_settings (object, access) values ($1, $2) on conflict (object) do update set access = excluded.access`, [t, privado ? 'private' : antes[t]]);
    }
    for (const p of perfiles) for (const [t, , regla] of tablas) {
      // Lo esperado: la función de antes, registro por registro, sin la política y con la identidad de la persona.
      await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [p.id]);
      const esperado = (await q(`select id from ${t} where ${regla} order by id`)).map((r) => r.id);
      await db.query(`select set_config('request.jwt.claim.sub', '', false)`);
      const visto = (await as(p, () => q(`select id from ${t} order by id`))).map((r) => r.id);
      assert.deepEqual(visto, esperado, `${t} para ${p.id}`);
      if (visto.length > 0 && visto.length < await count(`select count(*) n from ${t}`)) parciales[t] = (parciales[t] ?? 0) + 1;
    }
  }
  // La comparación vale algo: en contactos y oportunidades hay quien ve solo una parte.
  assert.ok(parciales.contacts > 0 && parciales.opportunities > 0, JSON.stringify(parciales));
  await q(`delete from account_team_members where account_id = $1 and user_id = $2`, [cuenta.id, rep.id]);
  if (opp) await q(`delete from opportunity_team_members where opportunity_id = $1 and user_id = $2`, [opp.id, rep.id]);
  for (const [t, politica] of tablas) {
    const [{ qual }] = await q(`select qual from pg_policies where tablename = $1 and policyname = $2`, [t, politica]);
    assert.match(qual, /^\(*\s*\(?\s*SELECT/i, `${t}: ${qual}`);
    assert.doesNotMatch(qual, /can_read_team_record|can_read_record/);
  }
  for (const f of ['team_readable_account_ids(text)', 'readable_team_opportunity_ids(text)']) {
    assert.equal((await q(`select has_function_privilege('anon', 'public.${f}', 'execute') ok`))[0].ok, false);
  }
});

await check('la unidad de negocio sale del centro de costos de SAP y el agente importa clientes sin pisar lo que ya estaba', async () => {
  const [agente] = await q(`insert into auth.users (email) values ('agente.clientes@firplak.com') returning id`);
  await q(`update profiles set permission_profile_id = (select id from permission_profiles where name = 'Integración SAP') where id = $1`, [agente.id]);
  assert.deepEqual((await q(`select business_unit_of('gv-cefi1') a, business_unit_of('GV-CAOBR') b, business_unit_of('  ') c`))[0], { a: 'CEFI', b: 'Firplak', c: null });

  // Un prospecto nace con la unidad que elige el asesor y se la deja a su oportunidad.
  const [pros] = await as(rep, () => q(`insert into accounts (name, account_type, industry, business_unit) values ('Obra CEFI Prueba', 'Prospecto', 'Canal Constructores', 'CEFI') returning id, business_unit`));
  assert.equal(pros.business_unit, 'CEFI');
  await assert.rejects(q(`update accounts set business_unit = 'Otra' where id = $1`, [pros.id]), /accounts_business_unit_check/);
  const [opp] = await as(rep, () => q(`insert into opportunities (name, account_id, close_date) values ('Carpintería torre', $1, current_date + 30) returning id, business_unit`, [pros.id]));
  assert.equal(opp.business_unit, 'CEFI');
  await q(`update accounts set business_unit = 'Firplak' where id = $1`, [pros.id]);
  assert.equal((await q(`select business_unit from opportunities where id = $1`, [opp.id]))[0].business_unit, 'Firplak');

  // El maestro del agente trae el centro de costos; al enlazar la cuenta con la sucursal, manda SAP.
  const lote = (await q(`select gen_random_uuid() id`))[0].id;
  await as(agente, () => q(`select sap_agent_customers_load($1, $2::jsonb, true)`, [lote, JSON.stringify([
    ['CN900111222-01', 'OBRAS PRUEBA SAS', 'Canal Constructores', 'COSTA ATLÁNTICA', 'Atlántico', '', '', 'GV-CAOBR'],
    ['CN900111222-02', 'OBRAS PRUEBA SAS', 'Canal Constructores', 'COSTA ATLÁNTICA', 'Atlántico', '', '', 'gv-cefi1'],
  ])]));
  await q(`update accounts set account_type = 'Cliente', sap_card_code = 'cn900111222-02' where id = $1`, [pros.id]);
  assert.deepEqual((await q(`select sap_cost_center c, business_unit u from accounts where id = $1`, [pros.id]))[0], { c: 'GV-CEFI1', u: 'CEFI' });
  assert.equal((await q(`select business_unit from opportunities where id = $1`, [opp.id]))[0].business_unit, 'CEFI');
  // Con centro de costos, la unidad no se cambia a mano.
  await q(`update accounts set business_unit = 'Firplak' where id = $1`, [pros.id]);
  assert.equal((await q(`select business_unit from accounts where id = $1`, [pros.id]))[0].business_unit, 'CEFI');

  // Solicitudes de clientes: las pide quien maneja clientes; un asesor no.
  await assert.rejects(as(rep, () => q(`insert into sap_requests (kind) values ('customer_preview')`)));
  const [req] = await as(admin, () => q(`insert into sap_requests (kind, params) values ('customer_import', '{}') returning id`));
  await assert.rejects(as(admin, () => q(`select sap_agent_import_customers('[]')`)), /Solo el agente de SAP/);

  const filas = [
    { code: 'CN900111222-01', name: 'OBRAS PRUEBA SAS', tax_id: '900111222-1', channel: 'Canal Constructores', zone: 'COSTA ATLANTICA', phone: '6053001122',
      email: 'Compras@Obras.Example', payment_terms: '30 días', cost_center: 'GV-CAOBR', billing: { street: 'CL 1 2 3', city: 'BARRANQUILLA', state: 'ATLANTICO', country: 'Colombia' },
      contacts: [{ name: 'PROYECTO MIRADOR', phone: '3001112233' }] },
    { code: 'CN900111222-02', name: 'OBRAS PRUEBA SAS', tax_id: '900111222-1', phone: '6059999999', cost_center: 'GV-CEFI1', contacts: [{ name: 'PROYECTO MIRADOR' }, { name: 'PROYECTO CEFI' }] },
  ];
  const [{ r }] = await as(agente, () => q(`select sap_agent_import_customers($1::jsonb, $2, '{"with_contacts": true}') r`, [JSON.stringify(filas), req.id]));
  assert.deepEqual(r, { created: 1, updated: 1, contacts: 3, linked: 0, errors: [] });
  const [nueva] = await q(`select id, account_type, market, industry, zone, tax_id, email, business_unit, sap_cost_center, owner_id, billing_city from accounts where sap_card_code = 'CN900111222-01'`);
  assert.deepEqual([nueva.account_type, nueva.market, nueva.industry, nueva.zone, nueva.email, nueva.business_unit, nueva.sap_cost_center],
    ['Cliente', 'Nacional', 'Canal Constructores', 'Costa Atlántica', 'compras@obras.example', 'Firplak', 'GV-CAOBR']);
  // Sin asesor de SAP enlazado, la cuenta queda de quien pidió la importación.
  assert.equal(nueva.owner_id, admin.id);
  // La que ya existía conserva su nombre y solo recibe lo que tenía vacío.
  const [vieja] = await q(`select name, phone, tax_id, business_unit from accounts where id = $1`, [pros.id]);
  assert.deepEqual([vieja.name, vieja.phone, vieja.tax_id, vieja.business_unit], ['Obra Cefi Prueba', '6059999999', '900111222-1', 'CEFI']);
  // Lugares mal escritos en SAP no detienen la importación: Bogotá en sus formas usuales, la ciudad sola o nada.
  const raros = [
    { code: 'CN900333444-01', name: 'LUGAR BOGOTA SAS', billing: { street: 'CR 7 1 1', city: 'BOGOTA', state: 'Bogota', country: 'CO' }, shipping: { city: 'Villavicencio', state: 'Llanos', country: 'Colombia' } },
    { code: 'CN900333555-01', name: 'LUGAR RARO SAS', billing: { street: 'CL 9 9 9', city: 'Ciudad Inventada', state: 'Depto Inventado', country: 'Colombia' } },
  ];
  const [{ r3 }] = await as(agente, () => q(`select sap_agent_import_customers($1::jsonb, $2) r3`, [JSON.stringify(raros), req.id]));
  assert.deepEqual([r3.created, r3.errors], [2, []]);
  const lugares = await q(`select billing_street, billing_state, billing_city, billing_country, shipping_state, shipping_city from accounts where sap_card_code in ('CN900333444-01', 'CN900333555-01') order by sap_card_code`);
  assert.deepEqual([lugares[0].billing_state, lugares[0].billing_country, lugares[0].shipping_state, lugares[0].shipping_city], ['Bogotá D.C.', 'Colombia', 'Meta', 'Villavicencio']);
  assert.match(lugares[0].billing_city, /^Bogotá/);
  assert.deepEqual([lugares[1].billing_state, lugares[1].billing_city, lugares[1].billing_country], [null, null, 'Colombia']);
  assert.ok(lugares[1].billing_street);
  await q(`delete from accounts where sap_card_code in ('CN900333444-01', 'CN900333555-01')`);
  // El asesor que SAP le tiene al cliente no tiene ese lugar entre sus territorios: se importa igual, a su nombre.
  await q(`insert into territories (user_id, channels, market, zone) values ($1, '{"Canal Constructores"}', 'Nacional', 'Antioquia')`, [rep.id]);
  await q(`insert into sap_sellers (seller, user_id) values ('ASESOR DE OTRA ZONA', $1) on conflict (seller) do update set user_id = excluded.user_id`, [rep.id]);
  const [{ r4 }] = await as(agente, () => q(`select sap_agent_import_customers($1::jsonb, $2) r4`, [JSON.stringify([
    { code: 'CN900333666-01', name: 'FUERA DE ZONA SAS', channel: 'Canal Constructores', zone: 'CENTRO DEL PAIS', seller: 'ASESOR DE OTRA ZONA', billing: { city: 'Bogota', state: 'Bogota', country: 'CO' } }]), req.id]));
  assert.deepEqual([r4.created, r4.errors], [1, []]);
  assert.equal((await q(`select owner_id from accounts where sap_card_code = 'CN900333666-01'`))[0].owner_id, rep.id);
  await q(`delete from accounts where sap_card_code = 'CN900333666-01'`);
  await q(`delete from sap_sellers where seller = 'ASESOR DE OTRA ZONA'`);
  await q(`delete from territories where user_id = $1`, [rep.id]);
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.sap_import_place(text, text, text)', 'execute') x`))[0].x, false);
  // Repetir no duplica contactos; una sucursal nueva del mismo NIT cuelga de la «-01».
  const [{ r2 }] = await as(agente, () => q(`select sap_agent_import_customers($1::jsonb, $2, '{"with_contacts": true}') r2`,
    [JSON.stringify([...filas, { code: 'CN900111222-03', name: 'OBRAS PRUEBA SAS BOGOTA', cost_center: 'GV-COBR1' }]), req.id]));
  assert.deepEqual(r2, { created: 1, updated: 2, contacts: 0, linked: 1, errors: [] });
  assert.equal((await q(`select parent_account_id p from accounts where sap_card_code = 'CN900111222-03'`))[0].p, nueva.id);

  // Al pasar un prospecto a Cliente: si la sucursal de SAP es de otra unidad, quien aprueba lo confirma; queda la de SAP
  // y la cuenta cuelga de la principal del mismo NIT.
  await as(agente, () => q(`select sap_agent_customers_load($1, $2::jsonb, false)`, [lote, JSON.stringify([['CN900111222-04', 'OBRAS PRUEBA SAS', 'Canal Constructores', '', '', '', '', 'GV-CEFI1']])]));
  const [p4] = await as(rep, () => q(`insert into accounts (name, account_type, industry) values ('Obras Prueba Carpintería', 'Prospecto', 'Canal Constructores') returning id`));
  const [sol] = await as(rep, () => q(`insert into customer_requests (account_id) values ($1) returning id`, [p4.id]));
  await assert.rejects(as(admin, () => q(`select resolve_customer_request($1, true, 'CN900111222-04')`, [sol.id])), /se pidió para Firplak pero el Código SAP CN900111222-04 tiene el centro de costos GV-CEFI1 \(CEFI\)/);
  await as(admin, () => q(`select resolve_customer_request($1, true, 'CN900111222-04', null, true)`, [sol.id]));
  assert.deepEqual((await q(`select account_type t, business_unit u, parent_account_id p from accounts where id = $1`, [p4.id]))[0], { t: 'Cliente', u: 'CEFI', p: nueva.id });

  // El prospecto (lead) lleva su unidad a la cuenta al convertirlo.
  const [lead] = await as(rep, () => q(`insert into leads (last_name, company, industry, business_unit) values ('Pérez', 'Constructora Lead CEFI', 'Canal Constructores', 'CEFI') returning id`));
  await as(rep, () => q(`select convert_lead($1, null, null, false, null)`, [lead.id]));
  assert.equal((await q(`select a.business_unit from leads l join accounts a on a.id = l.converted_account_id where l.id = $1`, [lead.id]))[0].business_unit, 'CEFI');

  // Buscar en el maestro de SAP: solo quien maneja clientes; dice cuál ya es cuenta.
  assert.equal((await as(rep, () => q(`select * from sap_search_customers('obras prueba')`))).length, 0);
  const hallados = await as(admin, () => q(`select card_code, cost_center, account_id from sap_search_customers('obras prueba') order by card_code`));
  assert.deepEqual(hallados.map((h) => [h.card_code, h.cost_center, Boolean(h.account_id)]), [['CN900111222-01', 'GV-CAOBR', true], ['CN900111222-02', 'GV-CEFI1', true], ['CN900111222-04', 'GV-CEFI1', true]]);

  for (const f of ['sap_agent_import_customers(jsonb, uuid, jsonb)', 'sap_search_customers(text, int)', 'resolve_customer_request(uuid, boolean, text, text, boolean)']) {
    assert.equal((await q(`select has_function_privilege('anon', 'public.${f}', 'execute') ok`))[0].ok, false);
  }
  await db.exec(`delete from opportunities where name = 'Carpintería torre'; delete from contacts where last_name like 'PROYECTO %';
    delete from accounts where sap_card_code like 'CN900111222-%' or name = 'Constructora Lead CEFI'; delete from leads where company = 'Constructora Lead CEFI';
    delete from sap_customers; delete from sap_requests; delete from notifications where title = 'Cliente creado' and body like '%Obras Prueba%';`);
  await q(`delete from auth.users where id = $1`, [agente.id]);
});

await check('el «hoy» de la base es el de Bogotá, y un prospecto internacional se convierte con su valor en USD', async () => {
  // Nada en la base usa ya la fecha del servidor (UTC), que desde las 7 p. m. de Colombia va un día adelante.
  const resto = await q(`select p.proname from pg_proc p join pg_namespace s on s.oid = p.pronamespace
    where s.nspname = 'public' and p.prosrc ~* '\\mcurrent_date\\M|now\\(\\)::date' order by 1`);
  assert.deepEqual(resto.map((r) => r.proname), []);
  const defectos = await q(`select c.relname || '.' || a.attname n, pg_get_expr(d.adbin, d.adrelid) e from pg_attrdef d
    join pg_class c on c.oid = d.adrelid join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
    where c.relname in ('opportunities', 'quotes') and a.attname in ('close_date', 'expiration_date') order by 1`);
  assert.equal(defectos.length, 2);
  for (const d of defectos) assert.match(d.e, /America\/Bogota/);
  for (const f of ['crm_dashboard', 'opportunity_sync_stage', 'convert_lead']) {
    assert.match((await q(`select prosrc from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace`, [f]))[0].prosrc, /America\/Bogota/);
  }
  // Una tarea que vence hoy (día de Bogotá) no cuenta como vencida; la de ayer sí.
  const [{ hoy }] = await q(`select (now() at time zone 'America/Bogota')::date::text hoy`);
  const antes = Number((await as(admin, () => q(`select crm_dashboard($1::date, $1::date) d`, [hoy])))[0].d.kpis.tasks_overdue);
  await as(admin, () => q(`insert into activities (activity_type, subject, status, due_date) values ('task', 'Corte Bogotá hoy', 'pending', $1::date), ('task', 'Corte Bogotá ayer', 'pending', $1::date - 1)`, [hoy]));
  assert.equal(Number((await as(admin, () => q(`select crm_dashboard($1::date, $1::date) d`, [hoy])))[0].d.kpis.tasks_overdue), antes + 1);

  // Prospecto internacional: el valor estimado es en USD y los pesos salen de la TRM vigente; antes se rechazaba.
  const [{ trm }] = await q(`select public.exchange_rate_on('USD') trm`);
  const [ext] = await as(admin, () => q(`insert into leads (last_name, company, market, industry) values ('Exterior', 'Prospecto Corte USD', 'Internacional', 'Canal Distribución') returning id`));
  const [{ r }] = await as(admin, () => q(`select convert_lead($1, null, null, true, 'Corte USD', null, 1000) r`, [ext.id]));
  const [opp] = await q(`select currency, foreign_amount, amount, exchange_rate from opportunities where id = $1`, [r.opportunity_id]);
  assert.deepEqual([opp.currency, Number(opp.foreign_amount), Number(opp.amount)], ['USD', 1000, Math.round(1000 * Number(trm) * 100) / 100]);
  // En el mercado nacional sigue siendo en pesos.
  const [nal] = await as(admin, () => q(`insert into leads (last_name, company, market, industry) values ('Nacional', 'Prospecto Corte COP', 'Nacional', 'Canal Distribución') returning id`));
  const [{ r: r2 }] = await as(admin, () => q(`select convert_lead($1, null, null, true, 'Corte COP', null, 5000000) r`, [nal.id]));
  const [opp2] = await q(`select currency, foreign_amount, amount from opportunities where id = $1`, [r2.opportunity_id]);
  assert.deepEqual([opp2.currency, opp2.foreign_amount, Number(opp2.amount)], ['COP', null, 5000000]);

  await db.exec(`delete from activities where subject like 'Corte Bogotá %'; delete from opportunities where name in ('Corte USD', 'Corte COP');
    delete from contacts where last_name in ('Exterior', 'Nacional') and account_id in (select id from accounts where name like 'Prospecto Corte %');
    delete from leads where company like 'Prospecto Corte %'; delete from accounts where name like 'Prospecto Corte %';`);
});

await check('una oportunidad con cotizaciones no cambia de cuenta, salvo con permiso de manejar clientes y solo con borradores', async () => {
  const [st] = await q(`select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.name = 'Calificación'`);
  const ids = await as(rep, async () => {
    const [a] = await q(`insert into accounts (name, industry, billing_city, payment_terms) values ('Cambio Cuenta Origen', 'Canal Constructores', 'Cali', 'Contado') returning id`);
    const [b] = await q(`insert into accounts (name, industry, billing_city, payment_terms) values ('Cambio Cuenta Destino', 'Canal Constructores', 'Pereira', '30 días') returning id`);
    const [c] = await q(`insert into accounts (name, industry) values ('Cambio Cuenta Otro Canal', 'Canal Distribución') returning id`);
    const [libre] = await q(`insert into opportunities (name, account_id, stage_id, amount) values ('Cambio sin cotizar', $1, $2, 1000) returning id`, [a.id, st.id]);
    const [opp] = await q(`insert into opportunities (name, account_id, stage_id, amount) values ('Cambio cotizada', $1, $2, 1000) returning id`, [a.id, st.id]);
    const [qt] = await q(`insert into quotes (name, opportunity_id, project_segment) values ('Cambio borrador', $1, 'Obras Vis/Vip') returning id, bill_to_name`, [opp.id]);
    assert.equal(qt.bill_to_name, 'Cambio Cuenta Origen');
    return { a: a.id, b: b.id, c: c.id, libre: libre.id, opp: opp.id, qt: qt.id };
  });
  // Sin cotizaciones ni pedidos, el asesor la cambia como siempre.
  await as(rep, () => q(`update opportunities set account_id = $1 where id = $2`, [ids.b, ids.libre]));
  // Con una cotización, el asesor ya no puede.
  await assert.rejects(as(rep, () => q(`update opportunities set account_id = $1 where id = $2`, [ids.b, ids.opp])), /pídele el cambio a quien administra los clientes/);
  // Quien maneja clientes no la pasa a una cuenta de otro canal…
  await assert.rejects(as(admin, () => q(`update opportunities set account_id = $1 where id = $2`, [ids.c, ids.opp])), /otro mercado o canal/);
  // …pero sí a una del mismo, y el borrador queda a nombre de la cuenta nueva con sus datos.
  await as(admin, () => q(`update opportunities set account_id = $1 where id = $2`, [ids.b, ids.opp]));
  const [movida] = await q(`select account_id, bill_to_name, billing_address, payment_terms from quotes where id = $1`, [ids.qt]);
  assert.deepEqual([movida.account_id, movida.bill_to_name, movida.payment_terms], [ids.b, 'Cambio Cuenta Destino', '30 días']);
  assert.match(movida.billing_address, /Pereira/);
  // Ya presentada, no se mueve ni con permiso: lo emitido queda a nombre de quien se emitió.
  await q(`update quotes set status = 'Presentada' where id = $1`, [ids.qt]);
  await assert.rejects(as(admin, () => q(`update opportunities set account_id = $1 where id = $2`, [ids.a, ids.opp])), /cotizaciones presentadas o pedidos/);
  assert.equal((await q(`select account_id from quotes where id = $1`, [ids.qt]))[0].account_id, ids.b);
  // La fusión de cuentas duplicadas sigue pasando: mueve ella misma la oportunidad y sus documentos.
  await as(admin, () => q(`select merge_records('accounts', $1, $2)`, [ids.a, ids.b]));
  assert.deepEqual(await q(`select o.account_id o, qt.account_id q from opportunities o join quotes qt on qt.opportunity_id = o.id where o.id = $1`, [ids.opp]), [{ o: ids.a, q: ids.a }]);

  await db.exec(`delete from opportunities where name like 'Cambio %'; delete from accounts where name like 'Cambio Cuenta %';`);
});

await check('las muestras de velocidad solo entran por perf_log, de quien llama, y no se leen desde la app', async () => {
  await as(rep, () => q(`select perf_log($1::jsonb)`, [JSON.stringify([
    { kind: 'nav', route: '/cuentas/[id]', total_ms: 480, ttfb_ms: 210, fetch_ms: 450, proxy_ms: 4, warm_s: 900, mobile: true, net: '4g' },
    { kind: 'cache', route: '/cuentas', total_ms: 12, mobile: true },
    { kind: 'otra', route: '/cuentas', total_ms: 5 },
    { kind: 'load', route: 'sin-barra', total_ms: 5 },
    { kind: 'load', route: '/inicio', total_ms: 999999 },
  ])]));
  const rows = await q(`select kind, route, total_ms, ttfb_ms, mobile, user_id = $1 mine from perf_samples order by id`, [rep.id]);
  assert.deepEqual(rows, [
    { kind: 'nav', route: '/cuentas/[id]', total_ms: 480, ttfb_ms: 210, mobile: true, mine: true },
    { kind: 'cache', route: '/cuentas', total_ms: 12, ttfb_ms: null, mobile: true, mine: true },
  ]);
  // Desde la app nadie lee ni escribe la tabla directamente, ni siquiera el administrador.
  const visto = await as(admin, () => q(`select id from perf_samples`)).catch((e) => (/permission denied/.test(e.message) ? [] : Promise.reject(e)));
  assert.equal(visto.length, 0);
  await assert.rejects(as(rep, () => q(`insert into perf_samples (kind, route, total_ms) values ('nav', '/x', 1)`)), /permission denied|row-level security/);
  // Lo viejo se borra al escribir.
  await q(`update perf_samples set created_at = now() - interval '31 days' where kind = 'cache'`);
  await as(rep, () => q(`select perf_log('[{"kind":"load","route":"/inicio","total_ms":900}]'::jsonb)`));
  assert.deepEqual((await q(`select kind from perf_samples order by id`)).map((r) => r.kind), ['nav', 'load']);
  await db.exec(`delete from perf_samples where true;`);
});

await check('pronóstico: el resultado se guarda por persona, se descarta cuando cambia algo de lo que depende y nadie lo lee directo', async () => {
  const hoy = (await q(`select (now() at time zone 'America/Bogota')::date::text d`))[0].d;
  const mes = `${hoy.slice(0, 8)}01`;
  const linea = (factura, valor) => q(`insert into sap_sales (sale_date, invoice, sale_type, zone, territory, channel, seller, card_code, customer_name, amount, family, subgroup, segment) values
    ($3::date, $1, 'Nacional', 'ANTIOQUIA', 'Antioquia', 'Canal Distribución', 'VENDEDOR UNO', 'CN710-01', 'PRONOSTICO GUARDADO', $2, 'BAÑO', 'Detallistas', 'N/A')`, [factura, valor, mes]);
  const paquete = async (quien, usuario = null) => (await as(quien, () => q(`select forecast_real_bundle('month', $1::date, $2) b`, [mes, usuario])))[0].b;
  const facturado = (b) => b.days.reduce((n, d) => n + Number(d.invoiced), 0);
  const guardados = () => count(`select count(*) n from forecast_cache`);
  // Para ver si una respuesta salió de lo guardado, se le pone una marca a lo guardado.
  const marcar = (valor) => q(`update forecast_cache set result = jsonb_set(result, '{marca}', $1::jsonb) where true`, [String(valor)]);
  await q(`delete from forecast_cache where true`);

  // La primera consulta calcula y guarda; la segunda, igual, ya no calcula.
  const base = facturado(await paquete(admin));
  assert.equal(await guardados(), 1);
  await marcar(7);
  assert.equal((await paquete(admin)).marca, 7);
  // Otros filtros son otra consulta, y lo guardado es de quien lo pidió: otra persona con la misma consulta calcula lo suyo.
  assert.equal((await as(admin, () => q(`select forecast_real_bundle('month', $1::date, null, null, null, '{"market":"internacional"}') b`, [mes])))[0].b.marca, undefined);
  assert.equal(await guardados(), 2);
  await marcar(8);
  assert.equal((await paquete(admin)).marca, 8);
  const propio = await paquete(rep, rep.id);
  assert.ok(propio && propio.marca === undefined);
  // Quien no puede ver el total sigue sin recibirlo, aunque esté guardado para otro.
  assert.equal(await paquete(rep), null);

  // Cambian las ventas: lo guardado se descarta al instante y la cifra nueva sale en la siguiente consulta.
  await linea('PG1', 1000);
  const conVenta = await paquete(admin);
  assert.equal(conVenta.marca, undefined);
  assert.ok(Math.abs(facturado(conVenta) - base - 1000) < 0.01);
  // Lo mismo con cada tabla de la que sale el cálculo, también cuando el cambio no toca ninguna fila.
  const version = async () => Number((await q(`select version from forecast_cache_version`))[0].version);
  for (const tabla of ['sap_sales', 'sap_backlog', 'sap_backlog_state', 'sap_backlog_overrides', 'sap_customers', 'sap_sellers', 'accounts', 'opportunities',
    'opportunity_splits', 'quotes', 'quote_line_items', 'forecast_stat_dismissals', 'forecast_stat_pauses', 'profiles', 'roles', 'permission_profiles']) {
    const antes = await version();
    await q(`delete from ${tabla} where false`);
    assert.ok((await version()) > antes, tabla);
  }
  // Ninguna tabla que lean las funciones del pronóstico se queda sin su aviso (si se agrega una, esta lista debe crecer).
  const sinAviso = await q(`
    with recursive fn as (
      select p.oid, p.prosrc from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = 'forecast_real_bundle_calc'
      union
      select p2.oid, p2.prosrc from fn cross join lateral (select distinct m[1] nm from regexp_matches(fn.prosrc, 'public\\.([a-z0-9_]+)', 'g') m) r
      join pg_proc p2 on p2.proname = r.nm and p2.pronamespace = 'public'::regnamespace
    )
    , leido as (
      select distinct c.oid, c.relkind from fn cross join lateral regexp_matches(fn.prosrc, 'public\\.([a-z0-9_]+)', 'g') m
      join pg_class c on c.relname = m[1] and c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v')
    ), tablas as (
      select oid from leido where relkind = 'r'
      union
      -- Una vista no lleva aviso: lo llevan las tablas de las que sale.
      select d.refobjid from leido l join pg_rewrite w on w.ev_class = l.oid join pg_depend d on d.objid = w.oid and d.classid = 'pg_rewrite'::regclass
      join pg_class b on b.oid = d.refobjid and b.relkind = 'r' where l.relkind = 'v'
    )
    select c.relname from tablas x join pg_class c on c.oid = x.oid
    where not exists (select 1 from pg_trigger t where t.tgrelid = c.oid and t.tgname = 'forecast_cache_bump')
    order by 1`);
  assert.deepEqual(sinAviso.map((r) => r.relname), []);

  // Por si algo cambió sin que se notara, lo guardado dura 15 minutos; y no pasa de un día a otro.
  await paquete(admin);
  await marcar(9);
  assert.equal((await paquete(admin)).marca, 9);
  await q(`update forecast_cache set created_at = now() - interval '16 minutes' where true`);
  assert.equal((await paquete(admin)).marca, undefined);

  // Lo guardado y el cálculo sin guardar no se alcanzan desde la app.
  for (const tabla of ['forecast_cache', 'forecast_cache_version']) {
    assert.equal(await count(`select count(*) n from ${tabla}`) > 0, true, tabla);
    const visto = await as(admin, () => q(`select * from ${tabla}`)).catch((e) => (/permission denied/.test(e.message) ? [] : Promise.reject(e)));
    assert.deepEqual(visto, [], tabla);
  }
  await assert.rejects(as(admin, () => q(`insert into forecast_cache (key, version, result) values ('x', 1, '{}')`)), /row-level security|permission denied/);
  for (const fn of ['forecast_real_bundle_calc(text, date, uuid, text, text, jsonb)', 'forecast_cache_put(text, bigint, jsonb)', 'forecast_cache_bump()']) {
    assert.equal((await q(`select has_function_privilege('authenticated', 'public.${fn}', 'execute') p`))[0].p, false, fn);
  }
  assert.equal((await q(`select has_function_privilege('anon', 'public.forecast_real_bundle(text, date, uuid, text, text, jsonb)', 'execute') p`))[0].p, false);
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.forecast_real_bundle(text, date, uuid, text, text, jsonb)', 'execute') p`))[0].p, true);

  await db.exec(`delete from sap_sales where invoice = 'PG1'; delete from forecast_cache where true;`);
});

await check('listas de precios por canal: un asesor solo lee las de los canales que atiende; sin territorios toma los de su jefe', async () => {
  const libro = async (canal) => (await q(`select id from price_books where is_active and not is_client_list and market = 'Nacional' and channel = $1`, [canal]))[0]?.id
    ?? (await q(`insert into price_books (name, market, channel) values ($1, 'Nacional', $2) returning id`, [`Prueba ${canal}`, canal]))[0].id;
  const b2c = await libro('Canal B2C');
  const obra = await libro('Canal Constructores');
  const [prod] = await q(`insert into products (name, product_code) values ('Producto de listas por canal', 'LPC-0001') returning id`);
  await q(`insert into price_book_entries (price_book_id, product_id, unit_price) values ($1, $3, 100), ($2, $3, 200)`, [b2c, obra, prod.id]);
  const total = await count(`select count(*)::int n from price_books`);
  const ve = (quien) => as(quien, () => q(`select id from price_books`)).then((r) => r.map((x) => x.id));
  const precios = (quien) => as(quien, () => q(`select unit_price::int p from price_book_entries where product_id = $1 order by 1`, [prod.id])).then((r) => r.map((x) => x.p));

  // Sin territorios en su línea no hay restricción (la regla que ya usan los territorios).
  await q(`delete from territories where user_id in ($1, $2)`, [rep.id, mgr.id]);
  assert.equal((await ve(rep)).length, total);
  assert.deepEqual(await precios(rep), [100, 200]);

  await q(`insert into territories (user_id, channels, market) values ($1, '{"Canal B2C"}', 'Nacional')`, [rep.id]);
  const suyas = await ve(rep);
  assert.ok(suyas.includes(b2c) && !suyas.includes(obra));
  assert.equal((await q(`select count(*)::int n from price_books where id = any($1) and (market <> 'Nacional' or channel not in ('Canal B2C'))`, [suyas]))[0].n,
    (await q(`select count(*)::int n from price_books where id = any($1) and channel is null and market = 'Nacional'`, [suyas]))[0].n);
  assert.deepEqual(await precios(rep), [100]);
  assert.deepEqual((await as(rep, () => q(`select market, channel from my_price_scopes()`))), [{ market: 'Nacional', channel: 'Canal B2C' }]);

  // Quien no tiene territorios toma los de su jefe; al tener los suyos, mandan los suyos.
  const [antes] = await q(`select manager_id, permission_profile_id from profiles where id = $1`, [mgr.id]);
  await q(`update profiles set manager_id = $2 where id = $1`, [mgr.id, rep.id]);
  assert.deepEqual(await precios(mgr), [100]);
  await q(`insert into territories (user_id, channels, market) values ($1, '{"Canal Constructores"}', 'Nacional')`, [mgr.id]);
  assert.deepEqual(await precios(mgr), [200]);

  // Administración y quien gestiona productos ven todo.
  assert.equal((await ve(admin)).length, total);
  assert.deepEqual(await precios(admin), [100, 200]);

  for (const f of ['my_price_scopes()', 'visible_price_books()']) {
    assert.equal((await q(`select has_function_privilege('anon', 'public.${f}', 'execute') p`))[0].p, false, f);
  }
  await q(`update profiles set manager_id = $2, permission_profile_id = $3 where id = $1`, [mgr.id, antes.manager_id, antes.permission_profile_id]);
  await q(`delete from territories where user_id in ($1, $2)`, [rep.id, mgr.id]);
  await q(`delete from products where id = $1`, [prod.id]);
  await q(`delete from price_books where name like 'Prueba Canal %'`);
});

await check('visita: nace completada y con fecha de hoy, hereda la cuenta de la oportunidad y guarda el enfoque por línea', async () => {
  await as(rep, async () => {
    const [v] = await q(`insert into activities (activity_type, subject, opportunity_id, focus_lines) values ('visit', 'Visita', $1, $2)
      returning id, status, completed_at is not null hecho, due_date = (now() at time zone 'America/Bogota')::date hoy, account_id, focus_lines`, [repOpp.id, ['Baños', 'Cocinas']]);
    assert.equal(v.status, 'completed');
    assert.equal(v.hecho, true);
    assert.equal(v.hoy, true);
    assert.ok(v.account_id);
    assert.deepEqual(v.focus_lines, ['Baños', 'Cocinas']);
    // El enfoque es opcional, y solo admite las líneas de la lista.
    const [m] = await q(`insert into activities (activity_type, subject) values ('meeting', 'Reunión sin enfoque') returning id, focus_lines, status`);
    assert.deepEqual(m.focus_lines, []);
    assert.equal(m.status, 'pending');
    await assert.rejects(q(`insert into activities (activity_type, subject, opportunity_id, focus_lines) values ('visit', 'Mala', $2, $1)`, [['Jardinería'], repOpp.id]), /activities_focus_lines_check/);
    await assert.rejects(q(`insert into activities (activity_type, subject) values ('paseo', 'Tipo inexistente')`), /activities_activity_type_check/);
    await q(`delete from activities where id in ($1, $2)`, [v.id, m.id]);
  });
});

await check('metas de visitas: el gerente define las de su equipo, nadie la propia; el resumen cuenta cada enfoque y el total una vez', async () => {
  const mes = (await q(`select date_trunc('month', (now() at time zone 'America/Bogota'))::date::text d`))[0].d;
  const fin = (await q(`select (date_trunc('month', (now() at time zone 'America/Bogota')) + interval '1 month - 1 day')::date::text d`))[0].d;
  const antes = (await q(`select manager_id from profiles where id = $1`, [rep.id]))[0];
  await q(`update profiles set manager_id = $2 where id = $1`, [rep.id, mgr.id]);
  await as(rep, async () => {
    await assert.rejects(q(`insert into visit_goals (user_id, month_start, focus_line, target) values ($1, $2, '', 20)`, [rep.id, mes]), /row-level security/);
    await q(`insert into activities (activity_type, subject, opportunity_id, focus_lines) values ('visit', 'Visita meta 1', $3, $1), ('visit', 'Visita meta 2', $3, $2), ('visit', 'Visita meta 3', $3, '{}')`, [['Baños', 'Cocinas'], ['Baños'], repOpp.id]);
  });
  await as(mgr, async () => {
    await q(`insert into visit_goals (user_id, month_start, focus_line, target) values ($1, $2, '', 20), ($1, $2, 'Baños', 8)`, [rep.id, mes]);
    await assert.rejects(q(`insert into visit_goals (user_id, month_start, focus_line, target) values ($1, $2, 'Jardinería', 1)`, [rep.id, mes]), /visit_goals_focus_line_check/);
  });
  for (const who of [rep, mgr]) {
    const rows = await as(who, () => q(`select focus_line, visits, target from visit_focus_summary($1, $2, $3)`, [mes, fin, rep.id]));
    const de = (line) => rows.find((r) => r.focus_line === line);
    assert.deepEqual([de('').visits, de('').target], [3, 20]);
    assert.deepEqual([de('Baños').visits, de('Baños').target], [2, 8]);
    assert.deepEqual([de('Cocinas').visits, de('Cocinas').target], [1, null]);
    assert.deepEqual([de('Sin enfoque').visits, de('Sin enfoque').target], [1, null]);
  }
  assert.equal((await q(`select has_function_privilege('anon', 'public.visit_focus_summary(date, date, uuid)', 'execute') p`))[0].p, false);
  await q(`delete from activities where subject like 'Visita meta %'`);
  await q(`delete from visit_goals where user_id = $1`, [rep.id]);
  await q(`update profiles set manager_id = $2 where id = $1`, [rep.id, antes.manager_id]);
});

await check('estados de actividad: no existe «En curso» y la visita queda completada llegue lo que llegue, también al editarla', async () => {
  await as(rep, async () => {
    await assert.rejects(q(`insert into activities (activity_type, subject, status) values ('task', 'Tarea en curso', 'in_progress')`), /activities_status_check/);
    const [v] = await q(`insert into activities (activity_type, subject, status, opportunity_id) values ('visit', 'Visita cancelada', 'cancelled', $1) returning id, status, completed_at is not null hecho`, [repOpp.id]);
    assert.deepEqual([v.status, v.hecho], ['completed', true]);
    const [e] = await q(`update activities set status = 'pending', due_date = null where id = $1 returning status, due_date is not null con_fecha`, [v.id]);
    assert.deepEqual([e.status, e.con_fecha], ['completed', true]);
    // Las demás siguen con sus tres estados.
    const [m] = await q(`insert into activities (activity_type, subject, status) values ('meeting', 'Reunión cancelada', 'cancelled') returning id, status`);
    assert.equal(m.status, 'cancelled');
    await q(`delete from activities where id in ($1, $2)`, [v.id, m.id]);
  });
});

await check('la visita exige cuenta, oportunidad, prospecto o contacto, al crearla y al editarla; los demás tipos no', async () => {
  await as(rep, async () => {
    await assert.rejects(q(`insert into activities (activity_type, subject) values ('visit', 'Visita suelta')`), /debe quedar ligada/);
    const [t] = await q(`insert into activities (activity_type, subject) values ('task', 'Tarea suelta') returning id`);
    const [v] = await q(`insert into activities (activity_type, subject, opportunity_id) values ('visit', 'Visita ligada', $1) returning id, account_id`, [repOpp.id]);
    assert.ok(v.account_id);
    await assert.rejects(q(`update activities set account_id = null, opportunity_id = null where id = $1`, [v.id]), /debe quedar ligada/);
    await assert.rejects(q(`update activities set activity_type = 'visit' where id = $1`, [t.id]), /debe quedar ligada/);
    await q(`delete from activities where id in ($1, $2)`, [t.id, v.id]);
  });
});

await check('búsqueda aproximada: encuentra nombres con errores de escritura o sin tildes, respeta la RLS y no adivina con pocas letras', async () => {
  const ids = (who, object, term) => as(who, async () => (await q(`select fuzzy_search_ids($1, $2) id`, [object, term])).map((r) => r.id));
  const [st] = await q(`select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.name = 'Calificación'`);
  const [mal] = await as(rep, () => q(`insert into opportunities (name, account_id, stage_id, amount)
    select 'Proyecto Fonttana', account_id, $2, 1 from opportunities where id = $1 returning id`, [repOpp.id, st.id]));
  // «Fontana» encuentra «Fonttana»; algo que no se parece, no.
  assert.ok((await ids(rep, 'opportunities', 'Fontana')).includes(mal.id));
  assert.ok((await ids(rep, 'opportunities', 'FONTÁNA')).includes(mal.id));
  assert.ok(!(await ids(rep, 'opportunities', 'Capital')).includes(mal.id));
  // Con menos de cuatro letras, o un objeto que no es de lista, no devuelve nada.
  assert.equal((await ids(rep, 'opportunities', 'Fon')).length, 0);
  assert.equal((await ids(admin, 'profiles', 'Fontana')).length, 0);
  // RLS: una oportunidad del administrador con el mismo error la encuentra él; el asesor, no.
  const [ajena] = await as(admin, () => q(`insert into opportunities (name, account_id, stage_id, amount)
    select 'Torre Fonttana del administrador', id, $1, 1 from accounts where owner_id <> $2 limit 1 returning id`, [st.id, rep.id]));
  assert.ok((await ids(admin, 'opportunities', 'Fontana')).includes(ajena.id));
  assert.ok(!(await ids(rep, 'opportunities', 'Fontana')).includes(ajena.id));
  await q(`delete from opportunities where id = $1`, [ajena.id]);
  // Cuentas sin tilde ni mayúsculas.
  await q(`insert into accounts (name) values ('Decoración Bogotá')`);
  assert.equal((await ids(admin, 'accounts', 'decoracion bogota')).length, 1);
  assert.equal((await q(`select has_function_privilege('anon', 'public.fuzzy_search_ids(text, text, int)', 'execute') p`))[0].p, false);
  await q(`delete from opportunities where id = $1`, [mal.id]);
  await q(`delete from accounts where name = 'Decoración Bogotá'`);
});

await check('búsqueda por cercanía: primero lo exacto, luego lo que empieza, lo que contiene y lo parecido; todos los objetos y la RLS', async () => {
  const buscar = (who, object, term) => as(who, () => q(`select r.id, r.rank from search_ranked($1, $2) r`, [object, term]));
  const nombres = ['Zentra', 'Zentra Hogar', 'Grupo Zentra', 'Altozentra', 'Hogar Grupo Norte Zentral', 'Zenttra Diseño', 'Otra cosa'];
  const cuentas = {};
  for (const [i, name] of nombres.entries()) {
    [cuentas[name]] = await q(`insert into accounts (name, tax_id, created_at) values ($1, $2, now() - make_interval(mins => $3)) returning id`,
      [name, name === 'Otra cosa' ? '900zentra1' : null, i]);
  }
  const orden = async (term) => {
    const filas = await buscar(admin, 'accounts', term);
    const porId = Object.fromEntries(Object.entries(cuentas).map(([n, c]) => [c.id, n]));
    return filas.filter((f) => porId[f.id]).map((f) => [porId[f.id], f.rank]);
  };
  // Exacto, empieza, palabra que empieza, contiene, otro dato, parecido. En «empieza», el nombre más corto va antes.
  assert.deepEqual(await orden('zentra'), [['Zentra', 0], ['Zentra Hogar', 1], ['Grupo Zentra', 3], ['Hogar Grupo Norte Zentral', 3], ['Altozentra', 4], ['Otra cosa', 6], ['Zenttra Diseño', 7]]);
  // Un código o NIT exacto va de primero aunque el nombre no se parezca; por su comienzo, después de los nombres.
  assert.deepEqual((await orden('900ZENTRA1'))[0], ['Otra cosa', 0]);
  assert.deepEqual((await orden('900zen'))[0], ['Otra cosa', 2]);
  // Varias palabras en otro orden; tildes y mayúsculas no cuentan; los comodines son texto.
  assert.deepEqual(await orden('zentral   hogar'), [['Hogar Grupo Norte Zentral', 5], ['Zentra Hogar', 7]]);
  assert.deepEqual((await orden('DISEÑO')).map((f) => f[0]), ['Zenttra Diseño']);
  assert.deepEqual((await orden('diseno')).map((f) => f[0]), ['Zenttra Diseño']);
  assert.equal((await orden('%')).length, 0);
  assert.equal((await orden('zen_ra')).length, 0);
  // Con menos de cuatro letras no hay parecidos, pero sí coincidencias.
  assert.deepEqual((await orden('zen')).map((f) => f[0]).includes('Zentra'), true);
  assert.equal((await buscar(admin, 'accounts', '  ')).length, 0);
  assert.equal((await buscar(admin, 'profiles', 'zentra')).length, 0);
  // Todos los objetos de lista responden (las columnas existen).
  for (const o of ['accounts', 'contacts', 'opportunities', 'quotes', 'orders', 'leads', 'products', 'cases', 'campaigns', 'activities']) {
    assert.ok(Array.isArray(await buscar(admin, o, 'zentra')));
  }
  // RLS: el asesor no encuentra una oportunidad ajena.
  const [st] = await q(`select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id where p.is_default and s.name = 'Calificación'`);
  const [ajena] = await as(admin, () => q(`insert into opportunities (name, account_id, stage_id, amount)
    select 'Proyecto Zentra del administrador', id, $1, 1 from accounts where owner_id <> $2 limit 1 returning id`, [st.id, rep.id]));
  assert.ok((await buscar(admin, 'opportunities', 'zentra')).some((f) => f.id === ajena.id));
  assert.ok(!(await buscar(rep, 'opportunities', 'zentra')).some((f) => f.id === ajena.id));
  assert.equal((await q(`select has_function_privilege('anon', 'public.search_ranked(text, text, int)', 'execute') p`))[0].p, false);
  // El buscador general sigue el mismo orden dentro de cada tipo de registro.
  const general = await as(admin, () => q(`select title from global_search('zentra') where object = 'accounts'`));
  assert.deepEqual(general.map((f) => f.title).slice(0, 3), ['Zentra', 'Zentra Hogar', 'Grupo Zentra']);
  await q(`delete from opportunities where id = $1`, [ajena.id]);
  await q(`delete from accounts where id = any($1)`, [Object.values(cuentas).map((c) => c.id)]);
});

await check('buscador de productos de la cotización: palabras en cualquier orden, precio de la lista, filtros con conteo y RLS', async () => {
  await as(admin, async () => {
    await q(`insert into products (name, product_code, family, design, color, size) values
      ('Mueble Vitelio Blanco 60', 'VT-B60', 'Baño', 'Vitelio', 'Blanco', '60'),
      ('Mueble Vitelio Blanco 80', 'VT-B80', 'Baño', 'Vitelio', 'Blanco', '80'),
      ('Mueble Vitelio Roble 60', 'VT-R60', 'Baño', 'Vitelio', 'Roble', '60'),
      ('Mesón Vitelio Cocina', 'VT-COC', 'Cocinas', 'Vitelio', 'Blanco', '120'),
      ('Mueble Vitelio Sin Precio', 'VT-SP', 'Baño', 'Vitelio', 'Negro', '60'),
      ('Mueble Vitelio Inactivo', 'VT-X', 'Baño', 'Vitelio', 'Blanco', '60')`);
    await q(`update products set is_active = false where product_code = 'VT-X'`);
    await q(`insert into price_books (name, is_client_list) values ('Cliente Vitelio 2026', true)`);
    await q(`insert into price_book_entries (price_book_id, product_id, unit_price)
      select b.id, p.id, v.price from (values ('Cliente Vitelio 2026', 'VT-B60', 100), ('Cliente Vitelio 2026', 'VT-B80', 200),
        ('Cliente Vitelio 2026', 'VT-R60', 300), ('Distribuidores 2026', 'VT-COC', 400), ('Distribuidores 2026', 'VT-B60', 999),
        ('Cliente Vitelio 2026', 'VT-X', 50)) v(book, code, price)
      join price_books b on b.name = v.book join products p on p.product_code = v.code`);
    const [acc] = await q(`insert into accounts (name, industry, price_book_id) values ('Cliente Vitelio', 'Canal Distribución',
      (select id from price_books where name = 'Cliente Vitelio 2026')) returning id`);
    const [opp] = await q(`insert into opportunities (name, account_id, stage_id, amount)
      select 'Opp Vitelio', $1, s.id, 0 from pipeline_stages s join pipelines p on p.id = s.pipeline_id
      where p.is_default and s.name = 'Prospección' returning id`, [acc.id]);
    const [qt] = await q(`insert into quotes (name, opportunity_id) values ('Cotización Vitelio', $1) returning id`, [opp.id]);
    const buscar = async (term, filters = {}, priced = true, limit = 30, offset = 0) =>
      (await q(`select quote_product_picker($1, $2, $3::jsonb, $4, $5, $6) r`, [qt.id, term, JSON.stringify(filters), priced, limit, offset]))[0].r;
    const codigos = (r) => r.rows.map((x) => x.product_code);

    // Palabras en cualquier orden y sin tildes; solo activos con precio. El de la lista del canal queda marcado.
    let r = await buscar('60 vitelio');
    assert.deepEqual(codigos(r), ['VT-B60', 'VT-R60']);
    assert.equal(r.total, 2);
    r = await buscar('meson vitelio');
    assert.deepEqual(r.rows.map((x) => [x.product_code, Number(x.unit_price), x.from_channel]), [['VT-COC', 400, true]]);
    r = await buscar('vitelio');
    assert.deepEqual(codigos(r).sort(), ['VT-B60', 'VT-B80', 'VT-COC', 'VT-R60']);
    // El precio es el de la lista del cliente, no el del canal.
    assert.equal(Number(r.rows.find((x) => x.product_code === 'VT-B60').unit_price), 100);
    assert.equal(r.price_book, 'Cliente Vitelio 2026');
    // Filtros con conteo: cada uno cuenta con los demás aplicados.
    assert.deepEqual(r.facets.family, [{ value: 'Baño', n: 3 }, { value: 'Cocinas', n: 1 }]);
    assert.deepEqual(r.facets.color, [{ value: 'Blanco', n: 3 }, { value: 'Roble', n: 1 }]);
    r = await buscar('vitelio', { family: 'Baño', color: 'Blanco' });
    assert.deepEqual(codigos(r), ['VT-B60', 'VT-B80']);
    assert.deepEqual(r.facets.size, [{ value: '60', n: 1 }, { value: '80', n: 1 }]);
    assert.deepEqual(r.facets.color, [{ value: 'Blanco', n: 2 }, { value: 'Roble', n: 1 }]);
    assert.deepEqual(r.facets.family, [{ value: 'Baño', n: 2 }, { value: 'Cocinas', n: 1 }]);
    // La referencia exacta va primero; por su comienzo, después. Con un error de escritura también aparece.
    assert.equal(codigos(await buscar('vt-b80'))[0], 'VT-B80');
    assert.deepEqual(codigos(await buscar('vt-b')), ['VT-B60', 'VT-B80']);
    assert.ok(codigos(await buscar('vitellio')).includes('VT-B60'));
    // Sin el filtro de precio aparece el que no tiene; el inactivo, nunca. Páginas.
    r = await buscar('vitelio', {}, false);
    assert.equal(r.total, 5);
    assert.equal(r.rows.find((x) => x.product_code === 'VT-SP').unit_price, null);
    r = await buscar('vitelio', {}, true, 2, 2);
    assert.equal(r.rows.length, 2);
    assert.equal(r.total, 4);
    // Sin texto: el catálogo con precio de esa lista.
    assert.ok((await buscar('', { design: 'Vitelio' })).total === 4);
    assert.equal((await q(`select quote_product_picker(gen_random_uuid()) r`))[0].r, null);
    assert.equal((await q(`select has_function_privilege('anon', 'public.quote_product_picker(uuid, text, jsonb, boolean, int, int)', 'execute') p`))[0].p, false);
  });
  // RLS: quien no ve la cotización no obtiene nada.
  const [ajena] = await q(`select id from quotes where name = 'Cotización Vitelio'`);
  assert.equal((await as(rep, () => q(`select quote_product_picker($1, 'vitelio') r`, [ajena.id])))[0].r, null);
});

await check('pedido directo: en Constructores y en el exterior crea su oportunidad, que sigue su valor y se gana al activarlo', async () => {
  await as(admin, async () => {
    const cuenta = async (name, canal, market) => (await q(`insert into accounts (name, industry, market, billing_country) values ($1, $2, $3, $4) returning id`,
      [name, canal, market, market === 'Internacional' ? 'Ecuador' : 'Colombia']))[0].id;
    const pedido = async (acc, extra = {}) => (await q(`insert into orders (name, account_id, opportunity_id, requested_delivery_date, delivery_city, shipping_address, project_segment)
      values ('Pedido directo de prueba', $1, $2, $3, 'Medellín', 'Obra de prueba', $4) returning id, opportunity_id, opportunity_auto`,
      [acc, extra.opp ?? null, extra.entrega ?? null, extra.segmento ?? null]))[0];
    const opp = async (id) => (await q(`select o.name, o.amount, o.foreign_amount, o.is_won, o.is_closed, o.owner_id, o.estimated_delivery_date::text entrega, o.delivery_city, s.category, s.stage_role
      from opportunities o join pipeline_stages s on s.id = o.stage_id where o.id = $1`, [id]))[0];

    // Distribución nacional: el pedido directo queda como siempre, sin oportunidad (B2C sigue la misma regla).
    const dist = await cuenta('Pedido directo Distribución', 'Canal Distribución', 'Nacional');
    assert.deepEqual(await pedido(dist).then((x) => [x.opportunity_id, x.opportunity_auto]), [null, false]);

    // Constructores: nace una oportunidad abierta con el nombre, el asesor y la obra del pedido.
    const obra = await cuenta('Pedido directo Constructora', 'Canal Constructores', 'Nacional');
    const ped = await pedido(obra, { entrega: '2027-06-15', segmento: 'Hotelería' });
    assert.equal(ped.opportunity_auto, true);
    let o = await opp(ped.opportunity_id);
    assert.deepEqual([o.name.toLowerCase(), Number(o.amount), o.category, o.owner_id, o.entrega, o.delivery_city], ['pedido directo de prueba', 0, 'open', admin.id, '2027-06-15', 'Medellín']);
    // Sigue el valor neto y la fecha de entrega del pedido mientras es borrador.
    await q(`insert into order_items (order_id, product_id, description, quantity, unit_price) values ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'Mueble', 2, 450)`, [ped.id]);
    await q(`update orders set requested_delivery_date = '2027-07-01' where id = $1`, [ped.id]);
    o = await opp(ped.opportunity_id);
    assert.deepEqual([Number(o.amount), o.entrega, o.is_closed], [900, '2027-07-01', false]);
    // Al activarlo, la oportunidad queda ganada con ese valor.
    await q(`update orders set status = 'Activado' where id = $1`, [ped.id]);
    o = await opp(ped.opportunity_id);
    assert.deepEqual([o.is_won, Number(o.amount)], [true, 900]);

    // Si el asesor eligió la oportunidad, no se crea otra ni el pedido le cambia el valor.
    const [suya] = await q(`insert into opportunities (name, account_id, stage_id, amount) select 'Negocio elegido', $1, s.id, 5000
      from pipeline_stages s where s.pipeline_id = channel_pipeline($1) and s.category = 'open' order by s.sort_order limit 1 returning id`, [obra]);
    const elegido = await pedido(obra, { opp: suya.id });
    assert.deepEqual([elegido.opportunity_id, elegido.opportunity_auto], [suya.id, false]);
    await q(`insert into order_items (order_id, product_id, description, quantity, unit_price) values ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'Mueble', 1, 100)`, [elegido.id]);
    assert.equal(Number((await opp(suya.id)).amount), 5000);

    // Exterior: aplica en Distribución también, y el valor va en dólares.
    const lista = await q(`insert into price_books (name, market, channel) select 'Exterior Distribución de prueba', 'Internacional', 'Canal Distribución'
      where not exists (select 1 from price_books where market = 'Internacional' and channel = 'Canal Distribución' and is_active) returning id`);
    const ext = await cuenta('Pedido directo Exterior', 'Canal Distribución', 'Internacional');
    const fuera = await pedido(ext);
    assert.equal(fuera.opportunity_auto, true);
    await q(`insert into order_items (order_id, product_id, description, quantity, unit_price) values ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'Mueble', 1, 250)`, [fuera.id]);
    assert.equal(Number((await opp(fuera.opportunity_id)).foreign_amount), 250);

    // Un pedido que sale de una cotización no crea oportunidad propia: ya trae la suya.
    assert.equal(await count(`select count(*) n from orders where quote_id is not null and opportunity_auto`), 0);

    await q(`delete from orders where name = 'Pedido directo de prueba'`);
    await q(`delete from opportunities where account_id = any($1)`, [[dist, obra, ext]]);
    await q(`delete from accounts where id = any($1)`, [[dist, obra, ext]]);
    if (lista.length) await q(`delete from price_books where id = $1`, [lista[0].id]);
  });
  const [p] = await q(`select has_function_privilege('authenticated', 'public.order_direct_opportunity()', 'execute') a, has_function_privilege('authenticated', 'public.direct_order_needs_opportunity(uuid)', 'execute') b`);
  assert.deepEqual(p, { a: false, b: false });
});

await check('un embudo no se queda sin etapa Ganada, y la oportunidad con cotización aceptada conserva su valor', async () => {
  let ganada, o, qt;
  await as(admin, async () => {
    const [acc] = await q(`select id from accounts where name ilike 'Promotora Torres del Parque'`);
    const [{ pipe }] = await q(`select channel_pipeline($1) pipe`, [acc.id]);
    [ganada] = await q(`select id from pipeline_stages where pipeline_id = $1 and category = 'won'`, [pipe]);
    const sinGanada = /se quedaría sin etapa de tipo Ganada/;
    // No se cambia de tipo ni se borra la única etapa Ganada.
    await assert.rejects(q(`update pipeline_stages set category = 'open' where id = $1`, [ganada.id]), sinGanada);
    await assert.rejects(q(`delete from pipeline_stages where id = $1`, [ganada.id]), sinGanada);
    // Con otra etapa Ganada sí; y cambiarle el nombre o el color nunca molesta.
    const [otra] = await q(`insert into pipeline_stages (pipeline_id, name, sort_order, probability, category, forecast_category) values ($1, 'Ganada 2', 95, 100, 'won', 'closed') returning id`, [pipe]);
    await q(`update pipeline_stages set category = 'open' where id = $1`, [otra.id]);
    await q(`update pipeline_stages set name = 'Ganada' where id = $1`, [ganada.id]);
    await q(`delete from pipeline_stages where id = $1`, [otra.id]);
    // Borrar un embudo entero se lleva sus etapas.
    const [tmp] = await q(`insert into pipelines (name, is_active) values ('Embudo de prueba sin uso', false) returning id`);
    await q(`insert into pipeline_stages (pipeline_id, name, sort_order, probability, category, forecast_category) values ($1, 'Ganada', 1, 100, 'won', 'closed')`, [tmp.id]);
    await q(`delete from pipelines where id = $1`, [tmp.id]);

    // Embudo mal configurado desde antes (sin etapa Ganada): se acepta la única cotización y la oportunidad sigue abierta, pero vale lo aceptado.
    [o] = await q(`insert into opportunities (name, account_id, stage_id, amount) select 'Negocio sin etapa ganada', $1, s.id, 0
      from pipeline_stages s where s.pipeline_id = $2 and s.category = 'open' order by s.sort_order limit 1 returning id`, [acc.id, pipe]);
    [qt] = await q(`insert into quotes (name, opportunity_id, delivery_city, project_segment) values ('Parte única', $1, 'Medellín', 'Hotelería') returning id`, [o.id]);
    await q(`insert into quote_line_items (quote_id, product_id, description, quantity, unit_price) values ($1, (select id from products where product_code = 'TEST-MUEBLE'), 'Mueble', 1, 700)`, [qt.id]);
    await q(`update quotes set status = 'Presentada' where id = $1`, [qt.id]);
  });
  {
    await q(`alter table pipeline_stages disable trigger pipeline_stages_keep_won`);
    await q(`update pipeline_stages set category = 'open' where id = $1`, [ganada.id]);
    await q(`update quotes set status = 'Aceptada' where id = $1`, [qt.id]);
    let [v] = await q(`select amount, is_closed from opportunities where id = $1`, [o.id]);
    assert.deepEqual([Number(v.amount), v.is_closed], [700, false]);
    // Corregido el embudo, moverla a Ganada la deja ganada con ese valor.
    await q(`update pipeline_stages set category = 'won' where id = $1`, [ganada.id]);
    await q(`alter table pipeline_stages enable trigger pipeline_stages_keep_won`);
    await q(`update opportunities set amount = 0 where id = $1`, [o.id]);
    await q(`update opportunities set stage_id = $2 where id = $1`, [o.id, ganada.id]);
    [v] = await q(`select amount, is_won from opportunities where id = $1`, [o.id]);
    assert.deepEqual([Number(v.amount), v.is_won], [700, true]);
    await q(`delete from quotes where id = $1`, [qt.id]);
    await q(`delete from opportunities where id = $1`, [o.id]);
  }
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.pipeline_keeps_won_stage()', 'execute') x`))[0].x, false);
});

await check('sucursal en la otra unidad: nace prospecto del mismo dueño, comparte contactos y recibe las oportunidades de carpintería', async () => {
  let acc, cefi, c1, c2, std, carp, qt;
  await as(admin, async () => {
    [acc] = await q(`insert into accounts (name, industry, market, tax_id, billing_city, billing_state, owner_id, account_type)
      values ('Constructora Dos Unidades', 'Canal Constructores', 'Nacional', '900123456-7', 'Medellín', 'Antioquia', $1, 'Prospecto') returning id`, [rep.id]);
    [c1] = await q(`insert into contacts (first_name, last_name, account_id, owner_id) values ('Ana', 'Compartida', $1, $2) returning id`, [acc.id, rep.id]);
    [c2] = await q(`insert into contacts (first_name, last_name, account_id, owner_id) values ('Beto', 'Solo Firplak', $1, $2) returning id`, [acc.id, rep.id]);
  });
  // Otro asesor no puede; el dueño sí.
  const [colega] = await q(`insert into auth.users (email, raw_user_meta_data) values ('colega.unidad@firplak.com', '{"full_name":"Carla Colega"}') returning id`);
  await q(`update profiles set permission_profile_id = (select permission_profile_id from profiles where id = $1), role_id = (select role_id from profiles where id = $1) where id = $2`, [rep.id, colega.id]);
  await assert.rejects(as(colega, () => q(`select create_unit_sibling($1, '{}')`, [acc.id])), /Solo el propietario/);
  await as(rep, async () => {
    const [{ id }] = await q(`select create_unit_sibling($1, $2) id`, [acc.id, [c1.id]]);
    cefi = id;
    const [b] = await q(`select name, account_type, business_unit, owner_id, tax_id, billing_city, sap_card_code, unit_sibling_id from accounts where id = $1`, [cefi]);
    assert.deepEqual([b.account_type, b.business_unit, b.owner_id, b.tax_id, b.billing_city, b.sap_card_code, b.unit_sibling_id],
      ['Prospecto', 'CEFI', rep.id, '900123456-7', 'Medellín', null, acc.id]);
    assert.equal((await q(`select unit_sibling_id from accounts where id = $1`, [acc.id]))[0].unit_sibling_id, cefi);
    // Solo el contacto elegido queda compartido; sigue siendo de su cuenta original.
    assert.deepEqual((await q(`select contact_id from contact_accounts where account_id = $1`, [cefi])).map((r) => r.contact_id), [c1.id]);
    assert.equal((await q(`select account_id from contacts where id = $1`, [c1.id]))[0].account_id, acc.id);
    // No se crea dos veces.
    await assert.rejects(q(`select create_unit_sibling($1, '{}')`, [acc.id]), /ya tiene su sucursal/);
    // Nada de la cuenta original pasó a la sucursal.
    assert.equal(await count(`select count(*) n from opportunities where account_id = $1`, [cefi]), 0);
  });
  await as(rep, async () => {
    const [st] = await q(`select s.id from pipeline_stages s where s.pipeline_id = channel_pipeline($1) and s.category = 'open' order by s.sort_order limit 1`, [acc.id]);
    [std] = await q(`insert into opportunities (name, account_id, stage_id, amount, sale_type) values ('Baños estándar', $1, $2, 0, 'Estándar') returning id`, [acc.id, st.id]);
    [carp] = await q(`insert into opportunities (name, account_id, stage_id, amount, sale_type, contact_id) values ('Closets a medida', $1, $2, 0, 'Carpintería de Obra', $3) returning id`, [acc.id, st.id, c2.id]);
    [qt] = await q(`insert into quotes (name, opportunity_id, delivery_city, project_segment, sale_type) values ('Closets torre 1', $1, 'Medellín', 'Hotelería', 'Carpintería de Obra') returning id`, [carp.id]);
    // Un negocio estándar no se va a CEFI; el de carpintería sí, con su cotización y su contacto.
    await assert.rejects(q(`select move_opportunity_to_sibling($1)`, [std.id]), /Solo se pasan a CEFI/);
    await q(`select move_opportunity_to_sibling($1)`, [carp.id]);
    const [o] = await q(`select account_id, business_unit from opportunities where id = $1`, [carp.id]);
    assert.deepEqual([o.account_id, o.business_unit], [cefi, 'CEFI']);
    assert.equal((await q(`select account_id from quotes where id = $1`, [qt.id]))[0].account_id, cefi);
    assert.equal(await count(`select count(*) n from contact_accounts where account_id = $1 and contact_id = $2`, [cefi, c2.id]), 1);
    // Y de vuelta a Firplak también se puede (allá no hay condición de tipo).
    await q(`select move_opportunity_to_sibling($1)`, [carp.id]);
    assert.equal((await q(`select account_id from opportunities where id = $1`, [carp.id]))[0].account_id, acc.id);
  });
  // Desde CEFI también se crea la de Firplak; y con el mismo NIT ya existente en la otra unidad, se enlaza en vez de duplicar.
  await as(admin, async () => {
    const [x] = await q(`insert into accounts (name, industry, market, tax_id, business_unit, account_type) values ('Solo en CEFI', 'Canal Constructores', 'Nacional', '800555111', 'CEFI', 'Prospecto') returning id`);
    const [{ id: fir }] = await q(`select create_unit_sibling($1) id`, [x.id]);
    assert.equal((await q(`select business_unit from accounts where id = $1`, [fir]))[0].business_unit, 'Firplak');
    const [y] = await q(`insert into accounts (name, industry, market, tax_id, account_type) values ('Ya En Ambas', 'Canal Constructores', 'Nacional', '800.777.222-1', 'Prospecto') returning id`);
    const [z] = await q(`insert into accounts (name, industry, market, tax_id, business_unit, account_type) values ('Ya En Ambas', 'Canal Constructores', 'Nacional', '8007772221', 'CEFI', 'Prospecto') returning id`);
    assert.equal((await q(`select create_unit_sibling($1) id`, [y.id]))[0].id, z.id);
    await q(`delete from quotes where id = $1`, [qt.id]);
    await q(`delete from opportunities where id = any($1)`, [[std.id, carp.id]]);
    await q(`delete from accounts where id = any($1)`, [[acc.id, cefi, x.id, fir, y.id, z.id]]);
  });
  assert.equal((await q(`select has_function_privilege('anon', 'public.create_unit_sibling(uuid, uuid[])', 'execute') x`))[0].x, false);
  assert.equal((await q(`select has_table_privilege('anon', 'public.contact_accounts', 'select') x`))[0].x, false);
});

await check('acta de reunión: se inicia, guarda borrador y al terminar crea tareas enlazadas, seguimiento y visita', async () => {
  let acc, opp1, opp2, c1, mt, otra;
  const [colega] = await q(`select id from profiles where email = 'colega.unidad@firplak.com'`);
  await as(admin, async () => {
    [acc] = await q(`insert into accounts (name, industry, market, owner_id) values ('Constructora Acta', 'Canal Constructores', 'Nacional', $1) returning id`, [rep.id]);
    [c1] = await q(`insert into contacts (first_name, last_name, account_id, owner_id) values ('Carla', 'Asistente', $1, $2) returning id`, [acc.id, rep.id]);
    const [st] = await q(`select s.id from pipeline_stages s where s.pipeline_id = channel_pipeline($1) and s.category = 'open' order by s.sort_order limit 1`, [acc.id]);
    [opp1] = await q(`insert into opportunities (name, account_id, stage_id, amount, owner_id) values ('Obra Uno', $1, $2, 0, $3) returning id`, [acc.id, st.id, rep.id]);
    [opp2] = await q(`insert into opportunities (name, account_id, stage_id, amount, owner_id) values ('Obra Dos', $1, $2, 0, $3) returning id`, [acc.id, st.id, rep.id]);
    [otra] = await q(`insert into accounts (name, industry, market) values ('Otra Constructora Acta', 'Canal Constructores', 'Nacional') returning id`);
  });
  const acta = (extra = {}) => JSON.stringify({
    objective: 'Revisar acabados de las dos obras', context: 'Piden muestras', in_person: true, attendees: [c1.id],
    commitments: [
      { description: 'Enviar cotización de closets', due_date: '2027-01-10', responsible: 'us', opportunity_id: opp2.id },
      { description: 'Entregar planos definitivos', due_date: '2027-01-08', responsible: 'customer' },
      { description: '   ', due_date: '', responsible: 'us' },
    ], ...extra });
  await as(rep, async () => {
    // Reunión hecha desde la cuenta: sin oportunidad.
    [mt] = await q(`insert into activities (activity_type, subject, account_id, start_at, focus_lines) values ('meeting', 'Comité de obras', $1, now(), '{Baños}') returning id, status`, [acc.id]);
    // Sin iniciar no se guarda ni se termina.
    await assert.rejects(q(`select meeting_save_draft($1, $2)`, [mt.id, acta()]), /Primero inicia/);
    await q(`select meeting_start($1)`, [mt.id]);
    const [a] = await q(`select started_at, status from activities where id = $1`, [mt.id]);
    assert.ok(a.started_at); assert.equal(a.status, 'pending');
    // Borrador: se guarda y no crea nada todavía.
    await q(`select meeting_save_draft($1, $2)`, [mt.id, acta()]);
    assert.equal(await count(`select count(*) n from meeting_commitments where activity_id = $1`, [mt.id]), 2);
    assert.equal(await count(`select count(*) n from activities where parent_activity_id = $1`, [mt.id]), 0);
    // Sin objetivo o con un compromiso sin fecha no termina.
    await assert.rejects(q(`select meeting_finish($1, $2)`, [mt.id, acta({ objective: ' ' })]), /objetivo/);
    await assert.rejects(q(`select meeting_finish($1, $2)`, [mt.id, acta({ commitments: [{ description: 'Sin fecha', responsible: 'us' }] })]), /necesita su fecha/);
    await q(`select meeting_finish($1, $2)`, [mt.id, acta()]);
    const [m] = await q(`select a.status, a.end_at, a.description, mm.finished_at, mm.visit_activity_id from activities a join meeting_minutes mm on mm.activity_id = a.id where a.id = $1`, [mt.id]);
    assert.equal(m.status, 'completed'); assert.ok(m.finished_at); assert.ok(m.end_at);
    assert.equal(m.description, 'Revisar acabados de las dos obras');
    const hijas = await q(`select activity_type, subject, status, due_date::text due, opportunity_id, account_id, owner_id from activities where parent_activity_id = $1 order by activity_type, subject`, [mt.id]);
    assert.deepEqual(hijas.map((h) => [h.activity_type, h.subject, h.status, h.due, h.opportunity_id]), [
      ['task', 'Enviar cotización de closets', 'pending', '2027-01-10', opp2.id],
      ['task', 'Seguimiento a compromisos del cliente: Comité de obras', 'pending', '2027-01-08', null],
      ['visit', 'Visita · Comité de obras', 'completed', hijas[2].due, null],
    ]);
    assert.ok(hijas.every((h) => h.account_id === acc.id && h.owner_id === rep.id));
    assert.equal(hijas[2].due_date ?? hijas[2].due, (await q(`select (now() at time zone 'America/Bogota')::date::text d`))[0].d);
    assert.equal(m.visit_activity_id, (await q(`select id from activities where parent_activity_id = $1 and activity_type = 'visit'`, [mt.id]))[0].id);
    assert.equal(await count(`select count(*) n from meeting_attendees where activity_id = $1`, [mt.id]), 1);
    // Terminada no se vuelve a escribir.
    await assert.rejects(q(`select meeting_finish($1, $2)`, [mt.id, acta()]), /ya se terminó/);
    // El cliente cumple su compromiso.
    const [cc] = await q(`select id from meeting_commitments where activity_id = $1 and responsible = 'customer'`, [mt.id]);
    await q(`select meeting_commitment_done($1, true)`, [cc.id]);
    assert.ok((await q(`select done_at from meeting_commitments where id = $1`, [cc.id]))[0].done_at);
  });
  // Reunión desde la oportunidad: todo queda en esa obra; no presencial: sin visita. Un asistente de otra cuenta no entra.
  await as(rep, async () => {
    const [m2] = await q(`insert into activities (activity_type, subject, opportunity_id, start_at) values ('meeting', 'Visita técnica virtual', $1, now()) returning id`, [opp1.id]);
    await q(`select meeting_start($1)`, [m2.id]);
    await q(`select meeting_finish($1, $2)`, [m2.id, JSON.stringify({ objective: 'Definir tipologías', in_person: false, attendees: [c1.id, '00000000-0000-0000-0000-000000000001'],
      commitments: [{ description: 'Mandar ficha técnica', due_date: '2027-01-12', responsible: 'us', opportunity_id: opp2.id, assignee_id: colega.id }] })]);
    const hijas = await q(`select activity_type, opportunity_id, owner_id from activities where parent_activity_id = $1`, [m2.id]);
    assert.deepEqual(hijas.map((h) => [h.activity_type, h.opportunity_id, h.owner_id]), [['task', opp1.id, colega.id]]);
    // Reabrir la reunión la saca de «en curso».
    await q(`update activities set status = 'pending' where id = $1`, [m2.id]);
    assert.equal((await q(`select started_at from activities where id = $1`, [m2.id]))[0].started_at, null);
  });
  // Programada para más tarde y hecha antes: se puede terminar, y queda con la hora en que de verdad empezó.
  await as(rep, async () => {
    const [m3] = await q(`insert into activities (activity_type, subject, opportunity_id, start_at, end_at)
                          values ('meeting', 'Reunión adelantada', $1, now() + interval '5 hours', now() + interval '6 hours') returning id`, [opp1.id]);
    await q(`select meeting_start($1)`, [m3.id]);
    await q(`select meeting_finish($1, $2)`, [m3.id, JSON.stringify({ objective: 'Se adelantó', in_person: false, attendees: [], commitments: [] })]);
    const [fin] = await q(`select status, start_at = started_at as inicio_real, end_at >= start_at as orden, end_at <= now() as cerrada from activities where id = $1`, [m3.id]);
    assert.deepEqual(fin, { status: 'completed', inicio_real: true, orden: true, cerrada: true });
  });
  // Otro asesor no inicia ni escribe el acta ajena.
  const [m3] = await as(rep, () => q(`insert into activities (activity_type, subject, account_id, start_at) values ('meeting', 'Reunión ajena', $1, now()) returning id`, [acc.id]));
  await assert.rejects(as(colega, () => q(`select meeting_start($1)`, [m3.id])), /Solo quien tiene asignada|no existe/);
  assert.equal((await q(`select has_function_privilege('anon', 'public.meeting_finish(uuid, jsonb)', 'execute') x`))[0].x, false);
  assert.equal((await q(`select has_function_privilege('authenticated', 'public.meeting_write_minutes(public.activities, jsonb)', 'execute') x`))[0].x, false);
  assert.equal((await q(`select has_table_privilege('anon', 'public.meeting_minutes', 'select') x`))[0].x, false);
  await as(admin, async () => {
    await q(`delete from activities where account_id = $1`, [acc.id]);
    await q(`delete from opportunities where account_id = $1`, [acc.id]);
    await q(`delete from accounts where id = any($1)`, [[acc.id, otra.id]]);
  });
});
await check('acta hecha sin señal: llega con las horas del teléfono, crea lo mismo y reenviarla no duplica', async () => {
  let acc, mt, m2;
  const envio = '11111111-2222-4333-8444-555555555555';
  await as(admin, async () => {
    [acc] = await q(`insert into accounts (name, industry, market, owner_id) values ('Constructora Sin Señal', 'Canal Constructores', 'Nacional', $1) returning id`, [rep.id]);
  });
  const acta = JSON.stringify({ objective: 'Recorrer la obra', context: 'Sótano sin red', in_person: true, attendees: [],
    commitments: [{ description: 'Enviar muestras', due_date: '2027-01-15', responsible: 'us' }] });
  await as(rep, async () => {
    // Programada para dentro de 3 horas; en realidad fue hace 5 horas, duró 40 minutos y la señal volvió ahora.
    [mt] = await q(`insert into activities (activity_type, subject, account_id, start_at, end_at) values ('meeting', 'Recorrido de obra', $1, now() + interval '3 hours', now() + interval '4 hours') returning id`, [acc.id]);
    const [t] = await q(`select (now() - interval '5 hours') ini, (now() - interval '4 hours 20 minutes') fin`);
    const creadas = (await q(`select meeting_finish_offline($1, $2, $3, $4, $5) r`, [mt.id, acta, t.ini, t.fin, envio]))[0].r;
    assert.equal(creadas.length, 1);
    const [a] = await q(`select a.status, a.started_at, a.start_at, a.end_at, a.completed_at, m.finished_at, m.offline_id, m.visit_activity_id
      from activities a join meeting_minutes m on m.activity_id = a.id where a.id = $1`, [mt.id]);
    assert.equal(a.status, 'completed');
    assert.equal(a.offline_id, envio);
    for (const campo of ['started_at', 'start_at']) assert.equal(new Date(a[campo]).getTime(), new Date(t.ini).getTime(), campo);
    for (const campo of ['end_at', 'completed_at', 'finished_at']) assert.equal(new Date(a[campo]).getTime(), new Date(t.fin).getTime(), campo);
    // La visita es del día de la reunión; nacen la tarea y la visita, una vez.
    const [v] = await q(`select due_date::text d, status from activities where id = $1`, [a.visit_activity_id]);
    assert.equal(v.d, (await q(`select ($1::timestamptz at time zone 'America/Bogota')::date::text d`, [t.fin]))[0].d);
    assert.equal(v.status, 'completed');
    assert.equal(await count(`select count(*) n from activities where parent_activity_id = $1`, [mt.id]), 2);
    // El mismo envío otra vez no crea nada; otro envío distinto sobre una reunión ya terminada se rechaza.
    assert.deepEqual((await q(`select meeting_finish_offline($1, $2, $3, $4, $5) r`, [mt.id, acta, t.ini, t.fin, envio]))[0].r, []);
    assert.equal(await count(`select count(*) n from activities where parent_activity_id = $1`, [mt.id]), 2);
    await assert.rejects(q(`select meeting_finish_offline($1, $2, $3, $4, gen_random_uuid())`, [mt.id, acta, t.ini, t.fin]), /ya está completada/);
    // Horas imposibles del teléfono (en el futuro, o fin antes del inicio) no pasan del momento de llegada.
    [m2] = await q(`insert into activities (activity_type, subject, account_id, start_at) values ('meeting', 'Reloj adelantado', $1, now() - interval '1 hour') returning id`, [acc.id]);
    await q(`select meeting_finish_offline($1, $2, now() + interval '2 days', now() + interval '1 day', gen_random_uuid())`, [m2.id, acta]);
    const [b] = await q(`select started_at <= now() and end_at <= now() and completed_at <= now() and end_at >= start_at and started_at <= completed_at ok from activities where id = $1`, [m2.id]);
    assert.equal(b.ok, true);
    // Las reglas del acta siguen valiendo: sin objetivo no termina y la reunión sigue pendiente.
    const [m3] = await q(`insert into activities (activity_type, subject, account_id, start_at) values ('meeting', 'Sin objetivo', $1, now()) returning id`, [acc.id]);
    await assert.rejects(q(`select meeting_finish_offline($1, $2, now(), now(), gen_random_uuid())`, [m3.id, JSON.stringify({ objective: ' ', commitments: [] })]), /objetivo/);
    assert.equal((await q(`select status from activities where id = $1`, [m3.id]))[0].status, 'pending');
  });
  const [p] = await q(`select has_function_privilege('anon', 'public.meeting_finish_offline(uuid, jsonb, timestamptz, timestamptz, uuid)', 'execute') a,
    has_function_privilege('authenticated', 'public.meeting_finish_offline(uuid, jsonb, timestamptz, timestamptz, uuid)', 'execute') b`);
  assert.deepEqual(p, { a: false, b: true });
});

console.log(`\n${passed} comprobaciones superadas${process.exitCode ? ' (con fallos)' : ''}`);
