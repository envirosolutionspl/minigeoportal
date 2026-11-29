import { readFile } from 'node:fs/promises';
import { serve } from '@hono/node-server';
import type { Context } from 'hono';
import { alertOnCrash, alertsTo, critical } from './alerts.ts';
import { createApp, serveBuilt } from './app.ts';
import { CACHE_FILE, readCache, refreshCache, refreshDueIn, startingCache } from './cache.ts';
import { mailerFromEnv } from './report.ts';
import * as modules from './modules/index.ts';
import { config, production } from './config.ts';
import { loadConfig } from './config/load.ts';
import { createSite, renderPage, routePage } from './html.ts';
import { follow, repeat } from './files.ts';
import type { CapabilitiesCache } from '../src/services/meta.ts';

/** Starts the API; in production it also serves the built app from ./dist. Settings: config.ts. */

/** A configuration with problems stops the server here, with every problem listed. */
const site = createSite(loadConfig(config.configDir));

// Bug reports and critical errors go to the administrator (ADMIN_EMAIL or app.yaml admin) by e-mail.
const mailer = mailerFromEnv(site.mail, site.config.app.admin);
if (!mailer) console.log('Bug reports and alert mails off: set SMTP_HOST and ADMIN_EMAIL (or admin in app.yaml) to turn them on.');
alertsTo(mailer, site.mail);
alertOnCrash();

let capabilities: CapabilitiesCache = await startingCache(site.defaults, config.sharedData, (built) => {
  capabilities = built;
});

// The modules' data (the geoportal layer catalog): read from disk, or built in the background.
const moduleData = await modules.start(site.defaults);

// The caches are read again when they change: written by the daily refresh below, by a cron run
// of `npm run update` or, with a shared data directory, by the updater.
await follow(CACHE_FILE, async () => {
  capabilities = (await readCache()) ?? capabilities;
});

// A single instance refreshes its caches once a day itself, the first time when the metadata it
// started with is due (being built already, it is not); instances sharing the data directory
// leave that to the updater.
if (!config.sharedData) {
  const day = 24 * 60 * 60 * 1000;
  repeat(
    async () => {
      try {
        await refreshCache(site.defaults);
        await modules.update(site.defaults);
      } catch (e) {
        await critical('Data refresh failed', e);
      }
    },
    day,
    'refresh',
    capabilities.generatedAt ? refreshDueIn(site.defaults, capabilities, day) : day,
  );
}

const app = createApp({
  site,
  cache: () => capabilities,
  mailer,
  origin: config.origin,
  moduleData,
});

if (production) {
  // The page carries the configuration in the visitor's language.
  const template = await readFile('./dist/index.html', 'utf8');
  const pages = new Map(
    site.config.app.locales.available.map((l) => [l, renderPage(template, site.client(l), site.config.skin, site.config.app.analytics)]),
  );
  serveBuilt(app, (c: Context) => {
    const to = routePage(site, c);
    if ('redirect' in to) {
      // Which language the bare address leads to depends on the browser and the language switch.
      c.header('Cache-Control', to.permanent ? 'public, max-age=86400' : 'no-store');
      if (!to.permanent) c.header('Vary', 'Accept-Language, Cookie');
      return c.redirect(to.redirect, to.permanent ? 301 : 302);
    }
    c.header('Cache-Control', 'no-cache');
    // The bare address shows the root language to some visitors and sends the others away.
    if (site.multilingual && c.req.path === '/') c.header('Vary', 'Accept-Language, Cookie');
    return c.html(pages.get(to.locale)!);
  });
}

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  console.log(`API on http://${info.address}:${info.port}`);
});
// The proxy keeps its connections to the app for a minute (nginx: keepalive); the app must keep
// them longer than that, or a request sent on a connection it has just closed fails. The server
// is an http.Server (serve() without createServer), which has these timeouts.
if ('keepAliveTimeout' in server) {
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
}

// A container stops with SIGTERM: requests in progress finish, new ones go to other instances.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 10000).unref();
  });
}
