/** Next.js's request, for trying the web template's code without Next.js. */
type Options = { maxAge?: number };
export const request = { jar: new Map<string, string>(), headers: new Headers(), drawing: false };
const change = (f: () => void) => {
  if (request.drawing) throw new Error("Cookies can't be changed while drawing a page.");
  f();
};
export const cookies = async () => ({
  get: (n: string) => (request.jar.has(n) ? { value: request.jar.get(n)! } : undefined),
  set: (n: string, v: string, _: Options) => change(() => request.jar.set(n, v)),
  delete: (n: string) => change(() => request.jar.delete(n)),
});
export const headers = async () => request.headers;
