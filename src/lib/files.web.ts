// Web: browsers can't share local files by URI, so the file downloads instead.
import type { DocumentPickerAsset } from 'expo-document-picker';

export async function shareTextFile(name: string, text: string, mimeType: string, _dialogTitle: string) {
  const url = URL.createObjectURL(new Blob([text], { type: mimeType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export async function readPickedFile(asset: DocumentPickerAsset): Promise<Uint8Array> {
  if (asset.file) return new Uint8Array(await asset.file.arrayBuffer());
  return new Uint8Array(await (await fetch(asset.uri)).arrayBuffer());
}
