import { useEffect, useState, type SyntheticEvent } from "react";
import { GemButton } from "@gemsforge/ui-tamagui";
import { api } from "../../api";

/** Keeps a press on the control from opening or editing the row or field around it. */
const stop = (event: SyntheticEvent) => event.stopPropagation();

/**
 * The Reveal button shown beside a service's masked account number (#686).
 *
 * The API masks the number everywhere (#676); Reveal asks for it once with
 * `GET /service-accounts/:id?reveal=accountNumber` and keeps it only in this component's state,
 * never in the query cache. Hide, or a change of record or masked value, masks it again.
 */
export function AccountNumberReveal({
  serviceID,
  service,
  masked,
}: {
  serviceID: number;
  service: string;
  masked: string | null | undefined;
}) {
  const [revealed, setRevealed] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setRevealed(null);
    setError(null);
  }, [serviceID, masked]);

  if (!masked) return null;

  async function reveal() {
    setPending(true);
    setError(null);
    try {
      const account = await api.revealServiceAccountNumber(serviceID);
      setRevealed(account.accountNumber ?? null);
    } catch {
      setError("Couldn't reveal the account number.");
    } finally {
      setPending(false);
    }
  }

  return (
    <span
      className="account-number-reveal"
      data-revealed={revealed ? "" : undefined}
      onClick={stop}
      onDoubleClick={stop}
      onMouseDown={stop}
      onPointerDown={stop}
      onKeyDown={stop}
    >
      <span className="account-number-reveal__value" aria-live="polite">
        {revealed ? <span aria-label={`Full account number for ${service}`}>{revealed}</span> : null}
      </span>
      <GemButton
        type="button"
        size="xs"
        tone="secondary"
        density="compact"
        disabled={pending}
        aria-label={`${revealed ? "Hide" : error ? "Retry revealing" : "Reveal"} account number for ${service}`}
        onClick={() => (revealed ? setRevealed(null) : void reveal())}
      >
        {revealed ? "Hide" : pending ? "Revealing…" : error ? "Retry" : "Reveal"}
      </GemButton>
      {error ? (
        <span className="account-number-reveal__error" role="alert">
          {error}
        </span>
      ) : null}
    </span>
  );
}
