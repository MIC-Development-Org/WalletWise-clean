import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';

/** A plain text email. Reset links are the only mail WalletWise sends, so there is no HTML on purpose. */
export interface Mail {
  to: string;
  subject: string;
  text: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

/** Keeps mail in memory so tests can read it. */
export function memoryMailer(): Mailer & { sent: Mail[] } {
  const sent: Mail[] = [];
  return {
    sent,
    async send(mail) {
      sent.push(mail);
    },
  };
}

/** For local development: prints the mail where you can copy the link. Never used in production. */
export function consoleMailer(): Mailer {
  return {
    async send(mail) {
      process.stdout.write(`\n--- email to ${mail.to} ---\n${mail.subject}\n\n${mail.text}\n--- end ---\n\n`);
    },
  };
}

export interface SesConfig {
  from: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** Sends through AWS SES. In the SES sandbox this only reaches addresses you verified, see docs/deployment.md. */
export function sesMailer(cfg: SesConfig, client = new SESv2Client({ region: cfg.region, credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey } })): Mailer {
  return {
    async send(mail) {
      await client.send(
        new SendEmailCommand({
          FromEmailAddress: cfg.from,
          Destination: { ToAddresses: [mail.to] },
          Content: {
            Simple: {
              Subject: { Data: mail.subject, Charset: 'UTF-8' },
              Body: { Text: { Data: mail.text, Charset: 'UTF-8' } },
            },
          },
        }),
      );
    },
  };
}

/**
 * Picks the mailer from the environment. With the four SES settings it uses SES. Otherwise it prints mail
 * in development and sends nothing in production, so a missing setting never leaks a reset link into logs.
 */
export function mailerFromEnv(env: NodeJS.ProcessEnv = process.env): Mailer | null {
  const { MAIL_FROM: from, SES_ACCESS_KEY_ID: accessKeyId, SES_SECRET_ACCESS_KEY: secretAccessKey, MAIL_REGION: region } = env;
  if (from && accessKeyId && secretAccessKey) return sesMailer({ from, region: region || 'ap-south-1', accessKeyId, secretAccessKey });
  return env.NODE_ENV === 'production' ? null : consoleMailer();
}
