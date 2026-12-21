import { expect, it } from 'vitest';
import { readPlanChoice, signupForPlan } from '../planChoice';

it.each([['starter', 'monthly'], ['pro', 'yearly']])('keeps %s and %s through signup', (plan, interval) => {
  const url = new URL(signupForPlan(plan, interval), 'https://boltcall.org');
  expect(url.pathname).toBe('/signup');
  expect(url.searchParams.get('redirect')).toBe('/setup');
  expect(readPlanChoice(Object.fromEntries(url.searchParams))).toEqual({ plan, interval });
});
it('rejects unknown plans or intervals and routes managed plans to sales', () => {
  expect(readPlanChoice({ plan: 'all', interval: 'monthly' })).toBeNull();
  expect(readPlanChoice({ plan: 'pro', interval: 'forever' })).toBeNull();
  expect(signupForPlan('all', 'monthly')).toBe('/book-a-call');
});
