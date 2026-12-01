// Connection folders: "Client / Product", e.g. "KGFS / LP". Proposed from the connection names (the user can change
// it); every connection is in a folder. Pure functions, unit tested.

/** Words that describe the environment, not the client or product. */
const ENV_WORDS = new Set([
  'prod', 'production', 'live', 'dr', 'uat', 'preprod', 'pre', 'staging', 'stage', 'stg', 'dev', 'development',
  'qa', 'test', 'testing', 'sit', 'local', 'localhost', 'replica', 'read', 'readonly', 'ro', 'db', 'server',
  'new', 'old', 'backup', 'copy', 'primary', 'secondary', 'master', 'slave',
]);

const words = (name: string) => name.split(/[^A-Za-z0-9]+/).filter(Boolean);
const meaningful = (name: string) => words(name).filter((w) => !ENV_WORDS.has(w.toLowerCase()) && !/^\d+$/.test(w));

/**
 * The folder to propose for a connection, from its name and the names of the other connections:
 *   the word it shares with most other connections is the client (KGFS), the remaining words the product (LP).
 *   "KGFS LP Production" → "KGFS / LP", "Prod UAT KGFS" → "KGFS", "Production" → "Other".
 */
export function autoFolder(name: string, otherNames: string[]): string {
  const mine = meaningful(name);
  if (!mine.length) return 'Other';
  const others = otherNames.filter((n) => n !== name).map((n) => new Set(meaningful(n).map((w) => w.toLowerCase())));
  let client = mine[0];
  let best = 0;
  for (const w of mine) {
    const shared = others.filter((s) => s.has(w.toLowerCase())).length;
    if (shared > best) { best = shared; client = w; }
  }
  const product = mine.filter((w) => w.toLowerCase() !== client.toLowerCase());
  return product.length ? `${client} / ${product.join(' ')}` : client;
}

/** "KGFS / LP" → ["KGFS", "LP"]; "KGFS" → ["KGFS", ""]. */
export function splitFolder(folder: string | undefined): [string, string] {
  const parts = (folder ?? '').split('/').map((p) => p.trim()).filter(Boolean);
  return [parts[0] ?? 'Other', parts.slice(1).join(' / ')];
}

/** Order inside a folder: Production, DR, UAT, Preprod / staging, dev / test, the rest. */
export function envRank(name: string): number {
  const n = name.toLowerCase();
  if (/\buat\b/.test(n)) return 2;
  if (/preprod|pre-prod|\bstag/.test(n)) return 3;
  if (/\b(dev|qa|test|sit|local)\b/.test(n)) return 4;
  if (/\bdr\b|disaster/.test(n)) return 1;
  if (/prod|live/.test(n)) return 0;
  return 5;
}
