import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import OverviewMetricCard from '../OverviewMetricCard';

describe('OverviewMetricCard', () => {
  it('hides the trend line and a zero delta when there is no data', () => {
    const { container } = render(<OverviewMetricCard label="Total Leads" value={0} badge="0.0%" chartData={[0, 0]} />);

    expect(screen.getByText('Total Leads')).toBeInTheDocument();
    expect(screen.queryByText('0.0%')).not.toBeInTheDocument();
    expect(container.querySelector('polyline')).not.toBeInTheDocument();
  });

  it('draws the trend line when there is a real series', () => {
    const { container } = render(<OverviewMetricCard label="Calls answered" value={9} badge="12%" chartData={[4, 9]} />);

    expect(screen.getByText('12%')).toBeInTheDocument();
    expect(container.querySelector('polyline')).toBeInTheDocument();
  });
});
