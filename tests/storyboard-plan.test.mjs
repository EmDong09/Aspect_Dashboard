import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const P = require('../js/plan-shape.js');
const { readBody, HttpError } = require('../api/plan.js');

const skills = [
  { name: '01 Mask Reveal', description: 'Reveals footage through a matte.', type: 'Technique' },
  { name: '13 Lower Third', description: 'Name and role graphic.', type: 'Technique' },
  { name: '14 Crossfade Transition', description: 'Dissolves between visuals.', type: 'Technique' }
];
const shot = extra => ({ number: 1, start_seconds: 0, duration_seconds: 4, description: 'A', media_query: '', on_screen_text: '', skills: [], settings: '', transition_out: 'Cut', gap: '', ...extra });

test('normalizePlan matches skill names loosely and renumbers shots in order', () => {
  const plan = P.normalizePlan({ title: 'T', summary: 'S', shots: [
    shot({ number: 7, start_seconds: 99, skills: ['mask reveal', '013 Lower Third'], transition_out: 'Crossfade Transition' }),
    shot({ number: 9, duration_seconds: 2.5 })
  ], missing_skills: [{ name: 'Audio Bed', why: 'Music', shots: [9] }], open_questions: ['fps?'] }, skills);
  assert.deepEqual(plan.shots[0].skills, ['01 Mask Reveal', '13 Lower Third']);
  assert.equal(plan.shots[0].transition_out, '14 Crossfade Transition');
  assert.deepEqual(plan.shots.map(s => [s.number, s.start_seconds]), [[1, 0], [2, 4]]);
  assert.deepEqual(plan.missing_skills[0].shots, [2]);
  assert.deepEqual([plan.width, plan.height, plan.fps], [1920, 1080, 30]);
});

test('skills that are not in the catalog become a gap, never a silent pass', () => {
  const plan = P.normalizePlan({ shots: [shot({ skills: ['Motion Tracking'], transition_out: 'Whip Pan' })] }, skills);
  assert.deepEqual(plan.shots[0].skills, []);
  assert.equal(plan.shots[0].transition_out, 'Cut');
  assert.match(plan.shots[0].gap, /Motion Tracking, Whip Pan/);
});

test('a plan with no shots is rejected', () => {
  assert.throws(() => P.normalizePlan({ shots: [] }, skills), /at least one shot/);
  assert.throws(() => P.normalizePlan('nope', skills), /at least one shot/);
});

test('adherence counts a partial as half and ignores unscored shots', () => {
  const plan = P.normalizePlan({ shots: [shot(), shot(), shot(), shot()] }, skills);
  assert.equal(P.adherence(plan, {}), null);
  assert.equal(P.adherence(plan, { 1: 'match', 2: 'partial', 3: 'miss' }), 50);
  assert.equal(P.adherence(plan, { 1: 'match', 2: 'match' }), 100);
});

test('the agent brief lists every shot with its skills and flags gaps', () => {
  const plan = P.normalizePlan({ summary: 'Intro', shots: [
    shot({ description: 'Runner on a ridge', media_query: 'runner, wide', skills: ['01 Mask Reveal'], gap: 'Needs music' }), shot()
  ] }, skills);
  const brief = P.agentBrief(plan, 'Launch');
  assert.match(brief, /Build "Launch"/);
  assert.match(brief, /Shot 1 \(0:00 to 0:04, 4 s\)/);
  assert.match(brief, /Skills: 01 Mask Reveal/);
  assert.match(brief, /No skill covers: Needs music/);
  assert.match(brief, /Skills: none, plain footage/);
});

test('the plan schema is strict enough for structured output', () => {
  const walk = node => {
    if (node.type === 'object') {
      assert.equal(node.additionalProperties, false);
      assert.deepEqual(node.required.slice().sort(), Object.keys(node.properties).sort());
      Object.values(node.properties).forEach(walk);
    } else if (node.type === 'array') walk(node.items);
  };
  walk(P.PLAN_SCHEMA);
});

test('the endpoint rejects empty, oversized and unsupported input', () => {
  const code = fn => { try { fn(); } catch (e) { assert.ok(e instanceof HttpError); return e.code; } return 'accepted'; };
  assert.equal(code(() => readBody({})), 'empty');
  assert.equal(code(() => readBody({ text: 'x'.repeat(60001) })), 'too_long');
  assert.equal(code(() => readBody({ file: { type: 'application/zip', data: 'AAAA' } })), 'bad_file');
  assert.equal(code(() => readBody({ file: { type: 'application/pdf', data: 'not base64!' } })), 'bad_file');
  assert.equal(code(() => readBody({ text: 'Shot 1: logo' })), 'accepted');
  assert.equal(readBody({ file: { type: 'image/png', data: 'AAAA' } }).file.kind, 'image');
});
