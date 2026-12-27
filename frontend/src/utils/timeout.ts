/** AbortSignal.timeout for Safari before 16, still in use on older iPads. */
export function timeoutSignal(ms: number): AbortSignal {
  const controller = new AbortController();
  window.setTimeout(
    () => controller.abort(new DOMException('Tiempo de espera agotado', 'TimeoutError')),
    ms
  );
  return controller.signal;
}
