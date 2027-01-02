import { useState } from "react";
import { GemButton, GSelectField } from "@gemsforge/ui-tamagui";
import type { BankFilePreview, BankLine, BudgetCategory, BudgetService } from "@gemsforge/engine/types";
import { Card } from "../budget/BudgetCards";
import { money } from "../budget/budgetMath";
import { fullDay } from "./accountText";
import { categoryOptions, decide, plural, signedMoney, type Choices, type LineGroup } from "./importText";

/** Possible matches and new entries, for a file (#850) or a linked bank (#851). */
export function LineReview({
  preview,
  choices,
  onChange,
  categories,
  services,
}: {
  preview: BankFilePreview;
  choices: Choices;
  onChange: (choices: Choices) => void;
  categories: readonly BudgetCategory[];
  services: readonly BudgetService[];
}) {
  const plan = decide(preview, choices);
  const possible = preview.lines.filter(({ status }) => status === "Possible");
  return (
    <>
      {possible.length > 0 ? (
        <PossibleMatches
          lines={possible}
          choices={choices}
          onChoose={(lines, choice) =>
            onChange({
              ...choices,
              matches: new Map([...choices.matches, ...lines.map(({ line }) => [line, choice] as const)]),
              skipped: new Set([...choices.skipped].filter((skip) => !lines.some(({ line }) => line === skip))),
            })
          }
        />
      ) : null}
      <NewEntries
        groups={plan.groups}
        skipped={choices.skipped}
        categories={categories}
        services={services}
        uncategorized={plan.uncategorized}
        onCategory={(groups, categoryID) =>
          onChange({
            ...choices,
            categories: new Map([...choices.categories, ...groups.map(({ key }) => [key, categoryID] as const)]),
          })
        }
        onSkip={(lines, skip) => {
          const skipped = new Set(choices.skipped);
          for (const { line } of lines) {
            if (skip) skipped.add(line);
            else skipped.delete(line);
          }
          onChange({ ...choices, skipped });
        }}
      />
    </>
  );
}

const pageSize = 40;

/** Entries that may already be here. Each one is the owner's to decide, one by one or all at once. */
function PossibleMatches({
  lines,
  choices,
  onChoose,
}: {
  lines: readonly BankLine[];
  choices: Choices;
  onChoose: (lines: readonly BankLine[], choice: "Same" | "Add") => void;
}) {
  const [shown, setShown] = useState(pageSize);
  return (
    <Card
      id="possible"
      title="Possible matches"
      note={plural(lines.length, "entry", "entries")}
      action={
        lines.length > 1 ? (
          <span className="import-actions">
            <GemButton variant="quiet" tone="secondary" onClick={() => onChoose(lines, "Same")}>
              <span className="budget-icon">All the same</span>
            </GemButton>
            <GemButton variant="quiet" tone="secondary" onClick={() => onChoose(lines, "Add")}>
              <span className="budget-icon">Add all</span>
            </GemButton>
          </span>
        ) : null
      }
    >
      <p className="budget-message">
        You have an entry with the same amount within 5 days. Choose <strong>Same entry</strong> to keep the one you
        have, or <strong>Add it</strong> if they are two different ones.
      </p>
      <div className="import-pane" role="region" aria-labelledby="budget-possible" tabIndex={0}>
        <ul className="import-list">
          {lines.slice(0, shown).map((line) => (
            <li key={line.line} className="import-match">
              <fieldset>
                <legend>
                  <strong>{line.description}</strong> {signedMoney(line.amount)} on {fullDay(line.date)}
                </legend>
                <p className="budget-note">
                  You have: {line.match!.item}, {money(line.match!.amount)} on {fullDay(line.match!.date)}
                  {line.match!.otherAccount
                    ? `, in ${line.match!.otherAccount}. It may be the other side of this transfer.`
                    : line.match!.category
                      ? `, in ${line.match!.category}.`
                      : "."}
                </p>
                <span className="import-choices">
                  {(
                    [
                      ["Same", "Same entry"],
                      ["Add", "Add it"],
                    ] as const
                  ).map(([choice, label]) => (
                    <label key={choice}>
                      <input
                        type="radio"
                        name={`match-${line.line}`}
                        checked={choices.matches.get(line.line) === choice}
                        onChange={() => onChoose([line], choice)}
                      />{" "}
                      {label}
                    </label>
                  ))}
                </span>
              </fieldset>
            </li>
          ))}
        </ul>
        <ShowMore shown={shown} total={lines.length} onMore={() => setShown(shown + pageSize)} />
      </div>
    </Card>
  );
}

function ShowMore({ shown, total, onMore }: { shown: number; total: number; onMore: () => void }) {
  return total > shown ? (
    <GemButton variant="quiet" tone="secondary" onClick={onMore}>
      <span className="budget-icon">Show {Math.min(pageSize, total - shown)} more</span>
    </GemButton>
  ) : null;
}

/** What will be added. Lines that read alike share a row and a category. */
function NewEntries({
  groups,
  skipped,
  categories,
  services,
  uncategorized,
  onCategory,
  onSkip,
}: {
  groups: readonly LineGroup[];
  skipped: ReadonlySet<number>;
  categories: readonly BudgetCategory[];
  services: readonly BudgetService[];
  uncategorized: number;
  onCategory: (groups: readonly LineGroup[], categoryID: number) => void;
  onSkip: (lines: readonly BankLine[], skip: boolean) => void;
}) {
  const [shown, setShown] = useState(pageSize);
  const options = categoryOptions(categories);
  const isIn = ({ line }: BankLine) => !skipped.has(line);
  const open = groups.filter((group) => group.categoryID === undefined && group.lines.some(isIn));
  return (
    <Card
      id="new"
      title="New entries"
      note={plural(
        groups.reduce((sum, { lines }) => sum + lines.filter(isIn).length, 0),
        "entry",
        "entries",
      )}
    >
      {groups.length === 0 ? <p className="budget-message">No new entries.</p> : null}
      {open.length > 1 ? (
        <GSelectField
          wireframe
          width="medium"
          label={`Category for the ${uncategorized} without one`}
          value=""
          options={options}
          onChange={(value) => onCategory(open, Number(value))}
        />
      ) : null}
      {groups.length > 0 ? (
        <div className="import-pane" role="region" aria-labelledby="budget-new" tabIndex={0}>
          <ul className="import-list">
            {groups.slice(0, shown).map((group) => {
              const [first] = group.lines;
              const isOut = !group.lines.some(isIn);
              const kind = categories.find(({ categoryID }) => categoryID === group.categoryID)?.kind;
              const service = services.find(({ serviceID }) => serviceID === group.serviceID);
              const many = group.lines.length > 1;
              return (
                <li key={group.key} className={isOut ? "import-group is-out" : "import-group"}>
                  <div className="import-group-head">
                    <label className="import-include">
                      <input
                        type="checkbox"
                        checked={group.lines.every(isIn)}
                        ref={(box) => {
                          if (box) box.indeterminate = !isOut && !group.lines.every(isIn);
                        }}
                        onChange={(event) => onSkip(group.lines, !event.target.checked)}
                      />
                      <span className="import-name">
                        {first.description}
                        <span className="budget-note import-sub">
                          {many ? plural(group.lines.length, "entry", "entries") : fullDay(first.date)}
                          {isOut ? " · left out" : ""}
                          {service && !isOut ? ` · service: ${service.name}` : ""}
                        </span>
                      </span>
                    </label>
                    <span className="import-amount">{signedMoney(group.total)}</span>
                    {isOut ? null : (
                      <GSelectField
                        wireframe
                        width="medium"
                        density="compact"
                        showLabel={false}
                        label={`Category for ${first.description}`}
                        containerClassName="import-category"
                        value={group.categoryID === undefined ? "" : String(group.categoryID)}
                        options={options}
                        onChange={(value) => onCategory([group], Number(value))}
                      />
                    )}
                  </div>
                  {group.looksLikeTransfer && !isOut && kind !== "Transfer" ? (
                    <p className="budget-note">
                      This looks like money moved between accounts or a card payment. Choose a Transfer category so it
                      doesn’t count as spending.
                    </p>
                  ) : null}
                  {many ? (
                    <details className="budget-details">
                      <summary aria-label={`Each entry of ${first.description}`}>Each entry</summary>
                      <ul className="import-list">
                        {group.lines.map((line) => (
                          <li key={line.line}>
                            <label className="import-include">
                              <input type="checkbox" checked={isIn(line)} onChange={() => onSkip([line], isIn(line))} />
                              <span>
                                {fullDay(line.date)} · {line.description} · {signedMoney(line.amount)}
                              </span>
                            </label>
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <ShowMore shown={shown} total={groups.length} onMore={() => setShown(shown + pageSize)} />
        </div>
      ) : null}
    </Card>
  );
}

/** What the import leaves alone: lines that came in before, and lines that couldn't be read. */
export function LeftAlone({ preview }: { preview: BankFilePreview }) {
  const imported = preview.lines.filter(({ status }) => status === "Imported");
  const isAllIn = preview.layout && preview.lines.length > 1 && preview.lines.every(({ amount }) => amount > 0);
  return (
    <>
      {isAllIn ? (
        <p className="budget-message">
          Every entry reads as money in. If these are purchases, open <strong>Columns in this file</strong> and tick{" "}
          <strong>Purchases are written above zero</strong>.
        </p>
      ) : null}
      {imported.length > 0 ? (
        <details className="budget-details">
          <summary>{plural(imported.length, "entry", "entries")} already imported</summary>
          <ul className="import-plain">
            {imported.map((line) => (
              <li key={line.line}>
                {fullDay(line.date)} · {line.description} · {signedMoney(line.amount)}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {preview.unread.length > 0 ? (
        <details className="budget-details">
          <summary>{plural(preview.unread.length, "line")} the page couldn’t read</summary>
          <ul className="import-plain">
            {preview.unread.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}
