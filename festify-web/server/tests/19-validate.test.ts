import assert from 'node:assert/strict';
import { validateEvent } from '../lib/validate.js';

let passed = 0, failed = 0;
function test(name: string, fn: () => void) {
  try { fn(); console.log(`  ✅ PASS: ${name}`); passed++; }
  catch (e: any) { console.error(`  ❌ FAIL: ${name}\n     ${e.message}`); failed++; }
}
const ok = { name: 'Hack Night', description: 'Code all night', date: '2027-05-10', startTime: '10:00', endTime: '12:00',
  venue: 'Hall A', maxParticipants: 50, registrationDeadline: '2027-05-09' };

console.log('\n🧪 Event validation tests\n');
test('valid event passes', () => assert.equal(validateEvent(ok).error, undefined));
test('end before start rejected', () => assert.match(validateEvent({ ...ok, startTime: '02:00 PM', endTime: '01:00 PM' }).error!, /after startTime/));
test('end equal start rejected', () => assert.ok(validateEvent({ ...ok, endTime: '10:00' }).error));
test('capacity 0 rejected', () => assert.ok(validateEvent({ ...ok, maxParticipants: 0 }).error));
test('capacity fraction rejected', () => assert.ok(validateEvent({ ...ok, maxParticipants: 2.5 }).error));
test('deadline after event rejected', () => assert.ok(validateEvent({ ...ok, registrationDeadline: '2027-06-01' }).error));
test('bad date rejected', () => assert.ok(validateEvent({ ...ok, date: '2027-02-31' }).error));
test('past date rejected', () => assert.match(validateEvent({ ...ok, date: '2020-01-01', registrationDeadline: '2019-12-31' }).error!, /past/));
test('missing name rejected', () => assert.ok(validateEvent({ ...ok, name: '  ' }).error));
test('long name rejected', () => assert.ok(validateEvent({ ...ok, name: 'x'.repeat(101) }).error));
test('partial update merges with existing', () =>
  assert.ok(validateEvent({ endTime: '09:00' }, { full: false, existing: ok }).error));
console.log(`Results: ${passed} passed, ${failed} failed out of ${passed + failed} tests`);
if (failed) process.exit(1);
