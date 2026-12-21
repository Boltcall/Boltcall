import { describe, expect, it, vi } from 'vitest';
import { saveReminderSettings } from '../reminderSettings';

const query = vi.hoisted(() => ({
  select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(),
  single: vi.fn(), update: vi.fn().mockReturnThis(),
}));
vi.mock('../supabase', () => ({ supabase: { from: () => query } }));
const save = () => saveReminderSettings('firm', true, { time: '48', email_enabled: true, sms_enabled: false });
const connected = { data: { reminders_config: { cal_connected: true, template: 'Keep' } } };

describe('reminder settings', () => {
  it('preserves templates and requires a confirmed write', async () => {
    query.single.mockResolvedValueOnce(connected).mockResolvedValueOnce({ data: { user_id: 'firm' } });
    await save();
    expect(query.update).toHaveBeenCalledWith(expect.objectContaining({
      reminders_config: { ...connected.data.reminders_config, time: '48', email_enabled: true, sms_enabled: false },
    }));
  });

  it('rejects a zero-row update', async () => {
    query.single.mockResolvedValueOnce(connected).mockResolvedValueOnce({ data: null });
    await expect(save()).rejects.toThrow();
  });

  it.each([{ data: null }, { error: new Error('read failed') }, { data: { reminders_config: { cal_connected: false } } }])('avoids overwriting unavailable settings', async (read) => {
    query.update.mockClear();
    query.single.mockResolvedValueOnce(read);
    await expect(save()).rejects.toThrow();
    expect(query.update).not.toHaveBeenCalled();
  });
});
