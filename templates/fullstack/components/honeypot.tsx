/** Invisible to people and screen readers. Check it on the server with looksAutomated(). */
export function Honeypot() {
  return (
    <div aria-hidden="true" style={{ position: "absolute", left: "-10000px", height: 0, overflow: "hidden" }}>
      <label>
        Company site
        <input type="text" name="company_site" tabIndex={-1} autoComplete="off" />
      </label>
    </div>
  );
}
