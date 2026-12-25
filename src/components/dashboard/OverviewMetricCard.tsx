import React from 'react';

type Tone = 'positive' | 'negative' | 'neutral';

interface OverviewMetricCardProps {
  label: string;
  value: string | number;
  period?: string;
  badge?: string;
  badgeTone?: Tone;
  chartData?: number[];
  icon?: React.ComponentType<{ className?: string }>;
  accentColor?: string;
  className?: string;
  compact?: boolean;
  caption?: string;
  comparisonValue?: number;
}

// Compact tile. Trend line and delta appear only when there is something to show.
const OverviewMetricCard: React.FC<OverviewMetricCardProps> = ({
  label,
  value,
  period,
  badge,
  badgeTone = 'neutral',
  chartData = [],
  className = '',
  caption,
}) => {
  const hasSeries = chartData.length >= 2 && chartData.some((n) => n !== 0);
  const percent = badge?.trim().endsWith('%') && parseFloat(badge) !== 0 ? badge.trim() : undefined;
  const note = caption ?? (badge?.trim().endsWith('%') ? undefined : badge) ?? period;
  const max = Math.max(...chartData);
  const min = Math.min(...chartData);
  const line = chartData
    .map((n, i) => `${(i / (chartData.length - 1)) * 64},${22 - ((n - min) / (max - min || 1)) * 20}`)
    .join(' ');

  return (
    <div className={`flex h-full w-full flex-col rounded-xl border border-gray-200 bg-white p-4 dark:border-[#1e1e24] dark:bg-[#111114] ${className}`}>
      <p className="text-xs font-medium text-gray-500 dark:text-gray-400">{label}</p>
      <div className="mt-1 flex items-end justify-between gap-2">
        <span className="text-2xl font-semibold tabular-nums text-gray-900 dark:text-white">{value}</span>
        {hasSeries && (
          <svg width="64" height="24" viewBox="0 0 64 24" fill="none" aria-hidden="true" className={badgeTone === 'negative' ? 'text-red-500' : 'text-blue-600'}>
            <polyline points={line} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        )}
      </div>
      {(percent || note) && (
        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
          {percent && (
            <span className={`mr-1.5 font-medium ${badgeTone === 'negative' ? 'text-red-600' : 'text-blue-600'}`}>{percent}</span>
          )}
          {note}
        </p>
      )}
    </div>
  );
};

export default OverviewMetricCard;
