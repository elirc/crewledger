import type { DocumentMediaType } from '@crewledger/contracts';

const types: { mediaType: DocumentMediaType; ending: string; firstBytes: Buffer }[] = [
  { mediaType: 'application/pdf', ending: 'pdf', firstBytes: Buffer.from('%PDF-') },
  {
    mediaType: 'image/png',
    ending: 'png',
    firstBytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  },
  { mediaType: 'image/jpeg', ending: 'jpg', firstBytes: Buffer.from([0xff, 0xd8, 0xff]) },
];

/**
 * What a file is, going by how it starts. The name and the type that the browser sends are
 * whatever the sender wants them to be, so nobody should look at those. Null for a file that
 * we do not take.
 */
export function mediaTypeOf(content: Buffer): DocumentMediaType | null {
  const found = types.find(({ firstBytes }) =>
    content.subarray(0, firstBytes.length).equals(firstBytes),
  );
  return found ? found.mediaType : null;
}

const MAX_NAME = 100;

/**
 * The name for a download, made from the one the sender gave the file. The ending always fits
 * the content, because the computer of the person who opens it goes by the ending. Without
 * this, a PDF that is also a valid web page could be saved as `payslip.html`.
 */
export function downloadName(givenName: string, mediaType: DocumentMediaType): string {
  const withoutFolders = givenName.split(/[\\/]/).at(-1) ?? '';
  const readable = withoutFolders
    .normalize('NFC')
    // Control characters, and the invisible ones that make `gpj.exe` look like `exe.jpg`.
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '')
    .replace(/[<>:"|?*]/g, '_');
  const withoutEnding = readable.replace(/\.[a-z][a-z0-9]{0,9}$/i, '').replace(/^\.+/, '');
  // Split into characters first, so that the cut cannot go through the middle of one.
  const short = [...withoutEnding.trim()].slice(0, MAX_NAME).join('').trim();
  const { ending } = types.find((type) => type.mediaType === mediaType)!;
  return `${short || 'document'}.${ending}`;
}
