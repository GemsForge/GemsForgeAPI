import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { GemButton } from "@gemsforge/ui-tamagui";
import { api } from "@gemsforge/engine/api";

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
  // Each reveal and each change of record or masked value takes a new number, so a late answer is dropped.
  const request = useRef(0);

  useEffect(() => {
    request.current += 1;
    setRevealed(null);
    setError(null);
    setPending(false);
  }, [serviceID, masked]);

  if (!masked) return null;

  async function reveal() {
    const current = ++request.current;
    setPending(true);
    setError(null);
    try {
      const account = await api.revealServiceAccountNumber(serviceID);
      if (current === request.current) setRevealed(account.accountNumber ?? null);
    } catch {
      if (current === request.current) setError("Couldn't reveal the account number.");
    } finally {
      if (current === request.current) setPending(false);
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
        {revealed}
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
