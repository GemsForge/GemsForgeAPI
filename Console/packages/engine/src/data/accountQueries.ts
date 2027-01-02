import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api";
import type { AccountBalance, FinancialAccountWrite } from "../types";
import { budgetQueryKeys } from "./budgetQueries";
import { relationQueryKeys } from "./relationQueries";

/** Accounts, balances and net worth (#859). One prefix, so any change refreshes every month. */
export const accountQueryKeys = {
  all: ["financial-accounts"] as const,
  overview: (month: string) => ["financial-accounts", "overview", month] as const,
  balances: (accountID: number) => ["financial-accounts", "balances", accountID] as const,
};

/** One month (`YYYY-MM`). The last month stays on screen while the next one loads. */
export function useFinanceOverviewQuery(month: string) {
  return useQuery({
    queryKey: accountQueryKeys.overview(month),
    queryFn: ({ signal }) => api.getFinanceOverview(month, signal),
    placeholderData: keepPreviousData,
  });
}

export function useAccountBalancesQuery(accountID: number) {
  return useQuery({
    queryKey: accountQueryKeys.balances(accountID),
    queryFn: ({ signal }) => api.listAccountBalances(accountID, signal),
  });
}

/** Adds an account, or changes one when it has an ID. The budget and linked records show its name too. */
export function useSaveAccountMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async ({ accountID, account }: { accountID?: number; account: FinancialAccountWrite }) => {
      if (accountID === undefined) await api.createFinancialAccount(account);
      else await api.updateFinancialAccount(accountID, account);
    },
    onSuccess: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: accountQueryKeys.all }),
        client.invalidateQueries({ queryKey: budgetQueryKeys.all }),
        client.invalidateQueries({ queryKey: relationQueryKeys.all }),
      ]),
  });
}

export function useSetBalanceMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ accountID, ...balance }: { accountID: number } & Pick<AccountBalance, "date" | "amount">) =>
      api.setAccountBalance(accountID, balance),
    onSuccess: () => client.invalidateQueries({ queryKey: accountQueryKeys.all }),
  });
}

export function useRemoveBalanceMutation() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ accountID, balanceID }: { accountID: number; balanceID: number }) =>
      api.removeAccountBalance(accountID, balanceID),
    onSuccess: () => client.invalidateQueries({ queryKey: accountQueryKeys.all }),
  });
}
