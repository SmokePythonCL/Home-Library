import { api } from '../api';

let status: Promise<boolean> | null = null;

/** Whether the server has a Gemini key. Cached for the session; a failed check is retried. */
export function geminiAvailable(): Promise<boolean> {
  status ??= api
    .visionStatus()
    .then((s) => s.gemini_configured)
    .catch(() => {
      status = null;
      return false;
    });
  return status;
}
