import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { GemButton, GemTextField, GSelectField } from "@gemsforge/ui-tamagui";
import { isDay } from "@gemsforge/engine/table-kit";
import type { FinancialAccount, FinancialAccountKind, FinancialAccountWrite } from "@gemsforge/engine/types";
import { accountKinds, isOwed, readBalance } from "./accountText";

type Field = HTMLInputElement | HTMLTextAreaElement;
type Change = ChangeEvent<HTMLInputElement>;

/** Adds an account, or changes one. Opens ready to type in. */
export function AccountForm({
  account,
  pending,
  onSave,
}: {
  account?: FinancialAccount;
  pending: boolean;
  onSave: (account: FinancialAccountWrite) => Promise<boolean>;
}) {
  const nameField = useRef<Field>(null);
  const [name, setName] = useState(account?.name ?? "");
  const [institution, setInstitution] = useState(account?.institution ?? "");
  const [kind, setKind] = useState<FinancialAccountKind>(account?.kind ?? "Cash");
  const [closedOn, setClosedOn] = useState(account?.closedOn ?? "");
  const [errors, setErrors] = useState<{ name?: string; closedOn?: string }>({});
  useEffect(() => nameField.current?.focus(), []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const problems = {
      ...(name.trim() ? {} : { name: "Enter a name." }),
      ...(closedOn === "" || isDay(closedOn) ? {} : { closedOn: "Choose a date, or clear it." }),
    };
    setErrors(problems);
    if (Object.keys(problems).length > 0) return;
    const saved = await onSave({
      name: name.trim(),
      institution: institution.trim() || null,
      kind,
      closedOn: closedOn || null,
    });
    if (!saved || account) return;
    setName("");
    setInstitution("");
    nameField.current?.focus();
  };

  return (
    <form
      className="life-areas-add budget-card budget-form"
      noValidate
      aria-labelledby="account-form"
      onSubmit={(event) => void submit(event)}
    >
      <h2 id="account-form" className="life-areas-heading">
        {account ? `Edit ${account.name}` : "Add an account"}
      </h2>
      <GemTextField
        ref={nameField}
        label="Account name"
        required
        width="medium"
        value={name}
        error={errors.name}
        onChange={(event: Change) => setName(event.target.value)}
      />
      <GemTextField
        label="Bank or lender"
        width="medium"
        value={institution}
        onChange={(event: Change) => setInstitution(event.target.value)}
      />
      <GSelectField
        wireframe
        width="short"
        label="Group"
        value={kind}
        options={accountKinds.map(({ value, label }) => ({ value, label }))}
        onChange={(value) => setKind(value as FinancialAccountKind)}
      />
      {account ? (
        <GemTextField
          label="Closed on"
          type="date"
          width="short"
          value={closedOn}
          error={errors.closedOn}
          onChange={(event: Change) => setClosedOn(event.target.value)}
        />
      ) : null}
      <GemButton type="submit" disabled={pending}>
        {pending ? "Saving…" : account ? "Save" : "Add account"}
      </GemButton>
      <p className="budget-note account-form-note">
        {account
          ? "To close the account, choose the day it closed. Clear the date to open it again."
          : "Use a name you'll recognize. Leave out the full account or card number."}
      </p>
    </form>
  );
}

/** A balance and the day it was true. A second one for the same day replaces the first. */
export function BalanceForm({
  account,
  day,
  pending,
  onSave,
}: {
  account: FinancialAccount;
  /** The date to start on. */
  day: string;
  pending: boolean;
  onSave: (balance: { date: string; amount: number }) => Promise<boolean>;
}) {
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(day);
  const [errors, setErrors] = useState<{ amount?: string; date?: string }>({});

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const value = readBalance(amount);
    const problems = {
      ...(value === null ? { amount: "Enter an amount, such as 250." } : {}),
      ...(isDay(date) ? {} : { date: "Choose a date." }),
    };
    setErrors(problems);
    if (value === null || Object.keys(problems).length > 0) return;
    if (await onSave({ date, amount: value })) setAmount("");
  };

  return (
    <form
      className="life-areas-add budget-form"
      noValidate
      aria-label={`Balance of ${account.name}`}
      onSubmit={(event) => void submit(event)}
    >
      <GemTextField
        label={isOwed(account.kind) ? "Amount you owe" : "Balance"}
        required
        width="short"
        value={amount}
        error={errors.amount}
        onChange={(event: Change) => setAmount(event.target.value)}
      />
      <GemTextField
        label="On"
        type="date"
        required
        width="short"
        value={date}
        error={errors.date}
        onChange={(event: Change) => setDate(event.target.value)}
      />
      <GemButton type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save balance"}
      </GemButton>
    </form>
  );
}
