import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { BudgetCategory, BudgetKind, BudgetTransactionCreate } from "../types";
import { lifeQueryKeys } from "./lifeQueries";
import { relationQueryKeys } from "./relationQueries";

/** The monthly budget (#846). */
export const budgetQueryKeys = {
  all: ["budget"] as const,
  month: (month: string) => ["budget", month] as const,
};

/** One month (`YYYY-MM`). The last month stays on screen while the next one loads. */
export function useBudgetQuery(month: string) {
  return useQuery({
    queryKey: budgetQueryKeys.month(month),
    queryFn: ({ signal }) => api.getBudget(month, signal),
    placeholderData: keepPreviousData,
  });
}

/** A target counts in every month, so every month is read again. */
export function useSetBudgetTargetMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({
      categoryID,
      target,
    }: {
      categoryID: number;
      target: Partial<Pick<BudgetCategory, "kind" | "monthlyAmount">>;
    }) => api.setBudgetTarget(categoryID, target),
    onSuccess: () => client.invalidateQueries({ queryKey: budgetQueryKeys.all }),
  });
}

/** Adds a category, then its kind and target. The category stays if only the second step fails. */
export function useAddBudgetCategoryMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ name, kind, monthlyAmount }: { name: string; kind: BudgetKind; monthlyAmount: number }) => {
      const category = await api.createExpenseCategory(name);
      await api.setBudgetTarget(category.id, { kind, monthlyAmount });
    },
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: budgetQueryKeys.all }),
        client.invalidateQueries({ queryKey: lifeQueryKeys.expenseCategories }),
      ]),
  });
}

export function useLogBudgetTransactionMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (transaction: BudgetTransactionCreate) => api.logBudgetTransaction(transaction),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: budgetQueryKeys.all }),
        client.invalidateQueries({ queryKey: lifeQueryKeys.transactions }),
        client.invalidateQueries({ queryKey: relationQueryKeys.all }),
      ]),
  });
}

/** Chooses or clears a transaction's service (#848). Both records' pages list the link, so they are read again too. */
export function useSetBudgetServiceMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ transactionID, serviceID }: { transactionID: string; serviceID: number | null }) =>
      api.setBudgetService(transactionID, serviceID),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: budgetQueryKeys.all }),
        client.invalidateQueries({ queryKey: relationQueryKeys.all }),
      ]),
  });
}

/** Chooses or clears the account a transaction was paid from (#859). */
export function useSetBudgetAccountMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ transactionID, accountID }: { transactionID: string; accountID: number | null }) =>
      api.setBudgetAccount(transactionID, accountID),
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: budgetQueryKeys.all }),
        client.invalidateQueries({ queryKey: relationQueryKeys.all }),
      ]),
  });
}
