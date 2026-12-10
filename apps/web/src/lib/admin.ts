/** Shared helpers for the administrator dashboard pages (Prompt 6A). Data always comes from the API; nothing here is mock data. */
export const PAGE_SIZE = 25;

/** Builds a query string from the non-empty values only. */
export const query = (params: Record<string, string | number | undefined>): string => {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') sp.set(k, String(v));
  const s = sp.toString();
  return s ? `?${s}` : '';
};

export interface Paged { total: number; limit: number; offset: number }
export interface AdminUser { id: string; email: string; displayName: string; role: string; createdAt: string; premium?: boolean }
export interface AdminSubscriptionRow { id: string; user: { id: string; email: string; name: string }; tier: string; plan: string | null; source: string; status: 'active' | 'grace' | 'expired' | 'cancelled'; hasAccess: boolean; periodEnd: string; cancelAtPeriodEnd: boolean }
export interface AdminPurchaseRow { id: string; status: string; source: string; amountMinor: number; currency: string; createdAt: string; completedAt: string | null; entitled: boolean; revokedAt: string | null; revokeReason: string | null; user: { id: string; email: string; name: string }; product: { id: string; name: string }; downloads: number; lastDownloadAt: string | null }
export interface AuditEntry { id: string; action: string; entityType: string; entityId: string | null; at: string; actor: { id: string; email: string | null; name: string | null } | null; data: Record<string, unknown> }
export interface DashboardSummary {
  users: { total: number; activeSuspensions: number; activeMutes: number };
  subscriptions: { active: number };
  payments: Record<string, number>; signals: Record<string, number>; rooms: { active: number; archived: number };
  reports: { open: number; resolved: number; dismissed: number };
  products: Record<string, number>; purchases: Record<string, number>; licenses: Record<string, number>; reviews: Record<string, number>;
  audit: { last24h: number };
}
export interface AdminUserDetail {
  user: AdminUser & { country: string | null; tradingExperience: string | null };
  subscriptions: { tier: string; plan: string | null; status: string; periodEnd: string; source: string }[];
  restrictions: { muted: { reason: string; expiresAt: string | null } | null; suspended: { reason: string; expiresAt: string | null } | null };
  counts: { payments: number; purchases: number; licenses: number };
  recentActivity: { id: string; action: string; at: string }[];
}
export const ROLE_OPTIONS = ['free', 'moderator', 'admin'] as const;
export const n = (v: number | undefined) => v ?? 0;
export const fmtDateTime = (iso: string) => new Date(iso).toLocaleString(undefined, { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
