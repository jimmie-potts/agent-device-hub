// A look is a copy of the lighting draft. It never includes projector identity or motion.
import {hasColor, lightingOf, type Lighting} from './contract.js';

export const effectLimit = 24;
export const nameLimit = 40;
export type Look = {name: string; lighting: Lighting};
export type LibraryEdit = ({action: 'save-effect' | 'replace-effect'} & Look) | {action: 'delete-effect'; name: string};

export const presets: readonly Look[] = [
  {name: 'Twilight', lighting: {red: 90, green: 24, blue: 200, stars: 140, brightness: 2}},
  {name: 'Lagoon', lighting: {red: 0, green: 145, blue: 180, stars: 70, brightness: 2}},
  {name: 'Ember', lighting: {red: 230, green: 48, blue: 8, stars: 0, brightness: 1}},
  {name: 'Starlight', lighting: {red: 0, green: 0, blue: 0, stars: 255, brightness: 3}},
];

export function effectName(value: string): string {
  return value.normalize('NFC').trim();
}

export function validName(name: string): boolean {
  return name === effectName(name) && name.length > 0 && [...name].length <= nameLimit &&
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\u202a-\u202e\u2066-\u2069]/u.test(name) &&
    /[\p{L}\p{N}\p{S}\p{P}]/u.test(name) && !findLook(presets, name);
}

export function findLook(looks: readonly Look[], name: string): Look | undefined {
  // Include multi-letter case mappings (ß/SS) and positional forms (σ/ς).
  const key = (value: string) => value.toLowerCase().toUpperCase().normalize('NFC');
  const wanted = key(name);
  return looks.find(look => key(look.name) === wanted);
}

export function changeLibrary(looks: Look[], edit: LibraryEdit): Look[] | undefined {
  if (!validName(edit.name)) return;
  const old = findLook(looks, edit.name);
  if (edit.action === 'save-effect') {
    if (old || looks.length >= effectLimit) return;
  } else if (old?.name !== edit.name) return;
  if (edit.action === 'delete-effect') return looks.filter(item => item !== old);
  // The message schema bounds each channel and brightness. Never store a dark draft.
  const lighting = lightingOf(edit.lighting);
  if (!hasColor(lighting) && lighting.stars === 0) return;
  const look = {name: edit.name, lighting};
  return old ? looks.map(item => item === old ? look : item) : [...looks, look];
}
