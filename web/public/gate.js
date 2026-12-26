// The only page a stranger can see, so it stands alone and the rest of Launchpad's screens stay behind it.
const go = document.getElementById("go"), about = document.getElementById("about"), problem = document.getElementById("problem");
// After the #, which browsers never send, so the code can't end up in a log.
let code = new URLSearchParams(location.hash.slice(1)).get("setup") ?? undefined;
if (code) {
  history.replaceState(null, "", "/");
  about.textContent = "Make a passkey to become this Launchpad's owner. After that, only your passkeys open it.";
  go.textContent = "Make a passkey";
}
const post = async (to, body = {}) => {
  const r = await fetch(`/api/gate/${to}`, { method: "POST", headers: { "x-launchpad": "1", "content-type": "application/json" }, body: JSON.stringify(body) });
  const json = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(json.error ?? `Launchpad answered ${r.status}.`);
  return json;
};
go.onclick = async () => {
  go.disabled = true;
  problem.textContent = "";
  try {
    if (!window.PublicKeyCredential?.parseRequestOptionsFromJSON) throw new Error("This browser is too old for passkeys. Update it, or use another one.");
    if (code) {
      const publicKey = PublicKeyCredential.parseCreationOptionsFromJSON(await post("add/options", { code }));
      await post("add", { code, answer: (await navigator.credentials.create({ publicKey })).toJSON() });
    } else {
      const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(await post("options"));
      await post("enter", (await navigator.credentials.get({ publicKey })).toJSON());
    }
    location.reload();
  } catch (e) {
    problem.textContent = e.name === "NotAllowedError" ? "That was cancelled or took too long. Try again." : e.name === "InvalidStateError" ? "This device already has a passkey here. Sign in with it instead." : e.message;
    if (e.name === "InvalidStateError") (code = undefined, go.textContent = "Sign in with a passkey");
  } finally {
    go.disabled = false;
  }
};
