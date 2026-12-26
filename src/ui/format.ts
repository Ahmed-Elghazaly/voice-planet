/** Number and file-name formatting. */

/** "−20.9" with a real minus sign. */
export function signed(x: number, digits = 1): string {
  const text = Math.abs(x).toFixed(digits);
  return x < 0 && Number(text) !== 0 ? `−${text}` : text;
}

export function seconds(x: number): string {
  return `${x.toFixed(1)} s`;
}

/** "Veloria II" → "veloria-ii". */
export function slug(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'planet'
  );
}

export function fileName(planet: string, fingerprint: string, extension: string): string {
  return `worldsong-${slug(planet)}-${fingerprint.slice(0, 8)}.${extension}`;
}

/** Group a 16-digit code for reading: "8f3a 21c0 …". */
export function groupCode(code: string): string {
  return code.replace(/(.{4})(?=.)/g, '$1 ');
}
