export const BUDGET_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;

export type BudgetStatus = (typeof BUDGET_STATUSES)[number];

export const BUDGET_DECISIONS = ['APPROVED', 'REJECTED'] as const satisfies readonly BudgetStatus[];

export type BudgetDecision = (typeof BUDGET_DECISIONS)[number];
