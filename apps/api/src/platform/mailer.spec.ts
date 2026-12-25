import { createServer, type AddressInfo, type Server } from 'node:net';
import type { Env } from './env';
import { Mailer, type Email } from './mailer';

const email: Email = {
  id: '0197a5b0-0000-7000-8000-000000000001',
  to: 'petra@test.example',
  subject: 'Approved: Zeit für Müßiggang',
  text: 'Read more at http://localhost:5180/approvals/sent',
};

describe('the mailer', () => {
  let server: Server;
  /** Everything that the last client said. */
  let heard: string;

  /** Speaks as much SMTP as one email needs. `toRecipient` is what it says about the address. */
  const listen = async (toRecipient: string) => {
    heard = '';
    server = createServer((socket) => {
      let inMessage = false;
      socket.write('220 test\r\n');
      socket.on('data', (chunk) => {
        heard += chunk.toString();
        if (inMessage) {
          if (!heard.endsWith('\r\n.\r\n')) return;
          inMessage = false;
          socket.write('250 kept\r\n');
          return;
        }
        for (const line of chunk.toString().split('\r\n').filter(Boolean)) {
          if (line.startsWith('RCPT')) socket.write(`${toRecipient}\r\n`);
          else if (line === 'DATA') {
            inMessage = true;
            socket.write('354 go on\r\n');
          } else if (line === 'QUIT') socket.end('221 bye\r\n');
          else socket.write('250 ok\r\n');
        }
      });
      socket.on('error', () => {});
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    return mailerFor(port);
  };
  const mailerFor = (port: number) =>
    new Mailer({
      SMTP_URL: `smtp://127.0.0.1:${port}`,
      MAIL_FROM: 'no-reply@crewledger.example',
    } as Env);

  afterEach(() => new Promise((resolve) => server.close(resolve)));

  it('hands the message to the server, with an ID that stays the same', async () => {
    const mailer = await listen('250 ok');
    await mailer.send(email);
    expect(heard).toContain('MAIL FROM:<no-reply@crewledger.example>');
    expect(heard).toContain('RCPT TO:<petra@test.example>');
    expect(heard).toContain(`Message-ID: <${email.id}@crewledger.example>`);
    expect(heard).toContain('http://localhost:5180/approvals/sent');
  });

  it('says what went wrong without the address or the message', async () => {
    const mailer = await listen('550 petra@test.example does not live here');
    const error = await mailer.send(email).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(Error);
    const { message, cause } = error as Error;
    expect(message).toBe(`the mail server did not take email ${email.id}: EENVELOPE 550`);
    expect(cause).toBeUndefined();
    // The log gets more than the message.
    expect(Object.keys(error as object)).toEqual([]);
  });

  it('fails when nobody answers, so that the job is tried again', async () => {
    await listen('250 ok');
    const { port } = server.address() as AddressInfo;
    await new Promise((resolve) => server.close(resolve));
    await expect(mailerFor(port).send(email)).rejects.toThrow('the mail server did not take');
  });
});
