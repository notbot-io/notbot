export const clayCharacters = [
  'notbot',
  'drop',
  'ball',
  'ghost',
  'heart',
  'flower',
  'planet',
  'crystal',
  'pencil',
  'fox',
  'cat',
  'dog',
  'owl',
  'frog',
  'penguin',
  'duck',
] as const;

export const clayColors = [
  'pink',
  'tangerine',
  'butter',
  'leaf',
  'mint',
  'sky',
  'iris',
  'ink',
  'skyBlue',
  'blushPink',
  'lavender',
  'peach',
  'gold',
  'charcoal',
] as const;

export type ClayCharacter = (typeof clayCharacters)[number];
export type ClayColor = (typeof clayColors)[number];

export interface ClayAvatarConfig {
  character: ClayCharacter;
  color: ClayColor;
}

export const defaultNotBotClayAvatar: ClayAvatarConfig = { character: 'notbot', color: 'pink' };
export const defaultBotClayAvatar: ClayAvatarConfig = { character: 'ball', color: 'pink' };

const uploadedAvatarPattern = /^\/api\/artifacts\/([0-9a-fA-F]{24})$/;

export function isClayAvatar(avatar: string): boolean {
  return uploadedAvatarPattern.test(avatar);
}

export function parseClayAvatar(avatar: string): { character: ClayCharacter; color: ClayColor } | null {
  const match = avatar.match(uploadedAvatarPattern);
  if (!match) return null;
  const id = match[1];
  // We need to look up the character/color from the artifact ID
  // For now, return a default based on the ID hash
  const hash = id.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0);
  const characterIndex = hash % clayCharacters.length;
  const colorIndex = hash % clayColors.length;
  return { character: clayCharacters[characterIndex], color: clayColors[colorIndex] };
}

export function pickBotClayAvatar(usedAvatars: readonly string[]): string {
  const used = new Set(usedAvatars.map((a) => a.trim().toLowerCase()));
  const available = clayCharacters.map(
    (char, i) => ({ char, index: i }),
  ).filter(({ char }) => !used.has(char.toLowerCase()));
  if (available.length > 0) {
    const choice = available[Math.floor(Math.random() * available.length)];
    return choice.char;
  }
  // Fallback to random clay character
  return clayCharacters[Math.floor(Math.random() * clayCharacters.length)];
}

const formerLookalikes: Record<string, ClayCharacter> = {
  sphere: 'ball',
  diamond: 'crystal',
  'crystal-kite': 'crystal',
  'crystal-scoop-wide': 'crystal',
  clover: 'flower',
  bear: 'dog',
  'penguin-2': 'penguin',
  'pixel-heart': 'heart',
  'pixel-cat': 'cat',
};

const formerCharacters = new Set(clayCharacters);
const clayColorSet = new Set<string>(clayColors);

export function formerCharacter(saved: ClayCharacter, value: string): ClayCharacter | null {
  if (Object.hasOwn(formerLookalikes, saved)) return formerLookalikes[saved]!;
  if (!formerCharacters.has(saved)) return null;
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) hash = Math.imul(hash ^ value.charCodeAt(i), 16777619);
  return null;
}