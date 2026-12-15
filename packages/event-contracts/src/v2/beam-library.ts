import type {Message} from './index.js';
import {defineFamily} from './registry.js';
import {validSelection, type BeamLibrary, type BeamLibrarySet} from './beam.js';

function check(message: Message): string | undefined {
  if (message.subject !== 'patterns' || (message.kind === 'state' && message.source !== 'bunny/core')) return 'invalid library identity';
  const {designs} = message.data as BeamLibrary | BeamLibrarySet;
  const names = new Set<string>();
  for (const {name, pattern} of designs) {
    const key = name.trim().toLowerCase();
    if (key.length === 0 || names.has(key) || !validSelection(pattern)) return 'invalid pattern name or selection';
    names.add(key);
  }
  return undefined;
}

export const beamLibraryFamilies = [
  defineFamily('beam-library', 'state', 'org.bunny.beam-library.updated', check),
  defineFamily('beam-library-set', 'command', 'org.bunny.beam-library.set.requested', check),
] as const;
