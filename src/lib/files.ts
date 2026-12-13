// Sharing a generated file and reading a picked one, on iPhone and Android. Web: files.web.ts.
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { DocumentPickerAsset } from 'expo-document-picker';

/** Writes `text` to a file and opens the share sheet for it. */
export async function shareTextFile(name: string, text: string, mimeType: string, dialogTitle: string) {
  if (!(await Sharing.isAvailableAsync())) throw new Error("Sharing isn't available on this device.");
  const file = new File(Paths.cache, name);
  file.create({ overwrite: true });
  await file.write(text);
  await Sharing.shareAsync(file.uri, { mimeType, dialogTitle, UTI: mimeType === 'text/csv' ? 'public.comma-separated-values-text' : undefined });
}

export async function readPickedFile(asset: DocumentPickerAsset): Promise<Uint8Array> {
  return new Uint8Array(await new File(asset.uri).bytes());
}
