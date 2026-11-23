const { app } = require('@azure/functions');
const { json, secured } = require('../shared');
const { gatesFor } = require('../gateList');

// The gate list for the program and station the page is showing. An empty list means the form keeps a free-text Gate box.
app.http('gates', {
  methods: ['GET'], authLevel: 'anonymous', route: 'gates',
  handler: secured(async (req, ctx, user) => json(200, gatesFor(user.program, user.station)))
});