import test from 'node:test';
import assert from 'node:assert/strict';
import { allowedMax, capLevel, createQuality } from './index.js';

const bad = { loss: 0.1, rtt: 50 }, good = { loss: 0, rtt: 30 }, mid = { loss: 0.03, rtt: 200 };
test('вниз після двох поганих замірів, вгору після шести хороших', () => {
  const q = createQuality({ start: 3 });
  assert.equal(q.update(bad), 3);
  assert.equal(q.update(bad), 2);
  for (let i = 0; i < 5; i++) assert.equal(q.update(good), 2);
  assert.equal(q.update(good), 3);
});
test('чергування не змінює рівень', () => {
  const q = createQuality({ start: 2 });
  for (let i = 0; i < 20; i++) q.update(i % 2 ? bad : good);
  assert.equal(q.update(good), 2);
  for (let i = 0; i < 20; i++) q.update(mid);
  assert.equal(q.update(mid), 2);
});
test('не перевищує межу джерела й не опускається нижче нуля', () => {
  assert.equal(allowedMax(360), 0); assert.equal(allowedMax(1080), 3); assert.equal(allowedMax(2160), 6);
  const q = createQuality({ start: 1 });
  for (let i = 0; i < 30; i++) q.update(good, 2);
  assert.equal(q.update(good, 2), 2);
  for (let i = 0; i < 30; i++) q.update(bad);
  assert.equal(q.update(bad), 0);
});
test('межі тарифів', () => {
  assert.equal(capLevel(720, 30), 1); assert.equal(capLevel(1080, 30), 2); assert.equal(capLevel(2160, 60), 6);
});
