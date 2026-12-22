/**
 * Hands an exported file to the phone's share sheet (handoff 09 §6), so the
 * user decides where it goes: Files, Mail, AirDrop, Drive.
 *
 * The file is written to a folder of its own in the app's private cache,
 * because the share sheet needs a file and not text. It can't be deleted the
 * moment the sheet closes: on Android the app it was shared to may still be
 * reading it. So the folder is emptied before the next export and whenever a
 * session starts or ends (SessionContext), and the OS may clear it any time.
 */
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import type { AccountExport } from './api';

const folder = () => new Directory(Paths.cache, 'exports');

/** Deletes any exported file left on the phone. Never throws. */
export function clearExports(): void {
  try {
    const exports = folder();
    if (exports.exists) exports.delete();
  } catch {
    // Still in the private cache, where the OS clears it.
  }
}

/** False when this device has nothing to share with. */
export async function shareExport(file: AccountExport): Promise<boolean> {
  if (!(await Sharing.isAvailableAsync())) return false;
  clearExports();
  const exports = folder();
  exports.create({ intermediates: true, idempotent: true });
  const saved = new File(exports, file.filename);
  saved.write(file.content);
  await Sharing.shareAsync(saved.uri, {
    mimeType: file.mime_type,
    dialogTitle: file.filename,
  });
  return true;
}
