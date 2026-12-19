import type { FeaturePick } from '../../../core/types';

const MODEL_LABEL: Record<string, string> = {
  opus: 'Opus',
  sonnet: 'Sonnet',
  haiku: 'Haiku',
  fable: 'Fable',
  'gemini-4-neon': 'Gemini',
  'gemini-4-carbon': 'Gemini 4 Carbon',
  'gemini-4-hydrogen': 'Gemini 4 Hydrogen',
  'gpt-6.3-astra': 'Astra 6.3',
};

// Shared by the picker and chat. The chat names the model without effort.
export function modelLabel(pick: Partial<FeaturePick>): string {
  const model = pick.model?.trim() || '';
  if (pick.agent === 'codex') return model ? `Codex · ${MODEL_LABEL[model] ?? model}` : 'Codex';
  if (pick.agent === 'agy') return model ? MODEL_LABEL[model] ?? model : 'Gemini';
  return model ? MODEL_LABEL[model.toLowerCase()] ?? model : 'Claude';
}
