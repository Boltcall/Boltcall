export type PlanChoice = { plan: 'starter' | 'pro'; interval: 'monthly' | 'yearly' };

// A signup preference is only a display hint. Subscription state controls access.
export function readPlanChoice(value: unknown): PlanChoice | null {
  if (!value || typeof value !== 'object') return null;
  const { plan, interval } = value as Partial<PlanChoice>;
  if ((plan !== 'starter' && plan !== 'pro') || (interval !== 'monthly' && interval !== 'yearly')) return null;
  return { plan, interval };
}

export function signupForPlan(plan: string, interval: string) {
  return readPlanChoice({ plan, interval })
    ? `/signup?redirect=/setup&plan=${plan}&interval=${interval}`
    : '/book-a-call';
}
