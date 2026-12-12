/**
 * Subscription status helpers for the admin panel.
 *
 * The stored `subscriptionTier` field is the last tier that was granted — it is
 * only downgraded to `free` when the app next calls /identifyUser (the backend
 * has no scheduled expiry job). Rendering that raw field made expired plans
 * look active in the admin panel, so every admin surface resolves the live
 * status from `subscriptionTier` + `subscriptionEndDate` at render time.
 */

export type SubscriptionTier = 'free' | 'weekly' | 'monthly' | 'lifetime';

const PAID_TIERS: SubscriptionTier[] = ['weekly', 'monthly', 'lifetime'];

/** Firestore Timestamp, JS Date, or nothing. */
type DateLike = { toDate?: () => Date } | Date | null | undefined;

export interface SubscriptionLike {
  subscriptionTier?: string | null;
  subscriptionEndDate?: DateLike;
}

export interface SubscriptionStatus {
  /** Raw tier stored on the user document. */
  tier: SubscriptionTier;
  /** Tier that is actually in effect right now (expired plans become `free`). */
  effectiveTier: SubscriptionTier;
  endDate: Date | null;
  isExpired: boolean;
  isLifetime: boolean;
  /**
   * A paid weekly/monthly plan with no end date stored. Legacy grants (before
   * the end date was written) never auto-expire, so the admin should flag it.
   */
  missingEndDate: boolean;
  /** Whole days left in the current period, or null when not applicable. */
  daysRemaining: number | null;
}

function toDate(value: DateLike): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value.toDate === 'function') {
    const date = value.toDate();
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

/** Resolve the live subscription status for a user document. */
export function resolveSubscription(
  user: SubscriptionLike,
  now: Date = new Date()
): SubscriptionStatus {
  const raw = (user.subscriptionTier || 'free').toLowerCase();
  const tier = (PAID_TIERS.includes(raw as SubscriptionTier) ? raw : 'free') as SubscriptionTier;

  const endDate = toDate(user.subscriptionEndDate);
  const isLifetime = tier === 'lifetime';
  const missingEndDate = tier !== 'free' && !isLifetime && endDate === null;
  const isExpired =
    tier !== 'free' &&
    !isLifetime &&
    endDate !== null &&
    endDate.getTime() <= now.getTime();

  const daysRemaining =
    endDate !== null && !isExpired
      ? Math.max(0, Math.ceil((endDate.getTime() - now.getTime()) / 86_400_000))
      : null;

  return {
    tier,
    effectiveTier: isExpired ? 'free' : tier,
    endDate,
    isExpired,
    isLifetime,
    missingEndDate,
    daysRemaining,
  };
}

/** "Nov 12, 2026" — stable between server and client renders (fixed locale). */
export function formatPlanDate(date: Date): string {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/** Short human label for the plan card / tier column. */
export function describeSubscription(status: SubscriptionStatus): string {
  if (status.isLifetime) return 'Lifetime — never expires';
  if (status.isExpired && status.endDate) return `Expired ${formatPlanDate(status.endDate)}`;
  if (status.missingEndDate) return 'No expiry date set';
  if (status.endDate) {
    const days = status.daysRemaining ?? 0;
    return `Ends ${formatPlanDate(status.endDate)} · ${days} ${days === 1 ? 'day' : 'days'} left`;
  }
  return 'No active plan';
}
