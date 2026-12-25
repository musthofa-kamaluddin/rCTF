import { config } from '@rctf/config'
import { BadEndpoint, ErrorInternal } from '@rctf/types'
import { withTimeout } from '@rctf/util'
import { Hono, type MiddlewareHandler } from 'hono'
import { pinoLogger } from 'hono-pino'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import pino from 'pino'
import type { AppEnv } from './lib/app-env'
import {
  getGalaxyEventsSince,
  getLatestGalaxyEventId,
  subscribeGalaxyEvents,
} from './lib/galaxy-events'
import { runMigrationsOnStartup } from './lib/migrations'
import { appEnvMiddleware } from './middlewares/app-env'
import { dynamicChallengeAuthMiddleware } from './middlewares/dynamic-challenge-auth'
import { instanceRequestLogsAuthMiddleware } from './middlewares/instance-request-logs-auth'
import { adminBotProvider } from './providers/instances/admin-bot'
import { analyticsProvider } from './providers/instances/analytics'
import { uploadProvider } from './providers/instances/uploads'
import { routeModules } from './routes'
import {
  DOWNLOAD_FILE_PATH,
  downloadFileHandler,
} from './routes/v2/challs/download-file'
import { analyticsScriptHandler } from './routes/v2/integrations/routes/get-analytics-script'
import {
  getResolvedSettings,
  getScoreboardFreezeCutoff,
} from './services/settings'
import { startLeaderboardWorker, stopWorkers } from './workers'

const logger = pino({
  level:
    process.env.LOG_LEVEL ??
    (Bun.env.NODE_ENV === 'production' ? 'info' : 'trace'),
  redact: [
    'req.headers.authorization',
    'req.headers.cookie',
    'req.headers["proxy-authorization"]',
  ],
})

const createApp = () => {
  const app = new Hono<AppEnv>()

  app.use(pinoLogger({ pino: logger }))
  app.use(appEnvMiddleware)
  registerHealthRoutes(app)
  registerErrorHandlers(app)

  return app
}

const registerApiRoutes = (
  app: Hono<AppEnv>,
  serviceAuth: Partial<Record<string, MiddlewareHandler>>
) => {
  for (const { router, handler } of routeModules) {
    const path = `/api${router.definition.path}`
    const middlewareName = router.definition.serviceAuth
    const middleware = middlewareName
      ? serviceAuth[router.definition.serviceAuth]
      : undefined

    if (middlewareName && !middleware) {
      throw new Error(`Unsupported API middleware: ${middlewareName}`)
    }

    if (middleware) {
      app.on(router.definition.method, path, middleware, handler)
    } else {
      app.on(router.definition.method, path, handler)
    }
  }
}

const registerHealthRoutes = (app: Hono<AppEnv>): void => {
  let dbProbe: Promise<boolean> | undefined
  let redisProbe: Promise<boolean> | undefined

  app.get('/api/healthz', c => c.text('ok'))
  app.get('/api/readyz', async c => {
    dbProbe ??= c.var.pg`SELECT 1`
      .then(() => true)
      .catch(() => false)
      .finally(() => {
        dbProbe = undefined
      })
    redisProbe ??= c.var.redis
      .ping()
      .then(pong => pong === 'PONG')
      .catch(() => false)
      .finally(() => {
        redisProbe = undefined
      })

    const [dbOk, redisOk] = await Promise.all([
      withTimeout(dbProbe, 2_000, () => false),
      withTimeout(redisProbe, 2_000, () => false),
    ])

    if (!dbOk || !redisOk) {
      c.var.logger.warn({ dbOk, redisOk }, 'readiness check failed')
      return c.text('unhealthy', 503)
    }

    return c.text('ok')
  })
}

const registerErrorHandlers = (app: Hono<AppEnv>): void => {
  app.notFound(c =>
    c.json(
      { kind: BadEndpoint.kind, message: BadEndpoint.message },
      BadEndpoint.status as ContentfulStatusCode
    )
  )

  app.onError((err, c) => {
    c.var.logger.error({ err })
    return c.json(
      { kind: ErrorInternal.kind, message: ErrorInternal.message },
      ErrorInternal.status as ContentfulStatusCode
    )
  })
}

export const setupFullApiApp = async () => {
  const app = createApp()

  const badEndpointMiddleware: MiddlewareHandler = async (c, _) => {
    return c.json(
      { kind: BadEndpoint.kind, message: BadEndpoint.message },
      BadEndpoint.status as ContentfulStatusCode
    )
  }

  app.get(
    '/api/v2/integrations/analytics/script',
    analyticsProvider ? analyticsScriptHandler : badEndpointMiddleware
  )
  app.get('/api/v1/galaxy/teams', async c => {
    const freezeCutoff = getScoreboardFreezeCutoff(
      await getResolvedSettings(c.var.db, c.var.redis)
    )
    const rows =
      freezeCutoff !== null
        ? await c.var.pg<
            Array<{
              id: string
              name: string
              score: number
              solves_count: number
              last_solve_ms: string | number | null
            }>
          >`
            SELECT
              u.id,
              u.name,
              u.score::int AS score,
              COUNT(s.id) FILTER (WHERE s.createdat <= ${new Date(freezeCutoff).toISOString()})::int AS solves_count,
              FLOOR(EXTRACT(EPOCH FROM MAX(s.createdat) FILTER (WHERE s.createdat <= ${new Date(freezeCutoff).toISOString()})) * 1000)::bigint AS last_solve_ms
            FROM users u
            LEFT JOIN solves s ON s.userid = u.id
            WHERE u.perms = 0 AND u.banned = false
            GROUP BY u.id
            ORDER BY score DESC, last_solve_ms ASC NULLS LAST, u.created_at ASC
            LIMIT 100
          `
        : await c.var.pg<
            Array<{
              id: string
              name: string
              score: number
              solves_count: number
              last_solve_ms: string | number | null
            }>
          >`
            SELECT
              u.id,
              u.name,
              GREATEST(u.score, COALESCE(SUM(ch.score), 0))::int AS score,
              COUNT(s.id)::int AS solves_count,
              FLOOR(EXTRACT(EPOCH FROM MAX(s.createdat)) * 1000)::bigint AS last_solve_ms
            FROM users u
            LEFT JOIN solves s ON s.userid = u.id
            LEFT JOIN challenges ch ON ch.id = s.challengeid
            WHERE u.perms = 0 AND u.banned = false
            GROUP BY u.id
            ORDER BY score DESC, last_solve_ms ASC NULLS LAST, u.created_at ASC
            LIMIT 100
          `
    return c.json({
      kind: 'goodLeaderboard',
      data: {
        total: rows.length,
        leaderboard: rows.map(r => {
          const lastSolveTime =
            r.last_solve_ms != null ? Number(r.last_solve_ms) : null
          return {
            id: r.id,
            name: r.name,
            score: Number(r.score) || 0,
            lastSolveTime,
            solves: Array.from({ length: Number(r.solves_count) || 0 }, () => ({
              id: '',
              solveTime: lastSolveTime ?? 0,
            })),
          }
        }),
      },
    })
  })
  app.get('/api/v1/galaxy/events', c => {
    const since = Number(c.req.query('since') ?? 0)
    if (c.req.query('poll') === '1') {
      return c.json({
        latestId: getLatestGalaxyEventId(),
        events: getGalaxyEventsSince(since),
      })
    }

    const encoder = new TextEncoder()
    let cleanup: (() => void) | undefined
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        const send = (chunk: string) => {
          controller.enqueue(encoder.encode(chunk))
        }
        send(
          `event: init\ndata: ${JSON.stringify({ latestId: getLatestGalaxyEventId() })}\n\n`
        )
        for (const ev of getGalaxyEventsSince(since)) {
          send(`id: ${ev.id}\ndata: ${JSON.stringify(ev)}\n\n`)
        }
        const unsub = subscribeGalaxyEvents(ev => {
          send(`id: ${ev.id}\ndata: ${JSON.stringify(ev)}\n\n`)
        })
        const heartbeat = setInterval(() => {
          send(': ping\n\n')
        }, 15_000)
        cleanup = () => {
          clearInterval(heartbeat)
          unsub()
        }
      },
      cancel() {
        cleanup?.()
      },
    })

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
    })
  })
  app.get(DOWNLOAD_FILE_PATH, downloadFileHandler)
  registerApiRoutes(app, {
    adminBot: adminBotProvider?.authMiddleware || badEndpointMiddleware,
    dynamicChallenge: dynamicChallengeAuthMiddleware,
    instanceRequestLogs: instanceRequestLogsAuthMiddleware,
  })
  await uploadProvider.startupWebPart(app)
  if (adminBotProvider) {
    await adminBotProvider.startupWebPart(app)
  }

  return app
}

const main = async () => {
  if (config.database?.migrate !== 'never') {
    await runMigrationsOnStartup(logger)
    if (config.database?.migrate === 'only') {
      process.exit(0)
    }
  }

  if (config.instanceType === 'leaderboard' || config.instanceType === 'all') {
    startLeaderboardWorker(logger)
  }

  const app =
    config.instanceType === 'leaderboard'
      ? createApp()
      : await setupFullApiApp()

  const port = Number(process.env.PORT ?? 3000)
  logger.info(`Listening on :${port}`)

  const server = Bun.serve({
    port,
    fetch: app.fetch,
    idleTimeout: config.idleTimeout,
    maxRequestBodySize: config.maxRequestBodySize,
  })

  let shuttingDown = false
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      logger.error({ signal }, 'received second signal; exiting immediately')
      process.exit(1)
    }
    shuttingDown = true
    logger.info({ signal }, 'shutting down')

    let forceExit: ReturnType<typeof setTimeout> | undefined
    if (config.shutdownTimeout > 0) {
      forceExit = setTimeout(() => {
        logger.error('graceful shutdown timed out; forcing exit')
        process.exit(1)
      }, config.shutdownTimeout)
      forceExit.unref?.()
    }

    const results = await Promise.allSettled([server.stop(), stopWorkers()])
    for (const result of results) {
      if (result.status === 'rejected') {
        logger.error({ err: result.reason }, 'shutdown step failed')
      }
    }

    clearTimeout(forceExit)
    process.exit(results.some(r => r.status === 'rejected') ? 1 : 0)
  }

  process.on('SIGTERM', () => void shutdown('SIGTERM'))
  process.on('SIGINT', () => void shutdown('SIGINT'))
}

export default main
if (import.meta.main) {
  main()
}
