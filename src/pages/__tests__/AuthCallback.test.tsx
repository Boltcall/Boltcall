import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';

const {
  mockNavigate,
  mockSearch,
  mockGetSession,
  mockMaybeSingle,
  mockConsumePendingAuthRedirect,
  mockReadPendingAgentSetup,
  mockClearPendingAgentSetup,
} = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockSearch: vi.fn(),
  mockGetSession: vi.fn(),
  mockMaybeSingle: vi.fn(),
  mockConsumePendingAuthRedirect: vi.fn(),
  mockReadPendingAgentSetup: vi.fn(),
  mockClearPendingAgentSetup: vi.fn(),
}));

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useNavigate: () => mockNavigate,
    useLocation: () => ({ search: mockSearch() }),
  };
});

vi.mock('../../lib/utils', () => ({
  updateMetaDescription: vi.fn(),
}));

vi.mock('../../lib/supabase', () => ({
  supabase: {
    auth: {
      getSession: mockGetSession,
    },
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          maybeSingle: mockMaybeSingle,
        })),
      })),
    })),
  },
}));

vi.mock('../../lib/authRedirect', () => ({
  consumePendingAuthRedirect: mockConsumePendingAuthRedirect,
  normalizeAuthRedirectPath: (path: string | null) => path,
}));

vi.mock('../../lib/setup/onboarding', () => ({
  readPendingAgentSetup: mockReadPendingAgentSetup,
  clearPendingAgentSetup: mockClearPendingAgentSetup,
}));

import AuthCallback from '../AuthCallback';

describe('AuthCallback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetSession.mockResolvedValue({
      data: {
        session: {
          user: { id: 'user-123' },
        },
      },
      error: null,
    });
    mockMaybeSingle.mockResolvedValue({ data: null });
    mockSearch.mockReturnValue('');
    mockConsumePendingAuthRedirect.mockReturnValue(null);
    mockReadPendingAgentSetup.mockReturnValue(null);
  });

  it('continues to the selected checkout from a confirmation link in a fresh browser', async () => {
    const target = '/go-live-checkout?plan=pro&firm=Example';
    mockSearch.mockReturnValue(`?redirect=${encodeURIComponent(target)}`);
    render(<AuthCallback />);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith(target, { replace: true }));
  });

  it('uses the pending auth redirect when OAuth returns from signup', async () => {
    mockConsumePendingAuthRedirect.mockReturnValue('/setup');

    render(<AuthCallback />);

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/setup', { replace: true });
    });
  });

  it('falls back to the setup entry for a user without a completed workspace', async () => {
    render(<AuthCallback />);

    await waitFor(() => {
      expect(mockNavigate).toHaveBeenCalledWith('/setup', { replace: true });
    });
  });

  it('retains a partial setup draft and reopens the loader', async () => {
    mockReadPendingAgentSetup.mockReturnValue({ businessName: 'Example Firm' });
    mockMaybeSingle.mockResolvedValue({ data: { setup_completed: false } });
    render(<AuthCallback />);
    await waitFor(() => expect(mockNavigate).toHaveBeenCalledWith('/setup/loading', { replace: true }));
    expect(mockClearPendingAgentSetup).not.toHaveBeenCalled();
  });

  it('sends users with a completed workspace to the dashboard when no setup redirect is pending', async () => {
    mockMaybeSingle.mockResolvedValue({ data: { setup_completed: true } });

    render(<AuthCallback />);

    await waitFor(() => {
      expect(mockClearPendingAgentSetup).toHaveBeenCalled();
      expect(mockNavigate).toHaveBeenCalledWith('/dashboard', { replace: true });
    });
  });
});
