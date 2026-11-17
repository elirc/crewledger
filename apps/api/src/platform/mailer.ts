import { Inject, Injectable } from '@nestjs/common';
import {
  createTransport,
  type SMTPSentMessageInfo,
  type SMTPTransportOptions,
  type Transporter,
} from 'nodemailer';
import { ENV, type Env } from './env';

export interface Email {
  /**
   * The same each time you try to send this email, for example the ID of the event. A mail server
   * or a mailbox can recognise a second copy by it.
   */
  id: string;
  to: string;
  subject: string;
  /** Plain text only. */
  text: string;
}

/** Shorter than the defaults, which let one job wait for ten minutes. */
const TIMEOUT_MS = 10_000;

/**
 * Sends one email. Use it in an event consumer with a queue of its own. Then a slow mail server
 * holds up nothing else, and the job is tried again when it does not answer.
 *
 * An email can have a link in it that lets someone in. So nothing of a message is ever logged,
 * and it must not be in the payload of the event either. Make such a link right before you send it.
 */
@Injectable()
export class Mailer {
  private readonly from: string;
  private readonly transport: Transporter<SMTPSentMessageInfo, SMTPTransportOptions>;

  constructor(@Inject(ENV) env: Env) {
    this.from = env.MAIL_FROM;
    this.transport = createTransport({
      url: env.SMTP_URL,
      connectionTimeout: TIMEOUT_MS,
      greetingTimeout: TIMEOUT_MS,
      socketTimeout: TIMEOUT_MS,
    });
  }

  async send({ id, to, subject, text }: Email): Promise<void> {
    const { from } = this;
    const messageId = `<${id}@${from.split('@')[1]}>`;
    try {
      await this.transport.sendMail({ from, to, subject, text, messageId });
    } catch (error) {
      // The original has the address of the person in it, and maybe what the server said about the
      // message. The worker would write that to the log and to Redis.
      const { code, responseCode } = error as { code?: unknown; responseCode?: unknown };
      const reason = [code, responseCode].filter(Boolean).join(' ');
      // eslint-disable-next-line preserve-caught-error -- the original is what must not get out
      throw new Error(`the mail server did not take email ${id}: ${reason || 'no reason given'}`);
    }
  }
}
