import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseLogFile } from '../scripts/lib/parse-log.mjs';
import { sportIntensity, sessionLoad, cardioIntensity } from '../scripts/lib/calc.mjs';
import { loadConfig } from '../scripts/lib/data.mjs';
import { recent, validate, report, exportRows } from '../scripts/lib/commands.mjs';
import { formatRecent, formatReport, formatValidate } from '../scripts/lib/format.mjs';

const DIR = fileURLToPath(new URL('./fixtures/gym-sport/', import.meta.url));
const config = loadConfig(DIR);

const day = (body, status = 'done') =>
  `---\ndate: 2026-03-03\nsession: Sport\nstatus: ${status}\n---\n\n${body}\n`;

test('a sport line reads minutes, effort, type, clock time and note', () => {
  const d = parseLogFile(day('## Sport\n- BJJ gi 90 min @7, sparring, 19:00 — knee tweaked'), '2026-03-03.md');
  assert.deepEqual(d.errors, []);
  assert.deepEqual(d.sport, [{
    activity: 'BJJ gi', minutes: 90, rpe: 7, zone: null, type: 'sparring', time: '19:00', note: 'knee tweaked',
  }]);
});

test('"rolling" is stored as sparring, and every field after the minutes is optional', () => {
  const rolling = parseLogFile(day('## Sport\n- BJJ 60 min @6, rolling'), '2026-03-03.md');
  assert.equal(rolling.sport[0].type, 'sparring');
  const bare = parseLogFile(day('## Sport\n- Football 60 min'), '2026-03-03.md');
  assert.deepEqual(bare.errors, []);
  assert.deepEqual([bare.sport[0].rpe, bare.sport[0].type, bare.sport[0].time], [null, null, null]);
});

test('English and Russian headings both open the sport section', () => {
  for (const heading of ['## Sport', '## Sports', '## Спорт']) {
    const d = parseLogFile(day(`${heading}\n- BJJ 60 min @6`), '2026-03-03.md');
    assert.equal(d.sport.length, 1, heading);
    assert.deepEqual(d.warnings, [], heading);
  }
});

test('an unknown type is an error that names the line, not a silent loss', () => {
  const d = parseLogFile(day('## Sport\n- BJJ 60 min @6, wrestling'), '2026-03-03.md');
  assert.equal(d.sport.length, 0);
  assert.ok(d.errors.some((e) => /cannot parse sport line "- BJJ 60 min @6, wrestling"/.test(e)), d.errors.join('; '));
});

test('a done day with only a sport session is a closed session; an empty done day is not', () => {
  assert.deepEqual(parseLogFile(day('## Sport\n- BJJ 60 min @6'), '2026-03-03.md').errors, []);
  const empty = parseLogFile(day('## Notes\nrest'), '2026-03-03.md');
  assert.ok(empty.errors.some((e) => /neither the actual nor the cardio section/.test(e) && /sport/.test(e)));
});

test('a sport session is hard from RPE or zone, never from its length, and never guessed', () => {
  assert.equal(sportIntensity({ rpe: 7, zone: null, minutes: 60 }), 'hard');
  assert.equal(sportIntensity({ rpe: null, zone: 3, minutes: 60 }), 'hard');
  assert.equal(sportIntensity({ rpe: 6, zone: null, minutes: 120 }), 'easy');
  assert.equal(sportIntensity({ rpe: null, zone: null, minutes: 120 }), null);
  // the same 90 minutes at RPE 6 is hard as cardio (a long session) and easy as a class
  assert.equal(cardioIntensity({ rpe: 6, zone: null, minutes: 90 }), 'hard');
  assert.equal(sportIntensity({ rpe: 6, zone: null, minutes: 90 }), 'easy');
});

test('session load is RPE times minutes, and null without an RPE', () => {
  assert.equal(sessionLoad({ rpe: 8, minutes: 90 }), 720);
  assert.equal(sessionLoad({ rpe: 6.5, minutes: 60 }), 390);
  assert.equal(sessionLoad({ rpe: null, zone: 3, minutes: 90 }), null);
});

test('validate counts sport lines, and the output says so', () => {
  const r = validate([join(DIR, 'athletes/luca/log/2026-03-03.md')]);
  assert.equal(r.files[0].ok, true);
  assert.equal(r.files[0].sport, 1);
  assert.match(formatValidate(r), /1 sport/);
});

test('recent marks a sport-only day so the rotation skips it, and leaves other rows alone', () => {
  const r = recent(DIR, config, 'luca', 3);
  assert.equal(r.rows[0].sportOnly, true);
  assert.equal(r.rows[0].cardioOnly, false);
  assert.equal('sportOnly' in r.rows[2], false);
  assert.match(formatRecent(r), /^2026-03-04 {2}Sport {2}done {2}sport only$/m);
});

test('report totals sport per ISO week: sessions, minutes, hard, sparring, unrated and load', () => {
  const r = report(DIR, config, 'luca', '2026-03-01', '2026-03-08');
  assert.deepEqual(r.sport.weeks, [
    { week: '2026-W10', sessions: 3, minutes: 225, hard: 1, unrated: 1, sparring: 1, load: 1080 },
  ]);
});

test('report gives the gap between sport and lifting on the same day, in hours', () => {
  const r = report(DIR, config, 'luca', '2026-03-01', '2026-03-08');
  assert.deepEqual(r.sport.sameDay, [
    { date: '2026-03-02', activity: 'BJJ', minutes: 60, intensity: 'easy', type: 'drilling', gapHours: 11, order: 'before' },
  ]);
});

test('the formatted report prints a Sport block, and the cardio block is untouched', () => {
  const text = formatReport(report(DIR, config, 'luca', '2026-03-01', '2026-03-08'));
  assert.match(text, /^Sport:$/m);
  assert.match(text, /2026-W10: 3 sessions, 225 min, 1 hard, 1 sparring, 1 unrated, load 1080/);
  assert.match(text, /2026-03-02: BJJ drilling 60 min \(easy\), 11 h before lifting/);
  assert.doesNotMatch(text, /^Cardio:$/m);
});

test('a period with only sport says there was no lifting and still shows the sport', () => {
  const text = formatReport(report(DIR, config, 'luca', '2026-03-03', '2026-03-08'));
  assert.match(text, /No lifting sessions in this period\./);
  assert.match(text, /^Sport:$/m);
});

test('export sport gives one row per sport line with its intensity and load', () => {
  const r = exportRows(DIR, config, 'luca', 'sport', null, '2026-03-08');
  assert.deepEqual(r.columns, ['date', 'session', 'activity', 'minutes', 'rpe', 'zone', 'type', 'time', 'intensity', 'load', 'note']);
  assert.equal(r.rows.length, 3);
  const knee = r.rows.find((x) => x.date === '2026-03-03');
  assert.deepEqual(
    { minutes: knee.minutes, rpe: knee.rpe, type: knee.type, intensity: knee.intensity, load: knee.load, note: knee.note },
    { minutes: 90, rpe: 8, type: 'sparring', intensity: 'hard', load: 720, note: 'left knee tweaked' },
  );
  const unrated = r.rows.find((x) => x.date === '2026-03-04');
  assert.deepEqual([unrated.intensity, unrated.load], [null, null]);
});

const text = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

test('the log skill sends a sport session to ## Sport and asks for the effort once', () => {
  const log = text('skills/log/SKILL.md');
  assert.match(log, /`## Спорт`\/`## Sport`/);
  assert.match(log, /ask once, in one line/);
  assert.match(log, /never estimate it/);
});

test('plan skips a sport-only day when it picks the next session', () => {
  assert.match(text('skills/plan/SKILL.md'), /`cardio only` or `sport only`/);
});

test('the analyst reads the Sport blocks and marks the grappling extension unverified', () => {
  const analyst = text('agents/analyst.md');
  assert.match(analyst, /`Sport on lifting days:`/);
  assert.match(analyst, /expert default, unverified/);
});
