import { useId, useState, type FormEvent } from "react";
import { presentError } from "@gemsforge/engine/components/errorPresentation";
import {
  useCreateSchemaPageRecordMutation,
  usePatchSchemaPageRecordMutation,
} from "@gemsforge/engine/data/workflowQueries";
import { formatRecordNumber } from "@gemsforge/engine/table-kit/numberFormatters";
import {
  currentTarget,
  sameUnit,
  suggestedMeasures,
  wellnessTable,
  type WellnessEntry,
} from "@gemsforge/engine/features/health/wellnessLog";

export interface WellnessFormProps {
  kind: "entry" | "target";
  today: string;
  /** Loaded entries and targets: they suggest names and units, and tell a target which row to replace. */
  known: WellnessEntry[];
}

/** Adds an entry, or sets a target from today on. A target set twice in one day replaces that day's row. */
export function WellnessForm({ kind, today, known }: WellnessFormProps) {
  const listID = useId();
  const create = useCreateSchemaPageRecordMutation(wellnessTable);
  const patch = usePatchSchemaPageRecordMutation(wellnessTable);
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("");
  const [quantity, setQuantity] = useState("");
  const [date, setDate] = useState<string | null>(null);
  const [source, setSource] = useState<"you-logged" | "measured">("you-logged");
  const [done, setDone] = useState("");
  const isTarget = kind === "target";
  const pending = create.isPending || patch.isPending;
  const error = create.error ?? patch.error;

  const unitFor = (measure: string) =>
    known.find((item) => sameUnit(item.name, measure))?.unit ??
    suggestedMeasures.find((item) => sameUnit(item.name, measure))?.unit;
  const names = [...suggestedMeasures, ...known].reduce<string[]>(
    (list, item) => (list.some((other) => sameUnit(other, item.name)) ? list : [...list, item.name]),
    [],
  );

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    create.reset();
    patch.reset();
    setDone("");
    const values = {
      Title: name.trim(),
      EntryDate: isTarget ? today : (date ?? today),
      Quantity: Number(quantity),
      Unit: unit.trim(),
      Source: isTarget ? "your-target" : source,
    };
    const replaced = isTarget
      ? currentTarget(
          known.filter((item) => item.source === "your-target"),
          name,
          today,
        )
      : undefined;
    try {
      if (replaced?.date === today) await patch.mutateAsync({ recordID: replaced.id, values });
      else await create.mutateAsync(values);
    } catch {
      return; // the mutation keeps the error, and the fields keep what was typed
    }
    setQuantity("");
    setDone(`Saved ${values.Title}: ${formatRecordNumber(values.Quantity)} ${values.Unit}.`);
  };

  return (
    <form
      className="gem-form"
      aria-label={isTarget ? "Set a target" : "Add an entry"}
      onSubmit={(event) => void submit(event)}
    >
      <label>
        What
        <input
          list={listID}
          required
          pattern=".*\S.*"
          maxLength={60}
          placeholder="Water"
          value={name}
          onChange={(event) => {
            const next = event.target.value;
            const suggested = unitFor(next);
            if (suggested && (!unit || unit === unitFor(name))) setUnit(suggested);
            setName(next);
          }}
        />
      </label>
      <datalist id={listID}>
        {names.map((item) => (
          <option key={item} value={item} />
        ))}
      </datalist>
      <div className="gem-form-pair">
        <label>
          {isTarget ? "Target for a day" : "How much"}
          <input
            type="number"
            required
            min={0}
            step="any"
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
          />
        </label>
        <label>
          Unit
          <input
            required
            pattern=".*\S.*"
            maxLength={20}
            placeholder="cups"
            value={unit}
            onChange={(event) => setUnit(event.target.value)}
          />
        </label>
      </div>
      {isTarget ? null : (
        <>
          <label>
            Day
            <input
              type="date"
              required
              max={today}
              value={date ?? today}
              onChange={(event) => setDate(event.target.value === today ? null : event.target.value)}
            />
          </label>
          <fieldset className="gem-health-sources">
            <legend>Where the number comes from</legend>
            {(
              [
                ["you-logged", "I'm logging it"],
                ["measured", "A device measured it"],
              ] as const
            ).map(([value, label]) => (
              <label key={value} className="gem-choice">
                <input type="radio" name="source" checked={source === value} onChange={() => setSource(value)} />
                {label}
              </label>
            ))}
          </fieldset>
        </>
      )}
      {error ? <p role="alert">Not saved. {presentError(error).message}</p> : null}
      <div className="gem-actions">
        <button type="submit" className="gem-room-button" disabled={pending}>
          {isTarget ? "Set target" : "Add entry"}
        </button>
        <span role="status">{done}</span>
      </div>
    </form>
  );
}
