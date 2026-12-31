function ask(element: HTMLElement, options?: { unadjustedMovement: boolean }) {
  return new Promise<boolean>((resolve) => {
    const stop = new AbortController();
    const settle = () => {
      stop.abort();
      clearTimeout(timer);
      resolve(document.pointerLockElement === element);
    };
    // Some browsers answer with a promise, some only with events, and some with neither.
    const timer = setTimeout(settle, 1000);
    document.addEventListener("pointerlockchange", settle, { signal: stop.signal });
    document.addEventListener("pointerlockerror", settle, { signal: stop.signal });
    try {
      (element.requestPointerLock(options) as Promise<void> | undefined)?.then(settle, settle);
    } catch {
      settle();
    }
  });
}

/**
 * Captures the mouse, without the system's acceleration where the browser allows that. Call it from a click or key press.
 * Browsers refuse for about a second after Escape, so it tries once more before it gives up and returns false.
 */
export async function lockPointer(element: HTMLElement): Promise<boolean> {
  if (!("requestPointerLock" in element)) return false;
  const either = async () => (await ask(element, { unadjustedMovement: true })) || ask(element);
  if (await either()) return true;
  await new Promise((resolve) => setTimeout(resolve, 1300));
  return either();
}
