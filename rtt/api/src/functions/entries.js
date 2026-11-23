const { app } = require('@azure/functions');
const crypto = require('crypto');
const { sql, db, json, bad, secured, clean, isDate } = require('../shared');
const TASKS = require('../taskList');
const { gatesFor } = require('../gateList');

// Checks one submission's details (from the form, or from editing a saved submission).
// keep: what an edited submission already had, so an old gate or a since-hidden task can stay on it.
function readSubmission(b, user, keep = {}) {
  const tasks = Array.isArray(b.tasks) ? [...new Set(b.tasks.map(String))] : [];
  // Tasks the trainer marked the trainee proficient at on this submission (a subset of tasks)
  const prof = new Set(Array.isArray(b.proficient) ? b.proficient.map(String) : []);
  const gate = (clean(b.gate, 10) || '').toUpperCase(), flight = clean(b.flight, 10), tail = clean(b.tail, 12);
  const employeeId = clean(b.employeeId, 20);
  const err = error => ({ error });
  if (!isDate(b.date)) return err('Pick a date.');
  if (!employeeId) return err('Pick a trainee.');
  const live = TASKS[user.program].filter(t => !t.hidden);
  if (!live.some(t => t.phase === b.phase)) return err('Choose arrival, departure or push.');
  if (![1, 2].includes(Number(b.week))) return err('Choose week 1 or week 2.');
  if (!gate) return err('Enter the gate.');
  const gates = gatesFor(user.program, user.station);
  if (gates.length && !gates.some(g => g.code === gate) && gate !== keep.gate)
    return err(`${gate} isn’t on the gate list. Pick a gate from the list.`);
  if (!flight && !tail) return err('Enter the flight number or tail number.');
  if (!tasks.length) return err('Select at least one task.');
  const codes = new Set(live.map(t => t.code).concat(keep.tasks || []));
  if (tasks.some(t => !codes.has(t))) return err('One of the selected tasks is no longer on the list. Reload the page and try again.');
  if ([...prof].some(t => !tasks.includes(t))) return err('A task is marked proficient but isn’t selected. Select the task or untick Proficient.');
  return {
    date: b.date, employeeId, phase: b.phase, week: Number(b.week), gate,
    flight: flight && flight.toUpperCase().replace(/^AS/, ''), tail: tail && tail.toUpperCase(),
    notes: clean(b.notes, 500), tasks, prof,
    // Proficient at the gate itself (only where the station has a gate list)
    gateProf: !!b.gateProficient && gates.some(g => g.code === gate)
  };
}

// Saves one row per task. trainer/createdAt are kept from the original when a submission is edited.
async function insertRows(tx, user, group, v, trainer, createdAt) {
  for (const task of v.tasks) {
    await new sql.Request(tx)
      .input('g', sql.UniqueIdentifier, group).input('d', sql.Date, v.date)
      .input('e', sql.VarChar(20), v.employeeId).input('t', sql.VarChar(40), task)
      .input('p', sql.VarChar(4), v.phase).input('w', sql.TinyInt, v.week)
      .input('gate', sql.NVarChar(10), v.gate)
      .input('fl', sql.NVarChar(10), v.flight)
      .input('tail', sql.NVarChar(12), v.tail)
      .input('n', sql.NVarChar(500), v.notes)
      .input('pf', sql.Bit, v.prof.has(task) ? 1 : 0)
      .input('gpf', sql.Bit, v.gateProf ? 1 : 0)
      .input('te', sql.NVarChar(200), trainer.email).input('tn', sql.NVarChar(120), trainer.name)
      .input('ca', sql.DateTime2, createdAt || null)
      .query(`INSERT INTO ${user.t.log} (EntryGroupId, LogDate, EmployeeId, TaskCode, Phase, Week, Gate, Flight, Tail, Notes, Proficient, GateProficient, TrainerEmail, TrainerName, CreatedAt)
              VALUES (@g, @d, @e, @t, @p, @w, @gate, @fl, @tail, @n, @pf, @gpf, @te, @tn, COALESCE(@ca, SYSUTCDATETIME()))`);
  }
}

async function onStation(pool, user, id) {
  const r = await pool.request().input('id', sql.VarChar(20), id).input('st', sql.VarChar(5), user.station)
    .query(`SELECT 1 FROM ${user.t.emp} WHERE EmployeeId = @id AND Station = @st`);
  return r.recordset.length > 0;
}

app.http('entries', {
  methods: ['GET', 'POST'], authLevel: 'anonymous', route: 'entries',
  handler: secured(async (req, ctx, user) => {
    const pool = await db();

    if (req.method === 'GET') {
      const q = k => req.query.get(k) || '';
      const r = pool.request();
      const where = ['e.Station = @st'];
      r.input('st', sql.VarChar(5), user.station);
      // Finished (completed) trainees only show on the Completed page
      if (q('finished') === '1') where.push('e.Active = 0');
      else if (q('all') !== '1') where.push('e.Active = 1');
      if (q('mine') === '1') { where.push('t.TrainerEmail = @me'); r.input('me', sql.NVarChar(200), user.email); }
      if (q('trainer')) { where.push('t.TrainerName = @tr'); r.input('tr', sql.NVarChar(120), q('trainer')); }
      if (q('task')) { where.push('t.TaskCode = @task'); r.input('task', sql.VarChar(40), q('task')); }
      if (isDate(q('from'))) { where.push('t.LogDate >= @from'); r.input('from', sql.Date, q('from')); }
      if (isDate(q('to'))) { where.push('t.LogDate <= @to'); r.input('to', sql.Date, q('to')); }
      if (q('who')) {
        where.push("(t.EmployeeId LIKE @who OR (e.FirstName + ' ' + e.LastName) LIKE @who)");
        r.input('who', sql.NVarChar(130), '%' + q('who').replace(/[%_[]/g, '[$&]') + '%');
      }
      const top = Math.min(Math.max(parseInt(q('top'), 10) || 500, 1), 5000);
      r.input('top', sql.Int, top);
      const res = await r.query(`
        SELECT TOP (@top) t.Id AS id, t.EntryGroupId AS grp, CONVERT(char(5), t.CreatedAt, 108) AS timeUtc, CONVERT(char(10), t.LogDate, 23) AS date, t.EmployeeId AS eid,
               e.FirstName + ' ' + e.LastName AS trainee, e.FirstName AS first, e.LastName AS last, t.TaskCode AS task, RTRIM(t.Phase) AS io, t.Week AS week,
               t.Gate AS gate, t.Flight AS flight, t.Tail AS tail, t.Notes AS notes, t.Proficient AS prof, t.GateProficient AS gprof,
               t.TrainerName AS trainer, t.TrainerEmail AS trainerEmail
        FROM ${user.t.log} t JOIN ${user.t.emp} e ON e.EmployeeId = t.EmployeeId
        WHERE ${where.join(' AND ')}
        ORDER BY t.LogDate DESC, t.Id DESC`);
      const trainers = await pool.request().input('st', sql.VarChar(5), user.station).query(`
        SELECT DISTINCT t.TrainerName AS name FROM ${user.t.log} t JOIN ${user.t.emp} e ON e.EmployeeId = t.EmployeeId
        WHERE e.Station = @st ORDER BY t.TrainerName`);
      return json(200, { rows: res.recordset, trainers: trainers.recordset.map(t => t.name) });
    }

    // POST: one form submission -> one row per selected task
    const v = readSubmission(await req.json().catch(() => ({})), user);
    if (v.error) return bad(v.error);
    if (!await onStation(pool, user, v.employeeId)) return bad('That trainee is not on the list. Add them first.');

    const group = crypto.randomUUID();
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      await insertRows(tx, user, group, v, user, null);
      await tx.commit();
    } catch (err) {
      await tx.rollback();
      throw err;
    }
    return json(201, { saved: v.tasks.length, proficient: v.prof.size, gateProficient: v.gateProf, group });
  })
});

// DELETE one line: the trainer who logged it, or a supervisor
app.http('entryDelete', {
  methods: ['DELETE'], authLevel: 'anonymous', route: 'entries/{id}',
  handler: secured(async (req, ctx, user) => {
    const pool = await db();
    const id = parseInt(req.params.id, 10);
    if (!id) return bad('Invalid line.');
    const r = await pool.request().input('id', sql.Int, id).input('st', sql.VarChar(5), user.station).query(`
      SELECT t.TrainerEmail FROM ${user.t.log} t JOIN ${user.t.emp} e ON e.EmployeeId = t.EmployeeId
      WHERE t.Id = @id AND e.Station = @st`);
    if (!r.recordset.length) return json(404, { error: 'That line was already deleted.' });
    if (!user.isAdmin && r.recordset[0].TrainerEmail.toLowerCase() !== user.email)
      return json(403, { error: 'You can only delete lines you logged. Ask a supervisor to delete this one.' });
    await pool.request().input('id', sql.Int, id).query(`DELETE FROM ${user.t.log} WHERE Id = @id`);
    return json(200, { ok: true });
  })
});

// A whole submission (every task saved together): the trainer who logged it, or a supervisor.
// PUT replaces its details and tasks (it keeps its original trainer and time). DELETE removes it.
app.http('submissions', {
  methods: ['PUT', 'DELETE'], authLevel: 'anonymous', route: 'submissions/{grp}',
  handler: secured(async (req, ctx, user) => {
    const grp = String(req.params.grp || '');
    if (!/^[0-9a-f-]{36}$/i.test(grp)) return bad('Invalid submission.');
    const pool = await db();
    const r = await pool.request().input('g', sql.UniqueIdentifier, grp).input('st', sql.VarChar(5), user.station).query(`
      SELECT t.TrainerEmail, t.TrainerName, t.CreatedAt, t.Gate, t.TaskCode FROM ${user.t.log} t JOIN ${user.t.emp} e ON e.EmployeeId = t.EmployeeId
      WHERE t.EntryGroupId = @g AND e.Station = @st`);
    if (!r.recordset.length) return json(404, { error: 'That submission was already deleted.' });
    const first = r.recordset[0];
    const verb = req.method === 'PUT' ? 'edit' : 'delete';
    if (!user.isAdmin && first.TrainerEmail.toLowerCase() !== user.email)
      return json(403, { error: `You can only ${verb} submissions you made. Ask a supervisor to ${verb} this one.` });

    if (req.method === 'DELETE') {
      const d = await pool.request().input('g', sql.UniqueIdentifier, grp).query(`DELETE FROM ${user.t.log} WHERE EntryGroupId = @g`);
      return json(200, { deleted: d.rowsAffected[0] });
    }

    const v = readSubmission(await req.json().catch(() => ({})), user, { gate: first.Gate, tasks: r.recordset.map(x => x.TaskCode) });
    if (v.error) return bad(v.error);
    if (!await onStation(pool, user, v.employeeId)) return bad('That trainee is not on the list at this station.');
    const tx = new sql.Transaction(pool);
    await tx.begin();
    try {
      await new sql.Request(tx).input('g', sql.UniqueIdentifier, grp).query(`DELETE FROM ${user.t.log} WHERE EntryGroupId = @g`);
      await insertRows(tx, user, grp, v, { email: first.TrainerEmail, name: first.TrainerName }, first.CreatedAt);
      await tx.commit();
    } catch (err) {
      await tx.rollback();
      throw err;
    }
    ctx.log(`Edited ${user.program} submission ${grp} at ${user.station} by ${user.email}`);
    return json(200, { saved: v.tasks.length, group: grp });
  })
});