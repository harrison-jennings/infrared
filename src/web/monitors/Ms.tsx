/**
 * A response time in milliseconds. Beyond the last hour, response times come from latency bands
 * and are marked approximate: "≈150 ms" on screen, "about 150 ms" to screen readers.
 */
export function Approximately({ when }: { when: boolean }) {
  if (!when) return null;
  return (
    <>
      <span aria-hidden="true">≈</span>
      <span className="visually-hidden">about </span>
    </>
  );
}

export function Ms({ value, approximate }: { value: number | null; approximate: boolean }) {
  if (value === null) return <>—</>;
  return (
    <>
      <Approximately when={approximate} />
      {value} ms
    </>
  );
}
