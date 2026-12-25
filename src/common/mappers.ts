import type {
  Account,
  AccountStatus,
  AccountType,
  AppNotification,
  BillFrequency,
  BillPayment,
  BillStatus,
  Budget,
  BudgetStatus,
  CategoryId,
  GoalStatus,
  NotificationType,
  ProviderId,
  PublicUser,
  RecurringBill,
  Report,
  ReportPayload,
  SavingsGoal,
  SummaryFrequency,
  SyncLog,
  ThemePreference,
  Transaction,
  TransactionAudit,
  TransactionAuditChange,
  TransactionSource,
  TxType,
  UserPreferences,
} from './contracts';

export function iso(value: Date | string): string {
  return (value instanceof Date ? value : new Date(value)).toISOString();
}

export function isoOrNull(value: Date | string | null): string | null {
  return value === null ? null : iso(value);
}

export function toNumber(value: string | number): number {
  return Number(value);
}

export function toNumberOrNull(value: string | number | null): number | null {
  return value === null ? null : Number(value);
}

export type UserRow = {
  id: string;
  display_name: string;
  email: string;
  created_at: Date | string;
};

export function mapUserRow(row: UserRow): PublicUser {
  return {
    id: row.id,
    displayName: row.display_name,
    email: row.email,
    createdAt: iso(row.created_at),
  };
}

export type PreferencesRow = {
  user_id: string;
  currency: 'IDR';
  timezone: string;
  theme: ThemePreference;
  notify_budget: boolean;
  notify_bills: boolean;
  notify_goals: boolean;
  notify_sync: boolean;
  notify_email: boolean;
  summary_frequency: SummaryFrequency;
  bill_reminder_days: number;
  last_cloud_sync_at: Date | string | null;
};

export function mapPreferencesRow(row: PreferencesRow): UserPreferences {
  return {
    userId: row.user_id,
    currency: row.currency,
    timezone: row.timezone,
    theme: row.theme,
    notifyBudget: row.notify_budget,
    notifyBills: row.notify_bills,
    notifyGoals: row.notify_goals,
    notifySync: row.notify_sync,
    notifyEmail: row.notify_email ?? true,
    summaryFrequency: row.summary_frequency,
    billReminderDays: row.bill_reminder_days,
    lastCloudSyncAt: isoOrNull(row.last_cloud_sync_at),
  };
}

export type AccountRow = {
  id: string;
  user_id: string;
  provider: ProviderId;
  provider_ref: string;
  display_name: string;
  account_type: AccountType;
  status: AccountStatus;
  balance: string | number | null;
  currency: 'IDR';
  last_synced_at: Date | string | null;
  connected_at: Date | string;
};

export function mapAccountRow(row: AccountRow): Account {
  return {
    id: row.id,
    userId: row.user_id,
    provider: row.provider,
    providerRef: row.provider_ref,
    displayName: row.display_name,
    accountType: row.account_type,
    status: row.status,
    balance: toNumberOrNull(row.balance),
    currency: row.currency,
    lastSyncedAt: isoOrNull(row.last_synced_at),
    connectedAt: iso(row.connected_at),
  };
}

export type TransactionRow = {
  id: string;
  user_id: string;
  account_id: string | null;
  counter_account_id: string | null;
  provider_txn_id: string | null;
  type: TxType;
  category_id: CategoryId;
  description: string;
  amount: string | number;
  currency: 'IDR';
  occurred_at: Date | string;
  source: TransactionSource;
  created_at: Date | string;
  updated_at: Date | string;
  edited: boolean;
};

export function mapTransactionRow(row: TransactionRow): Transaction {
  return {
    id: row.id,
    userId: row.user_id,
    accountId: row.account_id,
    counterAccountId: row.counter_account_id,
    providerTxnId: row.provider_txn_id,
    type: row.type,
    categoryId: row.category_id,
    description: row.description,
    amount: toNumber(row.amount),
    currency: row.currency,
    occurredAt: iso(row.occurred_at),
    source: row.source,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    edited: row.edited,
  };
}

export type TransactionAuditRow = {
  id: string;
  transaction_id: string;
  user_id: string;
  changes: TransactionAuditChange[] | string;
  changed_at: Date | string;
};

export function mapTransactionAuditRow(
  row: TransactionAuditRow,
): TransactionAudit {
  return {
    id: row.id,
    transactionId: row.transaction_id,
    userId: row.user_id,
    changes:
      typeof row.changes === 'string'
        ? (JSON.parse(row.changes) as TransactionAuditChange[])
        : row.changes,
    changedAt: iso(row.changed_at),
  };
}

export type SyncLogRow = {
  id: string;
  user_id: string;
  account_id: string;
  started_at: Date | string;
  finished_at: Date | string | null;
  status: 'success' | 'failed';
  records_received: number;
  records_imported: number;
  records_skipped: number;
  error_message: string | null;
};

export function mapSyncLogRow(row: SyncLogRow): SyncLog {
  return {
    id: row.id,
    userId: row.user_id,
    accountId: row.account_id,
    startedAt: iso(row.started_at),
    finishedAt: isoOrNull(row.finished_at),
    status: row.status,
    recordsReceived: row.records_received,
    recordsImported: row.records_imported,
    recordsSkipped: row.records_skipped,
    errorMessage: row.error_message,
  };
}

export type CategoryRow = {
  id: CategoryId;
  name: string;
  type: TxType;
  color: string;
  soft_color: string;
  is_system?: boolean;
};

export type CategoryView = {
  id: CategoryId;
  label: string;
  type: TxType;
  color: string;
  soft: string;
  isSystem: boolean;
};

export function mapCategoryRow(row: CategoryRow): CategoryView {
  return {
    id: row.id,
    label: row.name,
    type: row.type,
    color: row.color,
    soft: row.soft_color,
    isSystem: row.is_system ?? true,
  };
}

export type BudgetRow = {
  id: string;
  user_id: string;
  name: string;
  category_id: CategoryId | null;
  amount_limit: string | number;
  period_start: Date | string;
  period_end: Date | string;
  status: BudgetStatus;
  created_at: Date | string;
  updated_at: Date | string;
};

export function mapBudgetRow(row: BudgetRow): Budget {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    categoryId: row.category_id,
    amountLimit: toNumber(row.amount_limit),
    periodStart: iso(row.period_start),
    periodEnd: iso(row.period_end),
    status: row.status,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export type SavingsGoalRow = {
  id: string;
  user_id: string;
  name: string;
  target_amount: string | number;
  current_amount: string | number;
  target_date: Date | string | null;
  icon: string;
  status: GoalStatus;
  created_at: Date | string;
  updated_at: Date | string;
};

export function mapSavingsGoalRow(row: SavingsGoalRow): SavingsGoal {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    targetAmount: toNumber(row.target_amount),
    currentAmount: toNumber(row.current_amount),
    targetDate: isoOrNull(row.target_date),
    icon: row.icon,
    status: row.status,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export type RecurringBillRow = {
  id: string;
  user_id: string;
  name: string;
  amount: string | number;
  category_id: CategoryId;
  frequency: BillFrequency;
  next_due_at: Date | string;
  account_id: string | null;
  reminder_enabled: boolean;
  status: BillStatus;
  created_at: Date | string;
  updated_at: Date | string;
};

export function mapRecurringBillRow(row: RecurringBillRow): RecurringBill {
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    amount: toNumber(row.amount),
    categoryId: row.category_id,
    frequency: row.frequency,
    nextDueAt: iso(row.next_due_at),
    accountId: row.account_id,
    reminderEnabled: row.reminder_enabled,
    status: row.status,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

export type BillPaymentRow = {
  id: string;
  user_id: string;
  bill_id: string;
  amount: string | number;
  paid_at: Date | string;
  transaction_id: string | null;
};

export function mapBillPaymentRow(row: BillPaymentRow): BillPayment {
  return {
    id: row.id,
    userId: row.user_id,
    billId: row.bill_id,
    amount: toNumber(row.amount),
    paidAt: iso(row.paid_at),
    transactionId: row.transaction_id,
  };
}

export type NotificationRow = {
  id: string;
  user_id: string;
  type: NotificationType;
  title: string;
  body: string;
  href: string | null;
  read_at: Date | string | null;
  dedupe_key: string;
  created_at: Date | string;
};

export function mapNotificationRow(row: NotificationRow): AppNotification {
  return {
    id: row.id,
    userId: row.user_id,
    type: row.type,
    title: row.title,
    body: row.body,
    href: row.href,
    readAt: isoOrNull(row.read_at),
    dedupeKey: row.dedupe_key,
    createdAt: iso(row.created_at),
  };
}

export type ReportRow = {
  id: string;
  user_id: string;
  period_start: Date | string;
  period_end: Date | string;
  label: string;
  payload: ReportPayload | string;
  generated_at: Date | string;
};

export function mapReportRow(row: ReportRow): Report {
  return {
    id: row.id,
    userId: row.user_id,
    periodStart: iso(row.period_start),
    periodEnd: iso(row.period_end),
    label: row.label,
    payload:
      typeof row.payload === 'string'
        ? (JSON.parse(row.payload) as ReportPayload)
        : row.payload,
    generatedAt: iso(row.generated_at),
  };
}
