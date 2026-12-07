/**
 * Nombre de un grupo de sucursales: las palabras iniciales que comparte la mayoría de sus nombres de SAP
 * («ALMACENES ACME S A S»). Va por mayoría y no por unanimidad: una sola sucursal con otro nombre (una tienda que en
 * SAP quedó con su nombre comercial) no le cambia el nombre a toda la cadena.
 */
export function groupName(names: string[]) {
  if (names.length <= 1) return names[0] ?? "";
  let rest = names.map((n) => n.trim().split(/\s+/));
  const common: string[] = [];
  for (let i = 0; ; i++) {
    // La palabra más repetida en esta posición, entre los nombres que traen todo lo anterior.
    const count = new Map<string, number>();
    for (const w of rest) if (w[i]) count.set(w[i].toUpperCase(), (count.get(w[i].toUpperCase()) ?? 0) + 1);
    const [word, n] = [...count].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
    if (n * 2 <= names.length) break;
    rest = rest.filter((w) => w[i]?.toUpperCase() === word);
    common.push(rest[0][i]);
  }
  return common.length ? common.join(" ") : names[0];
}
