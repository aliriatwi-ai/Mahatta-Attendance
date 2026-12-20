'use strict';
const assert = require('assert');
const { buildDays } = require('../lib');
const P = (t, s) => ({ punch_time: `2026-10-25 ${t}`, punch_state: s });
const seq = [P('08:00:00', '0'), P('12:00:00', '1'), P('13:00:00', '0')];

// today's card: latest IN and latest OUT, independent
let [d] = buildDays(seq, 'latest');
assert.deepStrictEqual([d.punchIn, d.punchOut, d.status], ['2026-10-25T13:00:00', '2026-10-25T12:00:00', 'PUNCHED_IN']);
[d] = buildDays([...seq, P('17:00:00', '1')], 'latest');
assert.deepStrictEqual([d.punchIn, d.punchOut, d.status], ['2026-10-25T13:00:00', '2026-10-25T17:00:00', 'PUNCHED_OUT']);
[d] = buildDays([P('09:00:00', '0')], 'latest');
assert.deepStrictEqual([d.punchIn, d.punchOut, d.status], ['2026-10-25T09:00:00', null, 'PUNCHED_IN']);
[d] = buildDays([P('18:00:00', '1')], 'latest');
assert.deepStrictEqual([d.punchIn, d.punchOut, d.status], [null, '2026-10-25T18:00:00', 'PUNCHED_OUT']);
// machine states other than 0/1 are ignored
assert.strictEqual(buildDays([P('09:00:00', '4')], 'latest').length, 0);

// history: first IN .. last OUT
[d] = buildDays([...seq, P('17:00:00', '1')]);
assert.deepStrictEqual([d.punchIn, d.punchOut, d.status], ['2026-10-25T08:00:00', '2026-10-25T17:00:00', 'PUNCHED_OUT']);
[d] = buildDays(seq);
assert.deepStrictEqual([d.punchIn, d.punchOut, d.status], ['2026-10-25T08:00:00', null, 'PUNCHED_IN']);
assert.strictEqual(buildDays([P('18:00:00', '1')]).length, 0);
console.log('day record tests passed');
