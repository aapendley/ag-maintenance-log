/* Equipment identity matching, shared by client and server.
   "Tractor 3", "tractor #3", "TRACTOR-3" and "tráctor  3" are the same machine.
   Spanish number words are folded too: "Bomba dos" === "bomba 2". */
const NUMBER_WORDS: Record<string, string> = {
  uno: "1", una: "1", dos: "2", tres: "3", cuatro: "4", cinco: "5",
  seis: "6", siete: "7", ocho: "8", nueve: "9", diez: "10",
  one: "1", two: "2", three: "3", four: "4", five: "5",
  six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
};
export function normalizeEquipmentName(name: string): string {
  return (name || "")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "") // strip accents
    .toLowerCase()
    .replace(/#/g, " ")
    .replace(/[^a-z0-9]+/g, " ") // punctuation/dashes -> space
    .trim().replace(/\s+/g, " ")
    .split(" ")
    .filter(w => !["el", "la", "los", "las", "the", "no", "num", "numero", "number"].includes(w))
    .map(w => NUMBER_WORDS[w] ?? w)
    .join(" ");
}
export const normalizeRanch = (ranch: string) => normalizeEquipmentName(ranch || "");
/** Identity key: same normalized name at the same normalized ranch. */
export const equipmentKey = (name: string, ranch = "") =>
  `${normalizeEquipmentName(name)}|${normalizeRanch(ranch)}`;

export interface EquipmentLike { id: string; name: string; ranch: string }
/** Groups of equipment that look like duplicates (same normalized name;
    ranch shown so a manager can judge same-name-different-ranch cases). */
export function duplicateGroups<T extends EquipmentLike>(equipment: T[]): T[][] {
  const byName = new Map<string, T[]>();
  for (const e of equipment) {
    const k = normalizeEquipmentName(e.name);
    if (!k) continue;
    byName.set(k, [...(byName.get(k) ?? []), e]);
  }
  return Array.from(byName.values()).filter(g => g.length > 1);
}
/** Find the existing record a new log/equipment entry should attach to.
    Exact name+ranch match wins; a blank ranch attaches to a unique name match
    (or the first match) instead of creating a double-logged machine. */
export function findEquipmentMatch<T extends EquipmentLike>(
  equipment: T[], name: string, ranch = "",
): T | undefined {
  const byName = equipment.filter(e => normalizeEquipmentName(e.name) === normalizeEquipmentName(name));
  if (ranch.trim()) {
    return byName.find(e => normalizeRanch(e.ranch) === normalizeRanch(ranch))
      ?? byName.find(e => !e.ranch.trim()); // adopt a ranch-less record, fill its ranch
  }
  // Blank ranch: prefer the canonical record that has a ranch over a blank duplicate.
  return byName.find(e => e.ranch.trim()) ?? byName[0];
}
