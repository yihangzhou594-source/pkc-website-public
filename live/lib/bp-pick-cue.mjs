import { currentStep } from '../bp-core/src/machine.js';

export function bpPickCue(game, hero) {
  const step = currentStep(game);
  if (step?.action !== 'pick' || typeof hero !== 'string' || !hero) return null;
  return { side: step.party, hero, selectionKey: game.selectionKey ?? null };
}

export function bpCueEvent(cue, action) {
  if (cue) return `event: bp-pick\ndata: ${JSON.stringify(cue)}\n\n`;
  if (['bp/undo', 'bp/reset', 'bp/start', 'bp/end'].includes(action)) {
    return 'event: bp-pick-clear\ndata: null\n\n';
  }
  return '';
}
