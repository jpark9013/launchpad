// Loaded before the page is drawn, so a chosen theme never flashes the other one first.
window.appearance = {
  get() {
    try {
      return { theme: "system", accent: "yellow", size: "normal", ...JSON.parse(localStorage.getItem("appearance") ?? "{}") };
    } catch {
      return { theme: "system", accent: "yellow", size: "normal" };
    }
  },
  set(change) {
    const next = { ...this.get(), ...change };
    localStorage.setItem("appearance", JSON.stringify(next));
    this.apply();
    return next;
  },
  apply() {
    Object.assign(document.documentElement.dataset, this.get());
  },
};
window.appearance.apply();
// A change in one window shows in the others.
addEventListener("storage", (e) => e.key === "appearance" && window.appearance.apply());
