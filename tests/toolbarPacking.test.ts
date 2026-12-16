import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { firstFitLines } from '../src/lib/toolbarPacking';

describe('firstFitLines', () => {
  it('keeps everything on one line when it fits', () => {
    assert.deepEqual(firstFitLines([100, 100, 100], 320, 10), [0, 0, 0]);
  });

  it('fills a gap on an earlier line with a later small group', () => {
    // 500 + 300 leaves 180 spare on line 0; the 400 starts line 1; the 150 goes back up to line 0.
    assert.deepEqual(firstFitLines([500, 300, 400, 150], 1000, 10), [0, 0, 1, 0]);
  });

  it('never splits a group: one that would overflow starts a new line', () => {
    assert.deepEqual(firstFitLines([600, 401], 1000, 0), [0, 1]);
    assert.deepEqual(firstFitLines([600, 400], 1000, 0), [0, 0]);
  });

  it('gives a group wider than the bar a line of its own', () => {
    assert.deepEqual(firstFitLines([1200, 100, 100], 390, 8), [0, 1, 1]);
  });
});
