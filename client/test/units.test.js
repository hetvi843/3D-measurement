// Unit tests for the calibration length parser + area-unit conversions (Sprint 2, Task 1/4).
// Run: node --test test/units.test.js

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseLengthToMM,
  convertArea,
  convertDistance,
  formatArea,
} from '../src/utils/units.js';

const approx = (actual, expected, tol = 0.01) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${actual} ≈ ${expected} (±${tol})`);

test('feet + inches: 3\' 9"', () => {
  const r = parseLengthToMM(`3' 9"`);
  assert.equal(r.valid, true);
  approx(r.mm, 3 * 304.8 + 9 * 25.4); // 1143.0
});

test('feet-inches with hyphen separator: 3\'-9"', () => {
  const r = parseLengthToMM(`3'-9"`);
  assert.equal(r.valid, true);
  approx(r.mm, 1143.0);
});

test('worded feet/inches: 3 ft 9 in', () => {
  const r = parseLengthToMM('3 ft 9 in');
  assert.equal(r.valid, true);
  approx(r.mm, 1143.0);
});

test('no-space worded: 3ft 9in', () => {
  const r = parseLengthToMM('3ft 9in');
  assert.equal(r.valid, true);
  approx(r.mm, 1143.0);
});

test('decimal feet: 3.75 ft', () => {
  const r = parseLengthToMM('3.75 ft');
  assert.equal(r.valid, true);
  approx(r.mm, 3.75 * 304.8); // 1143.0
});

test('inches only: 45 in', () => {
  const r = parseLengthToMM('45 in');
  assert.equal(r.valid, true);
  approx(r.mm, 45 * 25.4); // 1143.0
});

test('metric metres: 3.5 m', () => {
  const r = parseLengthToMM('3.5 m');
  assert.equal(r.valid, true);
  approx(r.mm, 3500);
});

test('metric mm: 3500 mm', () => {
  const r = parseLengthToMM('3500 mm');
  assert.equal(r.valid, true);
  approx(r.mm, 3500);
});

test('metric cm: 45 cm', () => {
  const r = parseLengthToMM('45 cm');
  assert.equal(r.valid, true);
  approx(r.mm, 450);
});

test('bare number uses the default (dropdown) unit', () => {
  approx(parseLengthToMM('3', 'm').mm, 3000);
  approx(parseLengthToMM('3', 'ft').mm, 914.4);
  approx(parseLengthToMM('45', 'in').mm, 1143.0);
});

test('smart quotes are accepted: 3’ 9”', () => {
  const r = parseLengthToMM('3’ 9”');
  assert.equal(r.valid, true);
  approx(r.mm, 1143.0);
});

test('rejects empty input', () => {
  assert.equal(parseLengthToMM('').valid, false);
  assert.equal(parseLengthToMM('   ').valid, false);
});

test('rejects garbage / unknown units', () => {
  assert.equal(parseLengthToMM('abc').valid, false);
  assert.equal(parseLengthToMM('3 potato').valid, false);
  assert.equal(parseLengthToMM('3 furlongs').valid, false);
});

test('rejects zero / negative', () => {
  assert.equal(parseLengthToMM('0').valid, false);
  assert.equal(parseLengthToMM('0 ft').valid, false);
});

test('area conversion m² → ft²', () => {
  approx(convertArea(1, 'ft2'), 10.7639, 0.001);
  approx(convertArea(10, 'm2'), 10, 0.001);
});

test('distance conversion m → ft', () => {
  approx(convertDistance(1, 'ft2'), 3.28084, 0.001);
});

test('formatArea renders the chosen unit', () => {
  assert.equal(formatArea(10, 'm2'), '10.00 m²');
  assert.equal(formatArea(1, 'ft2'), '10.76 ft²');
});
