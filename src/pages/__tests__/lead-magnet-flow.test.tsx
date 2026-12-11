import { fireEvent, render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, expect, it, vi } from 'vitest';
import LeadMagnetPage from '../LeadMagnetPage';
import LeadMagnetStalledIntakeRecoveryKitPage from '../LeadMagnetStalledIntakeRecoveryKitPage';
import LeadMagnetThankYouPage from '../LeadMagnetThankYouPage';

vi.mock('@/components/ui/halide-landing', () => ({ HalideLanding: () => null }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
function setup() {
  render(<MemoryRouter><Routes>
    <Route path="/" element={<LeadMagnetPage source="intake-agent-playbook" />} />
    <Route path="/lead-magnet/thank-you" element={<p>Resource ready</p>} />
  </Routes></MemoryRouter>);
  fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: 'reader@example.com' } });
}
it('keeps the form available and reports rejected delivery instead of confirming success', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500 }));
  setup();
  fireEvent.submit(screen.getByRole('button', { name: 'Submit' }).closest('form')!);
  await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument());
  expect(screen.queryByText('Resource ready')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Submit' })).not.toBeDisabled();
});
it('rejects empty email before making a delivery request', () => {
  const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
  setup();
  fireEvent.change(screen.getByPlaceholderText('Email'), { target: { value: '' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Submit' }).closest('form')!);
  expect(fetch).not.toHaveBeenCalled();
});
it('confirms an accepted request', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true }));
  setup();
  fireEvent.submit(screen.getByRole('button', { name: 'Submit' }).closest('form')!);
  await screen.findByText('Resource ready');
});
it('allows retry after a network failure', async () => {
  const fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ ok: true });
  vi.stubGlobal('fetch', fetch); setup();
  fireEvent.submit(screen.getByRole('button', { name: 'Submit' }).closest('form')!);
  await screen.findByRole('alert');
  fireEvent.submit(screen.getByRole('button', { name: 'Submit' }).closest('form')!);
  await screen.findByText('Resource ready');
});

it('submits the recovery kit source and confirms email-only delivery', async () => {
  const fetch = vi.fn().mockResolvedValue({ ok: true });
  vi.stubGlobal('fetch', fetch);
  render(<MemoryRouter><Routes>
    <Route path="/" element={<LeadMagnetStalledIntakeRecoveryKitPage />} />
    <Route path="/lead-magnet/thank-you" element={<LeadMagnetThankYouPage />} />
  </Routes></MemoryRouter>);

  expect(screen.getByText('Email me the free kit')).toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'Morgan' } });
  fireEvent.change(screen.getByRole('textbox', { name: 'Email' }), { target: { value: 'reader@example.com' } });
  fireEvent.submit(screen.getByRole('button', { name: 'Submit' }).closest('form')!);

  await screen.findByRole('heading', { name: "You're in" });
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
    name: 'Morgan',
    email: 'reader@example.com',
    source: 'stalled-intake-recovery-kit',
  });
  expect(screen.getByText(/Your request was received/)).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'Download Now' })).not.toBeInTheDocument();
  expect(screen.queryByText(/You can also download it here/)).not.toBeInTheDocument();
});
