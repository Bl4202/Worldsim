/** Lower case without accents, so "Çağa" is found by typing "caga". */
export const plainText = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

export const matches = (text: string, wanted: string): boolean => plainText(text).includes(plainText(wanted));

/** How well a name fits what was typed: 0 is the exact name, 1 its start, 2 the start of a later word, 3 anywhere else, -1 no match. */
export function matchRank(text: string, wanted: string): number {
  const [name, part] = [plainText(text), plainText(wanted)];
  const at = name.indexOf(part);
  if (at <= 0) return at < 0 ? -1 : name === part ? 0 : 1;
  return /[\s'-]/.test(name[at - 1]) ? 2 : 3;
}
