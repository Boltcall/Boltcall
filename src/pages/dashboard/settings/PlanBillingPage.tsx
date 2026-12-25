import React, { useState, useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { CreditCard, Download, CheckCircle, Loader2, ExternalLink, Zap, Coins, Settings } from 'lucide-react';
import { PopButton } from '../../../components/ui/pop-button';
import { PageSkeleton } from '../../../components/ui/loading-skeleton';
import { useTranslation } from 'react-i18next';
import { getUserSubscription, getUserInvoices, PLAN_INFO, type PlanLevel } from '../../../lib/stripe';
import { openPayPalSubscriptionManagement } from '../../../lib/stripe-checkout';
import {
  capturePayPalTestPayment,
  redirectToPayPalCheckout,
  redirectToPayPalTestPayment,
} from '../../../lib/paypal-checkout';
import { supabase } from '../../../lib/supabase';
import { TOKEN_PLANS } from '../../../lib/tokens';
import { readPlanChoice, type PlanChoice } from '../../../lib/planChoice';
import { useSubscription } from '../../../contexts/SubscriptionContext';
import { useTokens } from '../../../contexts/TokenContext';

interface Subscription {
  id: string;
  plan_level: string;
  billing_interval: string;
  status: string;
  current_period_end: string;
  stripe_customer_id: string;
  paypal_subscription_id?: string;
}

interface Invoice {
  id: string;
  stripe_invoice_id: string;
  amount_paid: number;
  currency: string;
  status: string;
  invoice_url: string;
  invoice_pdf: string;
  period_start: string;
  period_end: string;
  created_at: string;
}

const PlanBillingPage: React.FC = () => {
  const { t } = useTranslation();
  const { monthlyAllocation, tokensUsed, totalAvailable } = useTokens();
  const { isTrialing, trialDaysRemaining } = useSubscription();
  const [activeTab, setActiveTab] = useState<'plan' | 'invoices'>('plan');
  const [preference, setPreference] = useState<PlanChoice | null>(null);
  const [selectedInterval, setSelectedInterval] = useState<PlanChoice['interval']>('monthly');
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [upgrading, setUpgrading] = useState<string | null>(null);
  const [changeError, setChangeError] = useState<string | null>(null);
  const changeErrorRef = useRef<HTMLDivElement>(null);

  // The error banner renders above the plan grid, which can be scrolled past
  // the fold — without this, clicking Upgrade near the bottom of a long page
  // silently "does nothing" because the only feedback appeared off-screen.
  useEffect(() => {
    if (changeError) changeErrorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [changeError]);
  const [portalLoading, setPortalLoading] = useState(false);
  const [isFounder, setIsFounder] = useState(false);
  const [paypalTestLoading, setPaypalTestLoading] = useState(false);
  const [paypalTestStatus, setPaypalTestStatus] = useState<{
    type: 'success' | 'error' | 'info';
    message: string;
  } | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('success') === 'true') {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    supabase.auth.getSession().then(({ data }) => {
      if (cancelled) return;
      const role = (data.session?.user?.app_metadata as Record<string, unknown> | null)?.role;
      setIsFounder(role === 'founder');
      const choice = readPlanChoice(data.session?.user?.user_metadata?.signup_plan);
      setPreference(choice);
      if (choice) setSelectedInterval(choice.interval);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const paypalTest = params.get('paypal_test');
    const token = params.get('token');

    if (paypalTest === 'cancelled') {
      setPaypalTestStatus({ type: 'info', message: 'PayPal test payment was cancelled.' });
      window.history.replaceState({}, '', window.location.pathname);
      return;
    }

    if (paypalTest !== 'success' || !token) return;

    let cancelled = false;
    setPaypalTestLoading(true);
    setPaypalTestStatus({ type: 'info', message: 'Capturing PayPal test payment...' });

    capturePayPalTestPayment(token)
      .then((result) => {
        if (cancelled) return;
        setPaypalTestStatus({
          type: 'success',
          message: `Captured ${result.currency} ${result.amount} via PayPal (${result.paypalMode}).`,
        });
        window.history.replaceState({}, '', window.location.pathname);
      })
      .catch((error) => {
        if (cancelled) return;
        setPaypalTestStatus({
          type: 'error',
          message: error instanceof Error ? error.message : 'PayPal test capture failed.',
        });
      })
      .finally(() => {
        if (!cancelled) setPaypalTestLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    async function loadData() {
      setLoading(true);
      try {
        const [sub, invs] = await Promise.all([
          getUserSubscription(),
          getUserInvoices(),
        ]);
        setSubscription(sub);
        setInvoices(invs);
      } catch (err) {
        console.error('Error loading billing data:', err);
      } finally {
        setLoading(false);
      }
    }
    loadData();
  }, []);

  const currentPlanLevel = subscription?.plan_level || 'free';
  const currentInterval = (subscription?.billing_interval || 'monthly') as 'monthly' | 'yearly';

  // Prices come from PLAN_INFO (single source of truth). Do not hardcode —
  // duplicating these literals is exactly how the Phase 1 stale-price bug happened.
  const planDetails: Record<string, { name: string; price: { monthly: number; yearly: number } }> = {
    free: { name: 'Free', price: { monthly: 0, yearly: 0 } },
    starter: { name: PLAN_INFO.starter.name, price: { monthly: PLAN_INFO.starter.monthlyPrice, yearly: PLAN_INFO.starter.yearlyPrice } },
    pro: { name: PLAN_INFO.pro.name, price: { monthly: PLAN_INFO.pro.monthlyPrice, yearly: PLAN_INFO.pro.yearlyPrice } },
    ultimate: { name: PLAN_INFO.ultimate.name, price: { monthly: PLAN_INFO.ultimate.monthlyPrice, yearly: PLAN_INFO.ultimate.yearlyPrice } },
    enterprise: { name: PLAN_INFO.enterprise.name, price: { monthly: PLAN_INFO.enterprise.monthlyPrice, yearly: PLAN_INFO.enterprise.yearlyPrice } },
  };

  const offerInterval = subscription ? currentInterval : selectedInterval;
  const currentPlan = planDetails[currentPlanLevel] || planDetails.free;

  // Real usage from token context. Fall back to totalAvailable (balance +
  // bonus) so a free-plan account with bonus credits shows "0/50" instead of
  // a misleading "0/0" that disagrees with the Analytics page's own balance.
  const tokenLimit = monthlyAllocation > 0
    ? monthlyAllocation
    : (TOKEN_PLANS[currentPlanLevel as keyof typeof TOKEN_PLANS]?.monthlyTokens ?? totalAvailable);
  const usageItems = [
    { label: 'Tokens Used', used: tokensUsed, limit: tokenLimit },
  ];
  // limit can legitimately be 0 (unprovisioned account / no monthly allocation).
  // Guard every division so the bar reports a real 0 / 0 instead of a faked
  // "/ 1000" denominator that made an empty allocation look like a live plan.
  const usageUsed = usageItems[0].used;
  const usageLimit = usageItems[0].limit;
  const usageRatio = usageLimit > 0 ? usageUsed / usageLimit : usageUsed > 0 ? 1 : 0;
  const usagePct = Math.min(usageRatio * 100, 100);
  const usageOver90 = usageRatio > 0.9;

  // Enterprise stays high-touch (sales call); self-serve tiers go through
  // PayPal Subscriptions API checkout via redirectToPayPalCheckout.
  const PLAN_RANK: Record<string, number> = {
    free: 0, starter: 1, pro: 2, ultimate: 3, enterprise: 4,
  };

  const isUpgrade = (targetPlan: string) =>
    (PLAN_RANK[targetPlan] ?? 0) > (PLAN_RANK[currentPlanLevel] ?? 0);

  const handlePlanChange = async (plan: PlanLevel) => {
    setUpgrading(plan);
    setChangeError(null);
    try {
      // ponytail: no 'enterprise' branch — the Available Plans grid only offers
      // starter/pro/ultimate, so enterprise can never reach here. If Enterprise
      // is ever added to the grid, route it to /book-a-call at that point.
      if (isUpgrade(plan)) {
        await redirectToPayPalCheckout({ plan, interval: offerInterval });
      } else {
        // Downgrade or change of interval — open PayPal autopay management.
        await openPayPalSubscriptionManagement();
      }
    } catch (error) {
      console.error('Plan change error:', error);
      const msg = error instanceof Error ? error.message : 'Could not start checkout. Please try again.';
      setChangeError(/not available for checkout/i.test(msg) ? `${msg} Contact us at support@boltcall.org.` : msg);
      setUpgrading(null);
    }
  };

  const formatDate = (dateStr: string) => {
    if (!dateStr) return '-';
    return new Date(dateStr).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  };

  const formatAmount = (cents: number, currency = 'usd') => {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
    }).format(cents / 100);
  };

  if (loading) {
    return <PageSkeleton />;
  }

  const tabs = [
    { id: 'plan' as const, label: t('plan.subscription') },
    { id: 'invoices' as const, label: t('plan.paymentInvoices') },
  ];

  return (
    <div className="space-y-4 md:space-y-6 px-1 md:px-0">
      {/* Secondary Tabs — like Instantly's "Email Outreach / Credits / CRM" row */}
      <div className="border-b border-gray-200 dark:border-[#1e1e24]">
        <nav className="-mb-px flex gap-4 md:gap-6">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`pb-3 text-sm font-medium transition-colors duration-200 ease-out ${
                activeTab === tab.id
                  ? 'text-gray-900 dark:text-white border-b-2 border-gray-900 dark:border-white'
                  : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </div>

      {/* ── Subscription Tab ── */}
      {activeTab === 'plan' && (
        <div className="space-y-6">
          {changeError && (
            <div
              ref={changeErrorRef}
              className="rounded-lg border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300"
            >
              {changeError}
            </div>
          )}
          {/* Current Plan Card */}
          <div className="bg-white dark:bg-[#111114] rounded-lg border border-gray-200 dark:border-[#1e1e24] p-4 md:p-6">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white mb-4">{t('plan.currentPlan')}</h3>
            <div className="border-t border-gray-100 dark:border-[#17171b] pt-4 md:pt-5">
              <div className="flex flex-col gap-4 md:flex-row md:flex-wrap md:items-start md:justify-between md:gap-6">
                {/* Plan name + price */}
                <div className="flex items-center gap-4">
                  <div className="w-10 h-10 rounded-lg bg-gray-800 dark:bg-white/10 flex items-center justify-center">
                    <Zap className="w-5 h-5 text-white" />
                  </div>
                  <div>
                    <p className="text-base font-semibold text-gray-900 dark:text-white">{isTrialing ? 'Pro trial' : currentPlan.name}</p>
                    <p className="text-gray-600 dark:text-gray-400 text-sm">
                      {isTrialing ? (
                        `${trialDaysRemaining} day${trialDaysRemaining === 1 ? '' : 's'} left`
                      ) : (
                        <>
                          <span className="font-semibold text-gray-900 dark:text-white">
                            ${currentInterval === 'yearly'
                              ? Math.round(currentPlan.price.yearly / 12)
                              : currentPlan.price.monthly}
                          </span>
                          {' '}{t('plan.perMonth')}
                        </>
                      )}
                    </p>
                  </div>
                </div>

                {/* Primary usage metric */}
                <div className="w-full md:flex-1 md:min-w-[200px] md:max-w-xs">
                  <div className="flex items-baseline justify-between mb-1.5">
                    <span className="text-sm text-gray-700 dark:text-gray-300">{t('plan.aiConversations')}</span>
                    <span className="text-sm">
                      <span className={usageOver90 ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-blue-600 dark:text-blue-400 font-semibold'}>
                        {usageUsed.toLocaleString()}
                      </span>
                      {' / '}
                      <span className={usageOver90 ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-blue-600 dark:text-blue-400 font-semibold'}>
                        {usageLimit.toLocaleString()}
                      </span>
                    </span>
                  </div>
                  <div className="w-full bg-gray-200 dark:bg-[#17171b] rounded-full h-1.5">
                    <div
                      className={`h-1.5 rounded-full transition-all duration-200 ease-out ${
                        usageOver90 ? 'bg-red-500' : 'bg-blue-500'
                      }`}
                      style={{ width: `${usagePct}%` }}
                    />
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                    {t('plan.addCapacity')}
                  </p>
                </div>

                {/* Billing cycle */}
                <div className="text-left md:text-right text-sm text-gray-600 dark:text-gray-400">
                  {subscription && <p>Billed {currentInterval === 'yearly' ? 'Annually' : 'Monthly'}</p>}
                  {subscription?.current_period_end && (
                    <p>Renews {formatDate(subscription.current_period_end)}</p>
                  )}
                </div>
              </div>
            </div>

            {/* Upgrade to annual CTA — opens PayPal to manage billing cycle */}
            {currentInterval === 'monthly' && subscription && (
              <div className="mt-6">
                <PopButton
                  color="blue"
                  size="sm"
                  onClick={async () => {
                    setChangeError(null);
                    try {
                      await openPayPalSubscriptionManagement();
                    } catch (error) {
                      console.error('Portal error:', error);
                      setChangeError(
                        error instanceof Error ? error.message : 'Could not open billing management. Please try again.',
                      );
                    }
                  }}
                  className="gap-2"
                >
                  Switch to annual
                </PopButton>
                <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded text-xs font-semibold bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300">
                  3 months free
                </span>
              </div>
            )}

            {/* Manage Subscription (portal: update payment, cancel, etc.) */}
            {subscription && (
              <div className="mt-4 pt-4 border-t border-gray-100 dark:border-[#17171b] flex items-center gap-3">
                <PopButton
                  color="default"
                  size="sm"
                  disabled={portalLoading}
                  onClick={async () => {
                    setPortalLoading(true);
                    setChangeError(null);
                    try {
                      await openPayPalSubscriptionManagement();
                    } catch (error) {
                      console.error('Portal error:', error);
                      setChangeError(
                        error instanceof Error ? error.message : 'Could not open billing management. Please try again.',
                      );
                    } finally {
                      setPortalLoading(false);
                    }
                  }}
                  className="gap-2"
                >
                  {portalLoading ? (
                    <span className="flex items-center gap-2">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Loading...
                    </span>
                  ) : (
                    <span className="flex items-center gap-2">
                      <Settings className="w-3.5 h-3.5" />
                      Manage Subscription
                    </span>
                  )}
                </PopButton>
                <span className="text-xs text-gray-500 dark:text-gray-400">
                  Update payment method, cancel, or change plan
                </span>
              </div>
            )}

            {isFounder && (
              <div className="mt-4 pt-4 border-t border-gray-100">
                <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                  <div>
                    <p className="text-sm font-medium text-gray-900 dark:text-white">Live PayPal test payment</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      Creates a real $2.00 PayPal order, returns here, captures it, and logs it in Boltcall.
                    </p>
                  </div>
                  <PopButton
                    color="default"
                    size="sm"
                    disabled={paypalTestLoading}
                    onClick={async () => {
                      setPaypalTestLoading(true);
                      setPaypalTestStatus(null);
                      try {
                        await redirectToPayPalTestPayment();
                      } catch (error) {
                        setPaypalTestLoading(false);
                        setPaypalTestStatus({
                          type: 'error',
                          message: error instanceof Error ? error.message : 'PayPal test payment failed.',
                        });
                      }
                    }}
                    className="gap-2"
                  >
                    {paypalTestLoading ? (
                      <span className="flex items-center gap-2">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        Processing...
                      </span>
                    ) : (
                      <span className="flex items-center gap-2">
                        <CreditCard className="w-3.5 h-3.5" />
                        Pay $2 test
                      </span>
                    )}
                  </PopButton>
                </div>
                {paypalTestStatus && (
                  <p
                    className={`mt-3 text-xs ${
                      paypalTestStatus.type === 'success'
                        ? 'text-green-700 dark:text-green-400'
                        : paypalTestStatus.type === 'error'
                        ? 'text-red-700 dark:text-red-400'
                        : 'text-gray-600 dark:text-gray-400'
                    }`}
                  >
                    {paypalTestStatus.message}
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Usage Overview */}
          <div className="bg-white dark:bg-[#111114] rounded-lg border border-gray-200 dark:border-[#1e1e24] p-4 md:p-6">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white mb-4">Plan Usage</h3>
            <div className="border-t border-gray-100 dark:border-[#17171b] pt-5 space-y-5">
              {usageItems.map((item) => {
                const pct = item.limit > 0 ? Math.min((item.used / item.limit) * 100, 100) : item.used > 0 ? 100 : 0;
                const isHigh = pct >= 90;
                const isMid = pct >= 75;

                return (
                  <div key={item.label}>
                    <div className="flex items-baseline justify-between mb-1.5">
                      <span className="text-sm text-gray-700 dark:text-gray-300">{item.label}</span>
                      <span className="text-sm text-gray-500 dark:text-gray-400">
                        {item.used.toLocaleString()} / {item.limit.toLocaleString()}
                      </span>
                    </div>
                    <div className="w-full bg-gray-200 dark:bg-[#17171b] rounded-full h-1.5">
                      <motion.div
                        initial={{ width: 0 }}
                        animate={{ width: `${pct}%` }}
                        transition={{ duration: 0.8 }}
                        className={`h-1.5 rounded-full ${
                          isHigh ? 'bg-red-500' : isMid ? 'bg-amber-500' : 'bg-blue-500'
                        }`}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Available Plans */}
          <div className="bg-white dark:bg-[#111114] rounded-lg border border-gray-200 dark:border-[#1e1e24] p-4 md:p-6">
            <h3 className="text-sm font-semibold text-gray-900 dark:text-white mb-4">Available Plans</h3>
            {!subscription && (
              <label className="mb-5 flex items-center gap-3 text-sm">
                Billing cycle
                <select
                  value={selectedInterval}
                  onChange={(event) => setSelectedInterval(event.target.value === 'yearly' ? 'yearly' : 'monthly')}
                  disabled={!!upgrading}
                  className="rounded-md border border-gray-300 bg-white px-3 py-2 dark:bg-zinc-900"
                >
                  <option value="monthly">Monthly</option>
                  <option value="yearly">Yearly</option>
                </select>
              </label>
            )}
            <div className="border-t border-gray-100 dark:border-[#17171b] pt-5">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {(['starter', 'pro', 'ultimate'] as PlanLevel[]).map((level) => {
                  const plan = planDetails[level];
                  const isCurrent = currentPlanLevel === level;
                  const isPopular = level === 'pro';

                  return (
                    <div
                      key={level}
                      className={`relative rounded-lg border p-5 transition-colors duration-200 ease-out ${
                        isCurrent
                          ? 'border-blue-500 bg-blue-50/40 dark:bg-blue-500/10'
                          : 'border-gray-200 dark:border-[#1e1e24] hover:border-gray-300 dark:hover:border-[#2a2a30]'
                      }`}
                    >
                      {isPopular && !isCurrent && (
                        <span className="absolute -top-2.5 left-4 px-2 py-0.5 bg-blue-600 text-white text-[10px] font-semibold rounded-full uppercase tracking-wide">
                          Popular
                        </span>
                      )}
                      {isCurrent && (
                        <span className="absolute -top-2.5 left-4 px-2 py-0.5 bg-blue-600 text-white text-[10px] font-semibold rounded-full uppercase tracking-wide">
                          Current
                        </span>
                      )}

                      <p className="text-sm font-semibold text-gray-900 dark:text-white mt-1">{plan.name}</p>
                      {!subscription && preference?.plan === level && (
                        <p className="mt-1 text-xs font-medium text-blue-600 dark:text-blue-300">Selected at signup</p>
                      )}
                      <p className="mt-2">
                        <span className="text-2xl font-bold text-gray-900 dark:text-white">
                          ${(offerInterval === 'yearly' ? plan.price.yearly : plan.price.monthly).toLocaleString('en-US')}
                        </span>
                        <span className="text-gray-500 dark:text-gray-400 text-sm"> /{offerInterval === 'yearly' ? 'year' : 'month'}</span>
                      </p>

                      {/* Token Allocation */}
                      {TOKEN_PLANS[level as keyof typeof TOKEN_PLANS] && (
                        <p className="mt-2 flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-400">
                          <Coins className="w-3.5 h-3.5 text-amber-500" />
                          <span className="font-semibold text-gray-900 dark:text-white">
                            {TOKEN_PLANS[level as keyof typeof TOKEN_PLANS].monthlyTokens.toLocaleString()}
                          </span>
                          {' '}tokens/mo
                        </p>
                      )}

                      <PopButton
                        color={isCurrent ? 'default' : isUpgrade(level) ? 'blue' : 'default'}
                        disabled={isCurrent || upgrading !== null}
                        onClick={() => !isCurrent && handlePlanChange(level)}
                        className="mt-4 w-full"
                      >
                        {upgrading === level ? (
                          <span className="flex items-center justify-center gap-2">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            Redirecting...
                          </span>
                        ) : isCurrent ? (
                          'Current Plan'
                        ) : isUpgrade(level) ? (
                          'Upgrade'
                        ) : (
                          'Downgrade'
                        )}
                      </PopButton>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Payment & Invoices Tab ── */}
      {activeTab === 'invoices' && (
        <div className="bg-white dark:bg-[#111114] rounded-lg border border-gray-200 dark:border-[#1e1e24] p-3 md:p-6">
          <h3 className="text-sm font-semibold text-gray-900 dark:text-white mb-4">Billing History</h3>

          {invoices.length === 0 ? (
            <div className="text-center py-12 border-t border-gray-100 dark:border-[#17171b]">
              <CreditCard className="w-10 h-10 text-gray-300 dark:text-gray-600 mx-auto mb-3" />
              <p className="text-gray-500 dark:text-gray-400 text-sm">No invoices yet</p>
              <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
                Invoices will appear here after your first payment
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto border-t border-gray-100 dark:border-[#17171b]">
              <table className="w-full min-w-[480px]">
                <thead>
                  <tr className="border-b border-gray-200 dark:border-[#1e1e24]">
                    <th className="text-left py-3 px-4 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Date</th>
                    <th className="text-left py-3 px-4 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Amount</th>
                    <th className="text-left py-3 px-4 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Status</th>
                    <th className="text-left py-3 px-4 text-xs font-medium text-gray-500 dark:text-gray-400 uppercase tracking-wider">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((invoice) => (
                    <tr key={invoice.id} className="border-b border-gray-50 dark:border-[#17171b] hover:bg-gray-50/50 dark:hover:bg-[#17171b] transition-colors duration-200 ease-out">
                      <td className="py-3 px-4 text-sm text-gray-600 dark:text-gray-400">
                        {formatDate(invoice.created_at)}
                      </td>
                      <td className="py-3 px-4 text-sm font-medium text-gray-900 dark:text-white">
                        {formatAmount(invoice.amount_paid, invoice.currency)}
                      </td>
                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium ${
                            invoice.status === 'paid'
                              ? 'bg-green-50 text-green-700 dark:bg-green-500/15 dark:text-green-300'
                              : invoice.status === 'open'
                              ? 'bg-amber-50 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300'
                              : 'bg-gray-100 text-gray-600 dark:bg-[#17171b] dark:text-gray-400'
                          }`}
                        >
                          {invoice.status === 'paid' && <CheckCircle className="w-3 h-3" />}
                          {invoice.status.charAt(0).toUpperCase() + invoice.status.slice(1)}
                        </span>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-3">
                          {invoice.invoice_url && (
                            <a
                              href={invoice.invoice_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 text-xs flex items-center gap-1 transition-colors duration-200 ease-out"
                            >
                              <ExternalLink className="w-3 h-3" />
                              View
                            </a>
                          )}
                          {invoice.invoice_pdf && (
                            <a
                              href={invoice.invoice_pdf}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 text-xs flex items-center gap-1 transition-colors duration-200 ease-out"
                            >
                              <Download className="w-3 h-3" />
                              PDF
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default PlanBillingPage;
