import type { FastifyPluginAsync } from 'fastify';
import { requireAuth } from '../lib/guard';
import { decrypt, signState, verifyState } from '../lib/crypto';
import { saveConnection, syncGmail, type GmailConfig, type GoogleApi } from '../lib/gmail';

export interface GmailDeps {
  config: GmailConfig | null;
  google: GoogleApi | null;
  jwtSecret: string;
}

/** Everything that needs a signed in user. */
export const gmailRoutes =
  (deps: GmailDeps): FastifyPluginAsync =>
  async (app) => {
    app.addHook('onRequest', requireAuth(app));
    const ready = () => (deps.config && deps.google ? { cfg: deps.config, google: deps.google } : null);

    app.get('/status', async (req) => {
      const conn = await app.prisma.gmailConnection.findUnique({ where: { userId: req.user.sub } });
      return {
        configured: ready() !== null,
        connected: conn !== null,
        email: conn?.email ?? null,
        lastSyncAt: conn?.lastSyncAt?.toISOString() ?? null,
        lastAdded: conn?.lastAdded ?? 0,
        needsReconnect: conn?.needsReconnect ?? false,
      };
    });

    /** Returns the Google sign in address. The app sends the browser there. */
    app.post('/connect', async (req, reply) => {
      const r = ready();
      if (!r) return reply.status(503).send({ error: 'gmail_not_configured' });
      return { url: r.google.authUrl(signState(req.user.sub, deps.jwtSecret)) };
    });

    app.post('/sync', async (req, reply) => {
      const r = ready();
      if (!r) return reply.status(503).send({ error: 'gmail_not_configured' });
      const conn = await app.prisma.gmailConnection.findUnique({ where: { userId: req.user.sub } });
      if (!conn) return reply.status(404).send({ error: 'not_connected' });
      return syncGmail(app.prisma, r.google, r.cfg, req.user.sub);
    });

    /** Disconnects, tells Google to cancel the token, and forgets it here. Entries already saved stay. */
    app.delete('/', async (req, reply) => {
      const r = ready();
      const conn = await app.prisma.gmailConnection.findUnique({ where: { userId: req.user.sub } });
      if (conn && r) {
        try {
          await r.google.revoke(decrypt(conn.refreshTokenEnc, r.cfg.tokenKey));
        } catch {
          /* an unreadable token cannot be revoked, and we are deleting it anyway */
        }
      }
      await app.prisma.gmailConnection.deleteMany({ where: { userId: req.user.sub } });
      return reply.status(204).send();
    });
  };

/** Google sends the browser here, so there is no Authorization header. The signed state says who it is. */
export const gmailCallbackRoute =
  (deps: GmailDeps): FastifyPluginAsync =>
  async (app) => {
    app.get('/callback', async (req, reply) => {
      const { code, state, error } = req.query as { code?: string; state?: string; error?: string };
      const back = (result: string) => reply.redirect(`${deps.config?.webAppUrl ?? ''}/app/more?gmail=${result}`);
      if (!deps.config || !deps.google) return reply.status(503).send({ error: 'gmail_not_configured' });
      if (error || !code || !state) return back('cancelled');
      const userId = verifyState(state, deps.jwtSecret);
      if (!userId) return back('error');
      try {
        await saveConnection(app.prisma, deps.google, deps.config, userId, code);
        await syncGmail(app.prisma, deps.google, deps.config, userId).catch(() => undefined);
        return back('connected');
      } catch (err) {
        app.log.warn({ err: err instanceof Error ? err.message : 'unknown' }, 'gmail connect failed');
        return back('error');
      }
    });
  };
