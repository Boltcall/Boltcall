import React, { useState, useEffect } from 'react';
import { Briefcase, Plus, Trash2, DollarSign, BellRing } from 'lucide-react';
import { useToast } from '../../../contexts/ToastContext';
import { useAuth } from '../../../contexts/AuthContext';
import { supabase } from '../../../lib/supabase';
import { PopButton } from '../../../components/ui/pop-button';
import { isLawFirm } from '../../../lib/industryWording';
import {
  centsToDollars,
  defaultThresholdCents,
  dollarsToCents,
  formatDollars,
  mergeThresholdIntoPrefs,
  readThresholdCents,
} from '../../../lib/leadValue';

interface ServiceRow {
  id?: string;
  name: string;
  price: string; // dollars, as typed
  duration: string; // minutes, as typed
}

// Vertical-aware example for the service-name placeholder — a law firm
// shouldn't see "Drain cleaning". Keyed by business_profiles.main_category
// (see GeneralPage's industries list); anything not listed gets a
// professional-neutral default rather than a trades-flavored one.
const SERVICE_NAME_EXAMPLES: Record<string, string> = {
  legal: 'Family law consultation',
  law_firm: 'Family law',
  dentist: 'Teeth cleaning',
  medspa: 'Botox consultation',
  plumber: 'Drain cleaning',
  hvac: 'AC tune-up',
};
const DEFAULT_SERVICE_NAME_EXAMPLE = 'Initial consultation';

const centsToDollarStr = (cents: number | null): string =>
  cents == null ? '' : String(cents / 100);

const dollarStrToCents = (s: string): number | null => {
  const n = parseFloat(s);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
};

const ServicesPage: React.FC = () => {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [rows, setRows] = useState<ServiceRow[]>([]);
  const [avgDealValue, setAvgDealValue] = useState('');
  const [profileId, setProfileId] = useState<string | null>(null);
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [industry, setIndustry] = useState<string | null>(null);
  const [bigJob, setBigJob] = useState('');
  const [bigJobSaved, setBigJobSaved] = useState('');
  const bigJobCents = dollarsToCents(bigJob);
  const bigJobInvalid = bigJobCents === undefined;
  const industryDefault = defaultThresholdCents(industry);
  const law = isLawFirm(industry);

  useEffect(() => {
    if (!user?.id) return;
    (async () => {
      try {
        const [{ data: services }, { data: profile }] = await Promise.all([
          supabase
            .from('services')
            .select('id, name, price_cents, duration_min')
            .eq('user_id', user.id)
            .order('created_at', { ascending: true }),
          supabase
            .from('business_profiles')
            .select('id, workspace_id, avg_deal_value_cents, main_category, user_preferences')
            .eq('user_id', user.id)
            .order('created_at', { ascending: true })
            .limit(1)
            .maybeSingle(),
        ]);

        setRows(
          (services || []).map((s) => ({
            id: s.id,
            name: s.name || '',
            price: centsToDollarStr(s.price_cents),
            duration: s.duration_min != null ? String(s.duration_min) : '',
          }))
        );
        if (profile) {
          setProfileId(profile.id);
          setWorkspaceId(profile.workspace_id);
          setAvgDealValue(centsToDollarStr(profile.avg_deal_value_cents));
          setIndustry(profile.main_category || null);
          const own = centsToDollars(readThresholdCents(profile.user_preferences));
          setBigJob(own);
          setBigJobSaved(own);
        }
      } catch (err) {
        console.error('Error loading services:', err);
        showToast({ title: 'Error', message: 'Could not load services', variant: 'error', duration: 4000 });
      }
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const updateRow = (i: number, patch: Partial<ServiceRow>) => {
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  };

  const addRow = () => setRows((prev) => [...prev, { name: '', price: '', duration: '' }]);

  const deleteRow = async (i: number) => {
    const row = rows[i];
    if (row.id) {
      const { error } = await supabase.from('services').delete().eq('id', row.id);
      if (error) {
        showToast({ title: 'Error', message: 'Could not delete service', variant: 'error', duration: 4000 });
        return;
      }
    }
    setRows((prev) => prev.filter((_, idx) => idx !== i));
  };

  const handleSave = async () => {
    if (!user?.id) return;
    if (bigJobInvalid) {
      showToast({ title: 'Check the big job amount', message: 'Use a whole dollar amount above 0, or leave it empty.', variant: 'error', duration: 4000 });
      return;
    }
    setSaving(true);
    try {
      const named = rows.filter((r) => r.name.trim());

      for (const row of named) {
        const record = {
          name: row.name.trim(),
          price_cents: dollarStrToCents(row.price),
          duration_min: row.duration ? parseInt(row.duration, 10) || null : null,
        };
        if (row.id) {
          const { error } = await supabase.from('services').update(record).eq('id', row.id);
          if (error) throw error;
        } else {
          const { data, error } = await supabase
            .from('services')
            .insert({ ...record, user_id: user.id, workspace_id: workspaceId })
            .select('id')
            .single();
          if (error) throw error;
          row.id = data.id;
        }
      }

      if (profileId) {
        const { error } = await supabase
          .from('business_profiles')
          .update({ avg_deal_value_cents: dollarStrToCents(avgDealValue) })
          .eq('id', profileId);
        if (error) throw error;
      }

      // user_preferences is shared with Preferences and Appearance: re-read the latest row, merge, write.
      if (profileId && bigJob !== bigJobSaved) {
        const { data: latest, error: readErr } = await supabase
          .from('business_profiles')
          .select('user_preferences')
          .eq('id', profileId)
          .single();
        if (readErr) throw readErr;
        const { error } = await supabase
          .from('business_profiles')
          .update({ user_preferences: mergeThresholdIntoPrefs(latest?.user_preferences, bigJobCents ?? null) })
          .eq('id', profileId);
        if (error) throw error;
        setBigJobSaved(bigJob);
      }

      setRows([...rows]);
      showToast({ title: 'Saved', message: 'Services and pricing saved', variant: 'success', duration: 3000 });
    } catch (err) {
      console.error('Error saving services:', err);
      showToast({ title: 'Error', message: 'Could not save services', variant: 'error', duration: 4000 });
    }
    setSaving(false);
  };

  if (loading) {
    return <div className="text-sm text-gray-500 dark:text-gray-400">Loading services…</div>;
  }

  return (
    <div className="space-y-6">
      {/* Services catalog */}
      <div className="bg-white dark:bg-[#111114] rounded-xl border border-gray-200 dark:border-[#1e1e24] shadow-sm p-6">
        <div className="flex items-center gap-3 mb-1">
          <div className="p-2 bg-blue-100 dark:bg-blue-500/15 rounded-lg">
            <Briefcase className="w-5 h-5 text-blue-600 dark:text-blue-400" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-gray-900 dark:text-white">{law ? 'Practice Areas & Fees' : 'Services & Pricing'}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {law
                ? 'Fees here power your booked-value dashboard. Leave fee and duration blank for areas you price per matter.'
                : 'Prices here power your booked-revenue dashboard — each booking is valued by its matching service.'}
            </p>
          </div>
        </div>

        <div className="mt-5 space-y-3">
          {rows.length === 0 && (
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {law
                ? 'No practice areas yet. Add the areas you take on. Fees and durations are optional.'
                : 'No services yet. Add what you offer with typical prices so bookings show real dollar value.'}
            </p>
          )}
          {rows.map((row, i) => (
            <div key={row.id || `new-${i}`} className="flex items-center gap-3">
              <input
                type="text"
                value={row.name}
                onChange={(e) => updateRow(i, { name: e.target.value })}
                placeholder={`${law ? 'Practice area' : 'Service name'} (e.g. ${industry && SERVICE_NAME_EXAMPLES[industry] ? SERVICE_NAME_EXAMPLES[industry] : DEFAULT_SERVICE_NAME_EXAMPLE})`}
                className="flex-1 px-3 py-2 border border-gray-300 dark:border-[#2a2a30] dark:bg-[#17171b] dark:text-white dark:placeholder-gray-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
              />
              <div className="relative w-32">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-500 text-sm">$</span>
                <input
                  type="number"
                  min="0"
                  value={row.price}
                  onChange={(e) => updateRow(i, { price: e.target.value })}
                  placeholder={law ? 'Fee' : 'Price'}
                  className="w-full pl-7 pr-3 py-2 border border-gray-300 dark:border-[#2a2a30] dark:bg-[#17171b] dark:text-white dark:placeholder-gray-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                />
              </div>
              <div className="relative w-32">
                <input
                  type="number"
                  min="0"
                  value={row.duration}
                  onChange={(e) => updateRow(i, { duration: e.target.value })}
                  placeholder="Minutes"
                  className="w-full px-3 py-2 border border-gray-300 dark:border-[#2a2a30] dark:bg-[#17171b] dark:text-white dark:placeholder-gray-500 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
                />
              </div>
              <button
                onClick={() => deleteRow(i)}
                className="p-2 text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400 transition-colors duration-200 ease-out"
                title={law ? 'Delete practice area' : 'Delete service'}
                aria-label={law ? 'Delete practice area' : 'Delete service'}
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          ))}

          <button
            onClick={addRow}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-300 transition-colors duration-200 ease-out"
          >
            <Plus className="w-4 h-4" />
            {law ? 'Add practice area' : 'Add service'}
          </button>
        </div>
      </div>

      {/* Average job value fallback */}
      <div className="bg-white dark:bg-[#111114] rounded-xl border border-gray-200 dark:border-[#1e1e24] shadow-sm p-6">
        <div className="flex items-center gap-3 mb-1">
          <div className="p-2 bg-green-100 dark:bg-green-500/15 rounded-lg">
            <DollarSign className="w-5 h-5 text-green-600 dark:text-green-400" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-gray-900 dark:text-white">{law ? 'Average Matter Value' : 'Average Job Value'}</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              {law ? "Used when a consultation doesn't match any practice area above." : "Used when a booking doesn't match any service above."}
            </p>
          </div>
        </div>
        <div className="relative w-40 mt-4">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm">$</span>
          <input
            type="number"
            min="0"
            value={avgDealValue}
            onChange={(e) => setAvgDealValue(e.target.value)}
            placeholder="0"
            className="w-full pl-7 pr-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 text-sm"
          />
        </div>
      </div>

      {/* Big job alert amount */}
      <div className="bg-white dark:bg-[#111114] rounded-xl border border-gray-200 dark:border-[#1e1e24] shadow-sm p-6">
        <div className="flex items-center gap-3 mb-1">
          <div className="p-2 bg-amber-100 dark:bg-amber-500/15 rounded-lg">
            <BellRing className="w-5 h-5 text-amber-600 dark:text-amber-400" />
          </div>
          <div>
            <h2 className="text-lg font-bold text-gray-900 dark:text-white">Big job alert</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              When a caller wants a job worth this much or more, we email and text you right away.
            </p>
          </div>
        </div>
        <label htmlFor="big-job-amount" className="block text-xs font-medium text-gray-700 dark:text-gray-300 mt-4 mb-1.5">
          Alert me for jobs worth at least
        </label>
        <div className="relative w-48">
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 dark:text-gray-500 text-sm">$</span>
          <input
            id="big-job-amount"
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={bigJob}
            onChange={(e) => setBigJob(e.target.value)}
            placeholder={industryDefault ? String(industryDefault / 100) : 'Amount'}
            aria-invalid={bigJobInvalid}
            aria-describedby="big-job-help"
            className={`w-full pl-7 pr-3 py-2 border rounded-lg focus:outline-none focus:ring-2 text-sm dark:bg-[#17171b] dark:text-white dark:placeholder-gray-500 ${
              bigJobInvalid ? 'border-red-400 focus:ring-red-500' : 'border-gray-300 dark:border-[#2a2a30] focus:ring-blue-500'
            }`}
          />
        </div>
        <p id="big-job-help" className={`mt-2 text-xs ${bigJobInvalid ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`}>
          {bigJobInvalid
            ? 'Use a whole dollar amount above 0, like 8000.'
            : industryDefault
              ? `Leave empty to use the default for your industry: ${formatDollars(industryDefault)}.`
              : 'Leave empty and we use 3 times your average job value. With neither set, no big job alerts are sent.'}
        </p>
      </div>

      <PopButton color="blue" onClick={handleSave} disabled={saving}>
        {saving ? 'Saving…' : 'Save changes'}
      </PopButton>
    </div>
  );
};

export default ServicesPage;
