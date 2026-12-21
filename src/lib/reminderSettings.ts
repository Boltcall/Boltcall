import { supabase } from './supabase';

export async function saveReminderSettings(
  userId: string,
  enabled: boolean,
  changes: { time: string; email_enabled: boolean; sms_enabled: boolean },
) {
  const { data, error } = await supabase.from('business_features')
    .select('reminders_config').eq('user_id', userId).single();
  if (error) throw error;
  if (!data?.reminders_config?.cal_connected) throw new Error('Calendar disconnected');

  const result = await supabase.from('business_features')
    .update({
      reminders_enabled: enabled,
      reminders_config: { ...data.reminders_config, ...changes },
      updated_at: new Date().toISOString(),
    })
    .eq('user_id', userId)
    .eq('reminders_config->>cal_connected', 'true')
    .select('user_id').single();
  if (result.error) throw result.error;
  if (result.data?.user_id !== userId) throw new Error('Reminder update was not confirmed');
}
