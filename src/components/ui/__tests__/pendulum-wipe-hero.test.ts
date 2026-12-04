import { describe, expect, it } from 'vitest';

import { advanceHeadline, pumpTorque, rightOfLine, stepSwing, SWING } from '../pendulum-wipe-hero';

describe('pendulum wipe', () => {
  it('clips the face on the same side as the cord', () => {
    expect(rightOfLine([50, -100], 0, 100, 100)).toEqual([
      [50, 0], [100, 0], [100, 100], [50, 100],
    ]);
    expect(rightOfLine([50, -100], 0.6, 100, 100)).toEqual([]);
    expect(rightOfLine([50, -100], -0.6, 100, 100)).toHaveLength(4);
  });

  it('changes copy once per full reveal and only while completely hidden', () => {
    const cycle = { index: 0, shown: false };
    expect(advanceHeadline(cycle, false, true, 2)).toBe(false);

    for (const next of [1, 0]) {
      expect(advanceHeadline(cycle, true, false, 2)).toBe(false);
      expect(advanceHeadline(cycle, false, false, 2)).toBe(false);
      expect(advanceHeadline(cycle, false, true, 2)).toBe(true);
      expect(cycle.index).toBe(next);
      expect(advanceHeadline(cycle, false, true, 2)).toBe(false);
    }
  });

  it('keeps swinging in both directions at desktop and mobile amplitudes', () => {
    for (const amplitude of [0.17, 0.52]) {
      const swing = { a1: -amplitude, a2: -amplitude, w1: 0, w2: 0 };
      let min = 0;
      let max = 0;
      for (let time = 0; time < 20; time += SWING.dt) {
        stepSwing(swing, pumpTorque(swing, amplitude), null);
        if (time < 10) continue;
        min = Math.min(min, swing.a1);
        max = Math.max(max, swing.a1);
      }
      expect(min).toBeLessThan(-amplitude * 0.75);
      expect(max).toBeGreaterThan(amplitude * 0.75);
    }
  });
});
