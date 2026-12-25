import { describe, expect, it, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

let subscription: unknown = null;
vi.mock('../../contexts/SubscriptionContext', () => ({ useSubscription: () => ({ subscription }) }));
vi.mock('../../lib/stripe', () => ({ PLAN_INFO: { pro: { monthlyPrice: 897, yearlyPrice: 8073 } } }));
vi.mock('../../lib/analyticsApi', () =>
  Object.fromEntries(
    ['FunnelData', 'RoiMetrics', 'RoiTrend', 'ResponseTimeStats', 'HeatmapData', 'SourceAttribution',
      'AgentPerformance', 'MissedOpportunities', 'FunnelDrilldown'].map((n) => [`fetch${n}`, vi.fn(async () => [])]),
  ),
);

import { useAnalytics } from '../useAnalytics';

const filters = { dateRange: { start: '2026-01-01', end: '2026-01-31' } } as Parameters<typeof useAnalytics>[0];
const pro = { plan_level: 'pro', status: 'active', billing_interval: 'monthly' };
const cost = () => renderHook(() => useAnalytics(filters)).result.current.roiConfig.subscriptionCost;

describe('useAnalytics default subscription cost', () => {
  beforeEach(() => {
    localStorage.clear();
    subscription = null;
  });

  it('is 0 with no plan, then the plan price when it arrives', async () => {
    const { result, rerender } = renderHook(() => useAnalytics(filters));
    expect(result.current.roiConfig.subscriptionCost).toBe(0);
    subscription = pro;
    rerender();
    await waitFor(() => expect(result.current.roiConfig.subscriptionCost).toBe(897));
  });

  it('uses a twelfth of the yearly price, and 0 during a trial', () => {
    subscription = { ...pro, billing_interval: 'yearly' };
    expect(cost()).toBe(672.75);
    subscription = { ...pro, status: 'trialing' };
    expect(cost()).toBe(0);
  });

  it('keeps a saved value over the plan price', () => {
    localStorage.setItem('boltcall_roi_config', JSON.stringify({ avgDealValue: 900, hourlyRate: 30, subscriptionCost: 250 }));
    subscription = pro;
    expect(cost()).toBe(250);
  });
});
