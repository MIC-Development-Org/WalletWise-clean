import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  DATABASE_URL: z.string().min(1),
  /** At least 32 characters. Generate with: openssl rand -base64 48 */
  JWT_SECRET: z.string().min(32),
  /** Comma separated list of allowed browser origins. */
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  /** Web Push keys. Generate with: npx web-push generate-vapid-keys. Without them alerts are not sent. */
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().optional(),
  /** Gmail sync. Needs a Google Web application OAuth client. See docs/google-setup.md. */
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  /** https://YOUR_API_HOST/api/v1/gmail/callback, exactly as listed in Google Cloud. */
  GOOGLE_REDIRECT_URI: z.string().url().optional(),
  /** 32 random bytes in base64: openssl rand -base64 32 */
  TOKEN_ENC_KEY: z.string().optional(),
  /** Sends password reset emails through AWS SES. All four are needed. Without them no email is sent. */
  MAIL_FROM: z.string().optional(),
  MAIL_REGION: z.string().optional(),
  SES_ACCESS_KEY_ID: z.string().optional(),
  SES_SECRET_ACCESS_KEY: z.string().optional(),
  /** Where the browser returns after connecting Gmail, and where reset links point. */
  WEB_APP_URL: z.string().url().optional(),
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source);
  if (!parsed.success) {
    console.error('Invalid environment:', z.flattenError(parsed.error).fieldErrors);
    process.exit(1);
  }
  return parsed.data;
}
