// Gates and spots trainers pick from on the form, per training program and station.
// A program/station with no list here keeps the free-text Gate box (OJT, and LIT at other stations, for now).
// push: true marks the complex gates/spots that need a push-out. They get a PUSH badge on the form and their
// own "Push gates" view on the Progress grid, so trainers can check them before sign-off.
// To add a gate: add its code to the right list. To make it a push gate: add it to that station's PUSH list.
// Gate codes are saved on each submission, so don't rename one after it has been used.

const seq = (prefix, from, to) => Array.from({ length: to - from + 1 }, (_, i) => prefix + (from + i));
const build = (codes, push) => { const p = new Set(push); return codes.map(code => ({ code, push: p.has(code) })); };

const SEA_LIT = build(
  [
    ...seq('N', 1, 20),                        // N1–N20
    'C3', 'C9', 'C11', 'C17', 'C18', 'C20',
    ...seq('CG5-', 1, 9),                      // CG5 spots 1–9: CG5-1 … CG5-9
    ...seq('D', 1, 8)                          // D1–D8
  ],
  [ // push gates/spots
    'C3', 'C18', 'D1', 'D8', 'N7',
    ...seq('N', 14, 17),                       // N14–N17
    ...seq('CG5-', 1, 9)                       // every CG5 spot
  ]
);

const GATES = {
  LIT: { SEA: SEA_LIT },
  OJT: {}
};

const gatesFor = (program, station) => (GATES[program] || {})[station] || [];

module.exports = { GATES, gatesFor };