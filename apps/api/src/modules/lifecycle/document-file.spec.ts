import { downloadName, mediaTypeOf } from './document-file';

describe('mediaTypeOf', () => {
  it.each([
    ['%PDF-1.7\n%', 'application/pdf'],
    ['\x89PNG\r\n\x1a\n\0\0', 'image/png'],
    ['\xff\xd8\xff\xe0\0\x10JFIF', 'image/jpeg'],
  ])('knows the start of %j', (start, expected) => {
    expect(mediaTypeOf(Buffer.from(start, 'latin1'))).toBe(expected);
  });

  it.each([
    '',
    '%PDF',
    ' %PDF-1.7',
    '<html>%PDF-1.7',
    'GIF89a',
    '\x89PNG',
    '\xff\xd8',
    'PK\x03\x04',
  ])('does not take a file that starts with %j', (start) => {
    expect(mediaTypeOf(Buffer.from(start, 'latin1'))).toBeNull();
  });
});

describe('downloadName', () => {
  it.each([
    ['Contract Petra.pdf', 'Contract Petra.pdf'],
    ['Führerschein 你好.PDF', 'Führerschein 你好.pdf'],
    ['scan.html', 'scan.pdf'],
    ['invoice.pdf.exe', 'invoice.pdf.pdf'],
    ['Contract v1.2', 'Contract v1.2.pdf'],
    ['../../etc/passwd', 'passwd.pdf'],
    ['C:\\Users\\petra\\id.pdf', 'id.pdf'],
    ['line\r\nbreak\0.pdf', 'linebreak.pdf'],
    ['photo\u202egpj.exe', 'photogpj.pdf'],
    ['a "quoted" <name>?.pdf', 'a _quoted_ _name__.pdf'],
    ['.pdf', 'document.pdf'],
    ['..', 'document.pdf'],
    ['', 'document.pdf'],
  ])('turns %j into %j', (given, expected) => {
    expect(downloadName(given, 'application/pdf')).toBe(expected);
  });

  it('takes the ending from the content', () => {
    expect(downloadName('id.pdf', 'image/png')).toBe('id.png');
    expect(downloadName('id.jpeg', 'image/jpeg')).toBe('id.jpg');
  });

  it('cuts a long name between two characters', () => {
    const name = downloadName(`${'x'.repeat(99)}😀😀.pdf`, 'application/pdf');
    expect(name).toBe(`${'x'.repeat(99)}😀.pdf`);
  });
});
