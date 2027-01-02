import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { GemButton, GemTextField, GSelectField } from "@gemsforge/ui-tamagui";
import { isDay, today } from "@gemsforge/engine/table-kit";
import type {
  BudgetAccount,
  BudgetCategory,
  BudgetKind,
  BudgetService,
  BudgetTransactionCreate,
} from "@gemsforge/engine/types";
import { accountOptions, budgetKinds, noAccount, noService, readAmount, serviceOptions } from "./budgetMath";

/** Opens under the month, ready to type in. */
export function LogForm({
  categories,
  services,
  accounts,
  first,
  month,
  pending,
  onLog,
}: {
  categories: readonly BudgetCategory[];
  services: readonly BudgetService[];
  accounts: readonly BudgetAccount[];
  /** The category to start on, when one is open. */
  first?: number;
  month: string;
  pending: boolean;
  onLog: (transaction: BudgetTransactionCreate, category: string) => Promise<boolean>;
}) {
  const itemField = useRef<HTMLInputElement | HTMLTextAreaElement>(null);
  const [item, setItem] = useState("");
  const [amount, setAmount] = useState("");
  const [refund, setRefund] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [service, setService] = useState(noService);
  const [account, setAccount] = useState(noAccount);
  const [day, setDay] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ item?: string; amount?: string; date?: string }>({});
  const category =
    categories.find((option) => String(option.categoryID) === (picked ?? String(first))) ?? categories[0];
  useEffect(() => itemField.current?.focus(), []);
  // A day in the month on screen, so what is logged shows up where the person is looking.
  const now = today();
  const date = day ?? (now.startsWith(month) ? now : `${month}-01`);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = readAmount(amount);
    const problems = {
      ...(item.trim() ? {} : { item: "Enter a description." }),
      ...(value ? {} : { amount: "Enter an amount above zero." }),
      ...(isDay(date) ? {} : { date: "Choose a date." }),
    };
    setErrors(problems);
    if (!value || Object.keys(problems).length > 0) return;
    const logged = await onLog(
      {
        date,
        item: item.trim(),
        categoryID: category.categoryID,
        amount: refund ? -value : value,
        ...(service === noService ? {} : { serviceID: Number(service) }),
        ...(account === noAccount ? {} : { accountID: Number(account) }),
      },
      category.name,
    );
    if (!logged) return;
    setItem("");
    setAmount("");
    setRefund(false);
    setService(noService);
    itemField.current?.focus();
  };

  return (
    <form
      className="life-areas-add budget-card budget-form"
      noValidate
      aria-labelledby="budget-log"
      onSubmit={(event) => void submit(event)}
    >
      <h2 id="budget-log" className="life-areas-heading">
        Log money in or out
      </h2>
      <GemTextField
        ref={itemField}
        label="Description"
        required
        width="medium"
        value={item}
        error={errors.item}
        onChange={(event: ChangeEvent<HTMLInputElement>) => setItem(event.target.value)}
      />
      <GemTextField
        label="Amount"
        required
        inputMode="decimal"
        width="short"
        value={amount}
        error={errors.amount}
        onChange={(event: ChangeEvent<HTMLInputElement>) => setAmount(event.target.value)}
      />
      <GSelectField
        wireframe
        width="medium"
        label="Category"
        required
        value={String(category.categoryID)}
        options={categories.map((option) => ({ value: String(option.categoryID), label: option.name }))}
        onChange={setPicked}
      />
      {services.length > 0 ? (
        <GSelectField
          wireframe
          width="medium"
          label="Service"
          value={service}
          options={serviceOptions(services)}
          onChange={setService}
        />
      ) : null}
      {accounts.some(({ isClosed }) => !isClosed) ? (
        <GSelectField
          wireframe
          width="medium"
          label="Account"
          value={account}
          options={accountOptions(accounts)}
          onChange={setAccount}
        />
      ) : null}
      <GemTextField
        label="Date"
        type="date"
        required
        width="short"
        value={date}
        error={errors.date}
        onChange={(event: ChangeEvent<HTMLInputElement>) => setDay(event.target.value)}
      />
      <label className="budget-check">
        <input type="checkbox" checked={refund} onChange={(event) => setRefund(event.target.checked)} /> Refund
      </label>
      <GemButton type="submit" disabled={pending}>
        {pending ? "Logging…" : "Log it"}
      </GemButton>
    </form>
  );
}

export function AddCategoryForm({
  pending,
  onAdd,
}: {
  pending: boolean;
  onAdd: (category: { name: string; kind: BudgetKind; monthlyAmount: number }) => Promise<boolean>;
}) {
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [kind, setKind] = useState<BudgetKind>("Expense");
  const [errors, setErrors] = useState<{ name?: string; amount?: string }>({});

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const monthlyAmount = amount.trim() === "" ? 0 : readAmount(amount);
    const problems = {
      ...(name.trim() ? {} : { name: "Enter a name." }),
      ...(monthlyAmount === null ? { amount: "Enter an amount, such as 250." } : {}),
    };
    setErrors(problems);
    if (monthlyAmount === null || Object.keys(problems).length > 0) return;
    if (!(await onAdd({ name: name.trim(), kind, monthlyAmount }))) return;
    setName("");
    setAmount("");
  };

  return (
    <form
      className="life-areas-add budget-form"
      noValidate
      aria-labelledby="budget-add"
      onSubmit={(event) => void submit(event)}
    >
      <h2 id="budget-add" className="life-areas-heading">
        Add a category
      </h2>
      <GemTextField
        label="Category name"
        required
        width="medium"
        value={name}
        error={errors.name}
        onChange={(event: ChangeEvent<HTMLInputElement>) => setName(event.target.value)}
      />
      <GemTextField
        label="Monthly target"
        inputMode="decimal"
        width="short"
        value={amount}
        error={errors.amount}
        onChange={(event: ChangeEvent<HTMLInputElement>) => setAmount(event.target.value)}
      />
      <GSelectField
        wireframe
        width="short"
        label="Kind"
        value={kind}
        options={budgetKinds}
        onChange={(value) => setKind(value as BudgetKind)}
      />
      <GemButton type="submit" disabled={pending}>
        {pending ? "Adding…" : "Add category"}
      </GemButton>
    </form>
  );
}
