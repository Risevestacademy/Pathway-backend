import { plainToInstance, Transform, Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateBy,
  ValidateIf,
  validateSync,
} from 'class-validator';
import ms, { type StringValue } from 'ms';

export enum NodeEnv {
  Development = 'development',
  Test = 'test',
  Staging = 'staging',
  Production = 'production',
}

export enum MailDriver {
  MailerSend = 'mailersend',
  Resend = 'resend',
  Log = 'log',
}

const LOG_LEVELS = [
  'fatal',
  'error',
  'warn',
  'info',
  'debug',
  'trace',
  'silent',
] as const;

export type LogLevel = (typeof LOG_LEVELS)[number];

const splitCommaList = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string'
    ? value
        .split(',')
        .map((item) => item.trim())
        .filter((item) => item.length > 0)
    : value;

const isPositiveDuration = (value: unknown): boolean => {
  try {
    return typeof value === 'string' && ms(value as StringValue) > 0;
  } catch {
    return false;
  }
};

const IsDuration = () =>
  ValidateBy({
    name: 'isDuration',
    validator: {
      validate: isPositiveDuration,
      defaultMessage: (args) =>
        `${args?.property} must be a duration such as 15m or 7d`,
    },
  });

const DiffersFrom = (property: keyof EnvironmentVariables) =>
  ValidateBy({
    name: 'differsFrom',
    constraints: [property],
    validator: {
      validate: (value, args) => {
        const other = (args?.object as EnvironmentVariables)[property];
        if (value === '' || value === undefined) return true;
        if (other === '' || other === undefined) return true;
        return value !== other;
      },
      defaultMessage: (args) =>
        `${args?.property} must differ from ${property}`,
    },
  });

const FRONTEND_URL_OPTIONS = {
  require_tld: false,
  require_protocol: true,
  protocols: ['http', 'https'],
};

/**
 * POSTHOG_HOST carries credentials (the API key travels in the request
 * header), so http is never acceptable there in production or staging.
 * Frontend URLs (password reset, staff invites) are not subject to this
 * check — those tokens are single-use and short-lived, and staging frontends
 * often legitimately run on http://localhost.
 */
const IsProductionHttpsUrl = () =>
  ValidateBy({
    name: 'isProductionHttpsUrl',
    validator: {
      validate: (value, args) => {
        if (typeof value !== 'string') return false;

        let url: URL;
        try {
          url = new URL(value);
        } catch {
          return false;
        }

        if (url.protocol === 'https:') return true;
        if (url.protocol === 'http:') {
          const env = (args?.object as EnvironmentVariables).NODE_ENV;
          return env === NodeEnv.Development || env === NodeEnv.Test;
        }

        return false;
      },
      defaultMessage: (args) =>
        `${args?.property} must be an https URL in production and staging`,
    },
  });

const LOCAL_ONLY_MAIL_DRIVER_ENVS = [NodeEnv.Development, NodeEnv.Test];

const LogDriverOnlyInLocalEnvs = () =>
  ValidateBy({
    name: 'logDriverOnlyInLocalEnvs',
    validator: {
      validate: (value, args) =>
        value !== MailDriver.Log ||
        LOCAL_ONLY_MAIL_DRIVER_ENVS.includes(
          (args?.object as EnvironmentVariables).NODE_ENV,
        ),
      defaultMessage: () =>
        'MAIL_DRIVER=log is only allowed when NODE_ENV is development or test, because it writes reset links to the logs',
    },
  });

export class EnvironmentVariables {
  @IsEnum(NodeEnv)
  NODE_ENV: NodeEnv = NodeEnv.Development;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(65535)
  PORT: number = 3000;

  @IsString()
  @IsNotEmpty()
  DATABASE_URL: string;

  @IsOptional()
  @IsIn(LOG_LEVELS)
  LOG_LEVEL: LogLevel = 'info';

  @IsString()
  @IsNotEmpty()
  API_VERSION = 'v1';

  @IsString()
  @IsNotEmpty()
  JWT_ACCESS_SECRET: string;

  @IsDuration()
  JWT_ACCESS_EXPIRY: string;

  @IsString()
  @IsNotEmpty()
  @DiffersFrom('JWT_ACCESS_SECRET')
  JWT_REFRESH_SECRET: string;

  @IsDuration()
  JWT_REFRESH_EXPIRY: string;

  @IsOptional()
  @IsString()
  SENTRY_DSN: string;

  @IsOptional()
  @IsString()
  SENTRY_ENVIRONMENT: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  THROTTLE_TTL_MS: number = 60000;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  THROTTLE_LIMIT: number = 100;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  THROTTLE_AUTH_LIMIT: number = 10;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  THROTTLE_FEEDBACK_LIMIT: number = 5;

  @IsEnum(MailDriver)
  @LogDriverOnlyInLocalEnvs()
  MAIL_DRIVER: MailDriver = MailDriver.Resend;

  @ValidateIf(
    (env: EnvironmentVariables) => env.MAIL_DRIVER === MailDriver.MailerSend,
  )
  @IsString()
  @IsNotEmpty()
  MAILERSEND_API_KEY: string;

  @IsEmail()
  @MaxLength(254)
  EMAIL_FROM_ADDRESS: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  EMAIL_FROM_NAME = 'Pathway';

  @IsOptional()
  @IsUrl(FRONTEND_URL_OPTIONS)
  PASSWORD_RESET_URL = 'http://localhost:5173/reset-password';

  @Transform(splitCommaList)
  @IsArray()
  @ArrayNotEmpty()
  @Matches(/^[\w-]+\.apps\.googleusercontent\.com$/, {
    each: true,
    message:
      'GOOGLE_CLIENT_IDS must be a comma-separated list of Google OAuth client IDs',
  })
  GOOGLE_CLIENT_IDS: string[];

  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      const lower = value.toLowerCase().trim();
      if (['true', '1', 'yes'].includes(lower)) return true;
      if (['false', '0', 'no', ''].includes(lower)) return false;
    }
    return value;
  })
  @IsBoolean()
  ANALYTICS_ENABLED: boolean = false;

  @ValidateIf((env: EnvironmentVariables) => env.ANALYTICS_ENABLED)
  @IsString()
  @IsNotEmpty()
  POSTHOG_API_KEY: string;

  @IsOptional()
  @IsProductionHttpsUrl()
  POSTHOG_HOST = 'https://eu.i.posthog.com';

  @Type(() => Number)
  @IsInt()
  @Min(1)
  ANALYTICS_OPT_IN_CACHE_TTL_SECONDS: number = 60;

  @ValidateIf(
    (env: EnvironmentVariables) => env.MAIL_DRIVER === MailDriver.Resend,
  )
  @IsString()
  @IsNotEmpty()
  RESEND_API_KEY: string;

  @IsOptional()
  @IsUrl(FRONTEND_URL_OPTIONS)
  STAFF_INVITE_URL = 'http://localhost:5173/accept-invite';

  @IsString()
  @IsNotEmpty()
  CLOUDINARY_CLOUD_NAME: string;

  @IsString()
  @IsNotEmpty()
  CLOUDINARY_API_KEY: string;

  @IsString()
  @IsNotEmpty()
  CLOUDINARY_API_SECRET: string;

  @IsString()
  @IsOptional()
  CLOUDINARY_AVATAR_PRESET: string = 'avatar_preset';

  @IsString()
  @IsOptional()
  CLOUDINARY_ALLOWED_HOST: string = 'res.cloudinary.com';

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  DATA_EXPORT_DAILY_LIMIT: number = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10080)
  DATA_EXPORT_TOKEN_TTL_MINUTES: number = 10080;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10)
  DATA_EXPORT_MAX_ATTEMPTS: number = 3;

  @IsOptional()
  @IsString()
  @Matches(
    /^(\*|[0-9,\-*/]+) (\*|[0-9,\-*/]+) (\*|[0-9,\-*/]+) (\*|[0-9,\-*/]+) (\*|[0-9,\-*/]+)$/,
    {
      message: 'DATA_EXPORT_BUILD_CRON must be a 5-field cron expression',
    },
  )
  DATA_EXPORT_BUILD_CRON: string = '*/1 * * * *';

  @IsOptional()
  @IsString()
  @Matches(
    /^(\*|[0-9,\-*/]+) (\*|[0-9,\-*/]+) (\*|[0-9,\-*/]+) (\*|[0-9,\-*/]+) (\*|[0-9,\-*/]+)$/,
    {
      message: 'DATA_EXPORT_CLEANUP_CRON must be a 5-field cron expression',
    },
  )
  DATA_EXPORT_CLEANUP_CRON: string = '*/15 * * * *';

  @IsUrl(FRONTEND_URL_OPTIONS)
  DATA_EXPORT_DOWNLOAD_URL: string =
    'http://localhost:3000/api/v1/data-exports/download';
}

export function validateEnv(
  config: Record<string, unknown>,
): EnvironmentVariables {
  const validated = plainToInstance(EnvironmentVariables, config, {
    exposeDefaultValues: true,
  });

  const errors = validateSync(validated, { skipMissingProperties: false });

  if (errors.length > 0) {
    const details = errors
      .map((error) => Object.values(error.constraints ?? {}).join(', '))
      .join('\n  - ');

    throw new Error(`Invalid environment configuration:\n  - ${details}`);
  }

  return validated;
}
