import type { PhotoExtractResponse, VisionStatus } from './types';

export type VisionEngine = PhotoExtractResponse['engine'];

export const ENGINE_LABELS: Record<VisionEngine, string> = {
  gemini: 'Gemini',
  vlm: 'VLM local',
  rapidocr: 'RapidOCR (sin conexión)',
};

export function engineDescription(status: VisionStatus): string {
  if (status.active_engine === 'gemini') return `Gemini (${status.gemini_model})`;
  if (status.active_engine === 'vlm') return `VLM local (${status.vlm_model || 'OpenAI-compatible'})`;
  return ENGINE_LABELS.rapidocr;
}
