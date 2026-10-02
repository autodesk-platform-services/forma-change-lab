/**
 * Fictional people for the demo hub.
 *
 * The roster is built by pairing these lists with a seeded PRNG (see hub.ts),
 * so the same hub always gets the same people. The pairs are random, not real
 * persons; email domains are `.example` (RFC 2606), which can never deliver.
 *
 * "Jordan Lee" is deliberately not constructible: the architecture's label
 * examples use him as a member being ADDED to a project, so he must not already
 * be on one.
 */

export const FIRST_NAMES: string[] = [
  "Avery", "Blake", "Camille", "Dario", "Elena", "Farah", "Gavin", "Hana",
  "Isaac", "Jasmine", "Kenji", "Leah", "Marcus", "Nadia", "Owen", "Priya",
  "Quinn", "Rafael", "Sofia", "Tobias", "Uma", "Victor", "Wren", "Ximena",
  "Yusuf", "Zoe", "Adrian", "Bianca", "Callum", "Delia", "Emeka", "Fiona",
  "Gideon", "Hector", "Ingrid", "Jonah", "Kira", "Lucas", "Mira", "Nolan",
  "Olivia", "Pavel", "Rosa", "Samir", "Talia", "Ulrich", "Vera", "Wesley",
  "Yara", "Zane", "Amara", "Bruno", "Cora", "Dmitri", "Esme", "Felix",
  "Greta", "Hiro", "Ines", "Jules", "Keira", "Leon", "Maya", "Nikhil",
  "Oscar", "Petra", "Ravi", "Selma", "Theo", "Valeria",
];

export const LAST_NAMES: string[] = [
  "Abernathy", "Bellamy", "Castillo", "Delacroix", "Ellery", "Fairweather", "Galloway", "Hartley",
  "Ibarra", "Jansen", "Kowalski", "Lindqvist", "Marchetti", "Nakamura", "Okafor", "Pemberton",
  "Quintero", "Rasmussen", "Sandoval", "Thornton", "Underwood", "Vasquez", "Whitlock", "Yamada",
  "Zielinski", "Ashford", "Brennan", "Caldwell", "Dunmore", "Fenwick", "Holloway", "Kendrick",
  "Lockhart", "Mercer", "Novak", "Ortega", "Prescott", "Redfield", "Stroud", "Tanaka",
  "Vance", "Yoder", "Banerjee", "Cho", "Duarte", "Engstrom", "Ferreira", "Gutierrez",
  "Haddad", "Ishikawa", "Joshi", "Kaur", "Lemaire", "Moreau", "Nguyen", "Osei",
  "Petrov", "Rahman", "Silva", "Torres", "Varga", "Weiss", "Xu", "Zamora",
];

/** "Ximena Lindqvist" -> "ximena.lindqvist" */
export function emailLocalPart(fullName: string): string {
  return fullName
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s-]/g, "")
    .trim()
    .split(/\s+/)
    .join(".");
}
