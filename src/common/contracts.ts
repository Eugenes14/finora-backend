export type TxType = 'income' | 'expense' | 'transfer';
export type CategoryId =
  | 'food'
  | 'transport'
  | 'shopping'
  | 'others'
  | 'salary'
  | 'freelance'
  | 'income_other'
  | 'transfer';
export type ProviderId =
  | 'bca'
  | 'mandiri'
  | 'bri'
  | 'bni'
  | 'gopay'
  | 'ovo'
  | 'dana'
  | 'shopeepay';
export type AccountType = 'bank' | 'ewallet';
export type AccountStatus =
  | 'pending'
  | 'connected'
  | 'needs_reauth'
  | 'error'
  | 'disconnected';
export type TransactionSource = 'provider' | 'manual';
export type ThemePreference = 'light' | 'dark';
export type SummaryFrequency = 'off' | 'daily' | 'weekly' | 'monthly';
export type BudgetStatus = 'active' | 'inactive';
export type GoalStatus = 'active' | 'achieved' | 'cancelled';
export type BillFrequency = 'weekly' | 'monthly' | 'yearly';
export type BillStatus = 'active' | 'inactive' | 'archived';
export type NotificationType = 'budget' | 'bill' | 'goal' | 'sync' | 'summary';

export type PublicUser = {
  id: string;
  displayName: string;
  email: string;
  createdAt: string;
};

export type ActiveSession = {
  id: string;
  device: string;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
};

export type AuditEvent = {
  id: string;
  action: string;
  details: Record<string, unknown>;
  createdAt: string;
};

export type UserPreferences = {
  userId: string;
  currency: 'IDR';
  timezone: string;
  theme: ThemePreference;
  notifyBudget: boolean;
  notifyBills: boolean;
  notifyGoals: boolean;
  notifySync: boolean;
  notifyEmail: boolean;
  summaryFrequency: SummaryFrequency;
  billReminderDays: number;
  lastCloudSyncAt: string | null;
};

export type Account = {
  id: string;
  userId: string;
  provider: ProviderId;
  providerRef: string;
  displayName: string;
  accountType: AccountType;
  status: AccountStatus;
  balance: number | null;
  currency: 'IDR';
  lastSyncedAt: string | null;
  connectedAt: string;
};

export type Transaction = {
  id: string;
  userId: string;
  accountId: string | null;
  counterAccountId: string | null;
  providerTxnId: string | null;
  type: TxType;
  categoryId: CategoryId;
  description: string;
  amount: number;
  currency: 'IDR';
  occurredAt: string;
  source: TransactionSource;
  createdAt: string;
  updatedAt: string;
  edited: boolean;
};

export type TransactionAuditChange = {
  field: 'category' | 'description';
  from: string;
  to: string;
};

export type TransactionAudit = {
  id: string;
  transactionId: string;
  userId: string;
  changes: TransactionAuditChange[];
  changedAt: string;
};

export type SyncLog = {
  id: string;
  userId: string;
  accountId: string;
  startedAt: string;
  finishedAt: string | null;
  status: 'success' | 'failed';
  recordsReceived: number;
  recordsImported: number;
  recordsSkipped: number;
  errorMessage: string | null;
};

export type Budget = {
  id: string;
  userId: string;
  name: string;
  categoryId: CategoryId | null;
  amountLimit: number;
  periodStart: string;
  periodEnd: string;
  status: BudgetStatus;
  createdAt: string;
  updatedAt: string;
};

export type SavingsGoal = {
  id: string;
  userId: string;
  name: string;
  targetAmount: number;
  currentAmount: number;
  targetDate: string | null;
  icon: string;
  status: GoalStatus;
  createdAt: string;
  updatedAt: string;
};

export type RecurringBill = {
  id: string;
  userId: string;
  name: string;
  amount: number;
  categoryId: CategoryId;
  frequency: BillFrequency;
  nextDueAt: string;
  accountId: string | null;
  reminderEnabled: boolean;
  status: BillStatus;
  createdAt: string;
  updatedAt: string;
};

export type BillPayment = {
  id: string;
  userId: string;
  billId: string;
  amount: number;
  paidAt: string;
  transactionId: string | null;
};

export type AppNotification = {
  id: string;
  userId: string;
  type: NotificationType;
  title: string;
  body: string;
  href: string | null;
  readAt: string | null;
  dedupeKey: string;
  createdAt: string;
};

export type ReportPayload = {
  totalIncome: number;
  totalExpense: number;
  netCashFlow: number;
  transactionCount: number;
  categories: Array<{ categoryId: CategoryId; amount: number; percentage: number }>;
  trend: Array<{ label: string; date: string; balance: number }>;
};

export type Report = {
  id: string;
  userId: string;
  periodStart: string;
  periodEnd: string;
  label: string;
  payload: ReportPayload;
  generatedAt: string;
};
