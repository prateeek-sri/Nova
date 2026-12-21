export interface HealthServices {
  gemini: boolean;
  astra: boolean;
  redis: boolean;
  postgres: boolean;
  postgresReachable: boolean | null;
}

export interface HealthResult {
  httpStatus: 200 | 503;
  body: {
    status: "ok" | "degraded";
    services: HealthServices;
  };
}

export interface HealthDeps {
  env?: Record<string, string | undefined>;
  gemini?: boolean;
  astra?: boolean;
  redis?: boolean;
  isDbConfigured?: () => boolean;
  query?: (text: string, params?: unknown[]) => Promise<unknown>;
  timeoutMs?: number;
}

type DbModule = typeof import("./db");

async function loadDefaultQuery(): Promise<(text: string, params?: unknown[]) => Promise<unknown>> {
  const mod = await import("./db").catch(async () => {
    const nodeSpecifier = "./db.ts";
    return (await import(/* webpackIgnore: true */ nodeSpecifier)) as DbModule;
  });
  return mod.query;
}

export async function checkHealth(deps?: HealthDeps): Promise<HealthResult> {
  const env = deps?.env ?? process.env;
  const gemini = deps?.gemini ?? Boolean(env.GEMINI_API_KEY?.trim());
  const astra =
    deps?.astra ??
    Boolean(
      env.ASTRA_DB_API_ENDPOINT?.trim() &&
        env.ASTRA_DB_APPLICATION_TOKEN?.trim() &&
        env.ASTRA_DB_COLLECTION?.trim()
    );
  const redis =
    deps?.redis ??
    Boolean(env.UPSTASH_REDIS_REST_URL?.trim() && env.UPSTASH_REDIS_REST_TOKEN?.trim());
  const postgres = deps?.isDbConfigured
    ? deps.isDbConfigured()
    : Boolean(env.DATABASE_URL?.trim());

  if (!postgres) {
    return {
      httpStatus: 200,
      body: {
        status: "ok",
        services: {
          gemini,
          astra,
          redis,
          postgres: false,
          postgresReachable: null,
        },
      },
    };
  }

  const timeoutMs = deps?.timeoutMs ?? 2000;
  let timerId: ReturnType<typeof setTimeout> | undefined;
  let postgresReachable = false;

  try {
    const queryFn = deps?.query ?? (await loadDefaultQuery());
    const queryPromise = Promise.resolve().then(() => queryFn("SELECT 1"));
    // Attach a no-op rejection handler so late rejections after timeout do not crash the process.
    queryPromise.catch(() => {});

    const timeoutPromise = new Promise<never>((_, reject) => {
      timerId = setTimeout(() => {
        reject(new Error("Postgres health check timed out."));
      }, timeoutMs);
    });

    await Promise.race([queryPromise, timeoutPromise]);
    postgresReachable = true;
  } catch {
    postgresReachable = false;
  } finally {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
  }

  return {
    httpStatus: postgresReachable ? 200 : 503,
    body: {
      status: postgresReachable ? "ok" : "degraded",
      services: {
        gemini,
        astra,
        redis,
        postgres: true,
        postgresReachable,
      },
    },
  };
}
