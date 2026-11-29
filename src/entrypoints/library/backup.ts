import type { ParseError, PartNameError } from '../../lib/backup/types';

/** Trigger a browser download for a Blob without needing the downloads permission. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 10_000);
}

/** Extract a human-readable message from an unknown thrown error. */
export function formatErrorDetail(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Locale key for a backup file parse error. */
export function parseErrorKey(error: ParseError): string {
  if (error === 'newerVersion') return 'import.error.newerVersion';
  if (error === 'missingJson') return 'import.error.missingJson';
  if (error === 'passwordRequired') return 'import.error.passwordRequired';
  if (error === 'wrongPassword') return 'import.error.wrongPassword';
  return 'import.error.invalidFile';
}

/** Locale key for a category/folder import name error. */
export function partNameErrorKey(error: PartNameError): string {
  if (error === 'emptyName') return 'error.emptyName';
  if (error === 'nameTooLong') return 'error.nameTooLong';
  return 'error.duplicateName';
}

/** Live validation of a renamed category/folder against taken lower-cased names. */
export function validatePartName(
  name: string,
  takenNames: readonly string[],
): PartNameError | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return 'emptyName';
  if (trimmed.length > 100) return 'nameTooLong';
  if (takenNames.includes(trimmed.toLowerCase())) return 'duplicateName';
  return null;
}
