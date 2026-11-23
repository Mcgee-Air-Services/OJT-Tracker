const { app } = require('@azure/functions');
const { sql, db, json, secured } = require('../shared');

// Counts per trainee per task, and whether they've been marked proficient at it (p = 1), for the all-trainees grid (this station's active trainees only).
// ?by=gate instead counts submissions per trainee per gate, and whether they've been marked proficient at that gate.
app.http('progress', {
  methods: ['GET'], authLevel: 'anonymous', route: 'progress',
  handler: secured(async (req, ctx, user) => {
    if (req.query.get('by') === 'gate') {
      const g = await (await db()).request().input('st', sql.VarChar(5), user.station).query(`
        SELECT t.EmployeeId AS eid, UPPER(t.Gate) AS gate, COUNT(DISTINCT t.EntryGroupId) AS n, MAX(CAST(t.GateProficient AS int)) AS p
        FROM ${user.t.log} t JOIN ${user.t.emp} e ON e.EmployeeId = t.EmployeeId
        WHERE e.Active = 1 AND e.Station = @st
        GROUP BY t.EmployeeId, UPPER(t.Gate)`);
      return json(200, g.recordset);
    }
    const r = await (await db()).request().input('st', sql.VarChar(5), user.station).query(`
      SELECT t.EmployeeId AS eid, t.TaskCode AS task, COUNT(*) AS n, MAX(CAST(t.Proficient AS int)) AS p
      FROM ${user.t.log} t JOIN ${user.t.emp} e ON e.EmployeeId = t.EmployeeId
      WHERE e.Active = 1 AND e.Station = @st
      GROUP BY t.EmployeeId, t.TaskCode`);
    return json(200, r.recordset);
  })
});