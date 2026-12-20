import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import CopyReply from '../CopyReply';

afterEach(() => vi.unstubAllGlobals());

it('copies the edited reply and clears feedback when the draft changes', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  const { rerender } = render(<CopyReply text="Edited reply" />);
  fireEvent.click(screen.getByRole('button', { name: /copy draft/i }));
  expect(await screen.findByText(/draft copied/i)).toBeInTheDocument();
  expect(writeText).toHaveBeenCalledWith('Edited reply');
  rerender(<CopyReply text="  " />);
  expect(screen.queryByText(/draft copied/i)).toBeNull();
  expect(screen.getByRole('button')).toBeDisabled();
});

it('offers manual copying when clipboard access fails', async () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
  render(<CopyReply text="Keep this" />);
  fireEvent.click(screen.getByRole('button'));
  expect(await screen.findByText(/select the draft/i)).toBeInTheDocument();
  expect(screen.getByRole('button')).toBeEnabled();
});
