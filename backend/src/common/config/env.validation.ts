import { plainToInstance } from 'class-transformer';
import { IsIn, IsInt, IsString, IsUrl, Max, Min, MinLength, validateSync } from 'class-validator';
import { ConfigService } from '@nestjs/config';
import { parseCdnConfig } from '../storage/cdn-signing';

// Every environment variable the API reads. The app refuses to start if one is
// missing or invalid, so a bad deploy fails fast instead of at the first request.
export class EnvironmentVariables {
  @IsIn(['development', 'test', 'production'])
  NODE_ENV: 'development' | 'test' | 'production' = 'development';

  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number = 8000;

  @IsString()
  @MinLength(1)
  DATABASE_URL: string;

  @IsString()
  @MinLength(32)
  JWT_ACCESS_SECRET: string;

  @IsInt()
  @Min(60)
  @Max(3600)
  JWT_ACCESS_TTL_SECONDS: number = 900;

  @IsInt()
  @Min(1)
  @Max(90)
  REFRESH_TOKEN_TTL_DAYS: number = 7;

  @IsInt()
  @Min(5)
  @Max(1440)
  PASSWORD_RESET_TTL_MINUTES: number = 30;

  @IsString()
  CORS_ORIGINS: string = 'http://localhost:5173';

  @IsUrl({ require_tld: false })
  FRONTEND_URL: string = 'http://localhost:5173';

  @IsInt()
  @Min(1)
  RATE_LIMIT_WINDOW_SECONDS: number = 60;

  @IsInt()
  @Min(1)
  RATE_LIMIT_MAX: number = 120;

  @IsInt()
  @Min(1)
  AUTH_RATE_LIMIT_MAX: number = 10;

  @IsIn(['console', 'outbox'])
  MAIL_TRANSPORT: 'console' | 'outbox' = 'console';

  // SMTP for EMAIL_REQUESTED (password reset), sent by the outbox handler here
  // or by the worker on the cloud. Empty SMTP_HOST = not sent, only logged.
  @IsString()
  SMTP_HOST: string = '';

  @IsInt()
  @Min(1)
  @Max(65535)
  SMTP_PORT: number = 587;

  // true = TLS from the start (465); false = STARTTLS (587) or plain (local Mailpit)
  @IsIn(['true', 'false'])
  SMTP_SECURE: 'true' | 'false' = 'false';

  @IsString()
  SMTP_USER: string = '';

  @IsString()
  SMTP_PASSWORD: string = '';

  @IsString()
  MAIL_FROM: string = 'EduLine <no-reply@eduline.local>';

  @IsInt()
  @Min(0)
  @Max(5)
  TRUST_PROXY_HOPS: number = 1;

  // Played by Video lessons that have no uploaded file yet, outside production
  // only. Empty disables it. Default: a public-domain clip from MDN.
  @IsString()
  DEV_SAMPLE_VIDEO_URL: string =
    'https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.webm';

  // How often the API handles outbox events (notifications). 0 turns the loop
  // off; integration tests do this and call the processor directly.
  @IsInt()
  @Min(0)
  @Max(60_000)
  OUTBOX_POLL_INTERVAL_MS: number = 2000;

  // After this many failures an event is skipped (see outbox_events.last_error).
  @IsInt()
  @Min(1)
  @Max(100)
  OUTBOX_MAX_ATTEMPTS: number = 5;

  // How often the API queues "assignment due within 24 h" reminders. 0 = off.
  @IsInt()
  @Min(0)
  @Max(86_400_000)
  ASSIGNMENT_REMINDER_INTERVAL_MS: number = 900_000;

  // Shared secret for /internal/* (Cloud Scheduler). Empty disables those routes.
  @IsString()
  INTERNAL_API_TOKEN: string = '';

  // Pub/Sub topic for outbox events (e.g. "notifications"). Set on Cloud Run: the
  // API publishes every event there and the worker handles it. Empty (local
  // development, tests): the API creates notifications itself.
  @IsString()
  PUBSUB_TOPIC: string = '';

  // AI tutor (docs/ai-tutor.md). Both keys empty = the tutor answers 503
  // TUTOR_NOT_CONFIGURED. Keys stay on the server: never in the frontend or logs.
  @IsString()
  DEEPSEEK_API_KEY: string = '';

  @IsString()
  DEEPSEEK_BASE_URL: string = 'https://api.deepseek.com';

  @IsString()
  DEEPSEEK_MODEL: string = 'deepseek-flash';

  // Hugging Face token (read access) for the hosted embedding model.
  @IsString()
  HF_TOKEN: string = '';

  @IsString()
  EMBEDDING_MODEL: string = 'AITeamVN/Vietnamese_Embedding';

  @IsString()
  EMBEDDING_BASE_URL: string = 'https://router.huggingface.co/hf-inference/models';

  // Questions per user per day (UTC). Per minute: 10, fixed in the controller.
  @IsInt()
  @Min(1)
  @Max(10_000)
  TUTOR_DAILY_LIMIT: number = 100;

  // How often the catalog is re-indexed (only changed text is embedded again). 0 = off.
  @IsInt()
  @Min(0)
  @Max(86_400_000)
  TUTOR_REINDEX_INTERVAL_MS: number = 3_600_000;

  // File storage for lesson media and submissions:
  //   local = files under STORAGE_LOCAL_DIR, links served by this API (development)
  //   gcs   = Cloud Storage (M6; media viewing requires CDN settings)
  // Empty picks gcs in production and local everywhere else.
  @IsIn(['', 'local', 'gcs'])
  STORAGE_DRIVER: '' | 'local' | 'gcs' = '';

  @IsString()
  STORAGE_LOCAL_DIR: string = 'uploads';

  // Base URL the browser uses to reach this API, for local storage links.
  // Empty = http://localhost:PORT/api/v1.
  @IsString()
  PUBLIC_API_URL: string = '';

  @IsString()
  STORAGE_MEDIA_BUCKET: string = 'eduline-media';

  @IsString()
  STORAGE_SUBMISSIONS_BUCKET: string = 'eduline-submissions';

  // Cloud CDN signed URLs for media (docs/storage-cdn-iam.md §4).
  // All empty = media links unavailable during rollout; partial config is invalid.
  @IsString()
  CDN_MEDIA_BASE_URL: string = '';

  @IsString()
  CDN_SIGNING_KEY_NAME: string = '';

  // Base64url-encoded 128-bit key. Production reads it from Secret Manager.
  @IsString()
  CDN_SIGNING_KEY: string = '';

  // Cache for the public catalog and course pages (common/cache/cache.service.ts):
  //   off | memory (this instance only) | redis (shared, needs REDIS_URL).
  // Empty picks redis when REDIS_URL is set, otherwise off.
  @IsIn(['', 'off', 'memory', 'redis'])
  CACHE_DRIVER: '' | 'off' | 'memory' | 'redis' = '';

  // e.g. redis://localhost:6379 or the Memorystore address redis://10.0.0.3:6379
  @IsString()
  REDIS_URL: string = '';

  @IsInt()
  @Min(1)
  @Max(3600)
  CACHE_CATALOG_TTL_SECONDS: number = 60;

  @IsInt()
  @Min(1)
  @Max(3600)
  CACHE_COURSE_TTL_SECONDS: number = 300;
}

export type AppConfigService = ConfigService<EnvironmentVariables, true>;

export function validateEnv(config: Record<string, unknown>): EnvironmentVariables {
  const env = plainToInstance(EnvironmentVariables, config, {
    enableImplicitConversion: true,
    exposeDefaultValues: true,
  });
  const errors = validateSync(env);
  if (errors.length > 0) {
    const lines = errors.map(
      (e) => `  - ${e.property}: ${Object.values(e.constraints ?? {}).join(', ')}`,
    );
    throw new Error(`Invalid environment variables:\n${lines.join('\n')}`);
  }
  if (env.NODE_ENV === 'production' && env.MAIL_TRANSPORT === 'console') {
    throw new Error(
      'MAIL_TRANSPORT=console prints reset links to the log and is not allowed in production.',
    );
  }
  if (env.STORAGE_DRIVER === '') env.STORAGE_DRIVER = env.NODE_ENV === 'production' ? 'gcs' : 'local';
  if (env.NODE_ENV === 'production' && env.STORAGE_DRIVER === 'local') {
    throw new Error(
      'STORAGE_DRIVER=local keeps files on the instance disk, which Cloud Run wipes; use gcs in production.',
    );
  }
  if (env.STORAGE_DRIVER === 'gcs') {
    parseCdnConfig({
      baseUrl: env.CDN_MEDIA_BASE_URL,
      keyName: env.CDN_SIGNING_KEY_NAME,
      signingKey: env.CDN_SIGNING_KEY,
    });
  }
  if (env.CACHE_DRIVER === '') env.CACHE_DRIVER = env.REDIS_URL ? 'redis' : 'off';
  if (env.CACHE_DRIVER === 'redis' && !env.REDIS_URL) {
    throw new Error('CACHE_DRIVER=redis needs REDIS_URL.');
  }
  return env;
}
