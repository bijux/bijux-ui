/** Identify the source paths admitted by the directory-style document renderer. */
export function documentDirectory(value: string): boolean {
  return /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(value);
}

export function documentPath(value: string): boolean {
  return value.endsWith('.md') && documentDirectory(value.slice(0, -3));
}
