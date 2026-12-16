import * as path from 'path';
import * as fs from 'fs';
import { Node } from 'constructs';

export interface EnvConfig {
  stage: string;
  isProd: boolean;
  region: string;
  account?: string;
  existingOidcProviderArn?: string;
  includeCicdOidc: boolean;
  githubRepo: string;
  githubOidcSubs: string[];
  lambdaAssetPath: string;
  corsAllowedOrigins: string[];
  publicBaseUrl?: string;
  /** Canonical custom apex domain hosted in Route 53 (e.g. `docotec.cl`). */
  domainName?: string;
  /** Route 53 Public Hosted Zone ID for `domainName` (avoids online CDK lookups in CI). */
  hostedZoneId?: string;
}

export const PLACEHOLDER_LAMBDA = path.join(__dirname, '..', '..', 'placeholder-lambda');
export const DEFAULT_LAMBDA_PATH = path.join(__dirname, '..', '..', '..', 'backend', 'target', 'lambda', 'bootstrap', 'bootstrap.zip');

const PRODUCTION_REPO = 'msatch/otec-saas';
const IMMUTABLE_REPO = 'msatch@68572928/otec-saas@1491942463';

export function loadConfig(node: Node): EnvConfig {
  const stage = String(node.tryGetContext('stage') ?? 'prod');
  if (!/^[a-z0-9-]+$/.test(stage)) throw new Error(`Invalid stage: ${stage}`);
  const requested = String(node.tryGetContext('lambdaAssetPath') ?? process.env.LAMBDA_ASSET_PATH ?? DEFAULT_LAMBDA_PATH);
  const lambdaAssetPath = resolveLambda(requested, stage);
  const existingOidcRaw = node.tryGetContext('existingOidcProviderArn') ?? process.env.EXISTING_OIDC_PROVIDER_ARN;
  const existingOidcProviderArn = existingOidcRaw ? String(existingOidcRaw) : undefined;
  const includeCicdRaw = node.tryGetContext('includeCicdOidc');
  const includeCicdOidc = includeCicdRaw !== false && includeCicdRaw !== 'false';
  const githubRepo = String(node.tryGetContext('githubRepo') ?? PRODUCTION_REPO);
  const isProd = stage === 'prod';
  if (isProd && githubRepo !== PRODUCTION_REPO) {
    throw new Error('githubRepo must match the production repository');
  }
  const ref = isProd ? 'ref:refs/heads/main' : '*';
  const defaultSubjects = [`repo:${githubRepo}:${ref}`, `repo:${IMMUTABLE_REPO}:${ref}`];
  const oidcSubsRaw = node.tryGetContext('githubOidcSubs');
  const githubOidcSubs = oidcSubsRaw === undefined ? defaultSubjects : String(oidcSubsRaw).split(',');
  if (isProd && githubOidcSubs.some(subject => !defaultSubjects.includes(subject))) {
    throw new Error('githubOidcSubs must contain only exact production main branch subjects');
  }

  const domainNameRaw = node.tryGetContext('domainName') ?? process.env.CUSTOM_DOMAIN_NAME;
  const domainName = domainNameRaw ? String(domainNameRaw).trim().toLowerCase() : undefined;
  const hostedZoneIdRaw = node.tryGetContext('hostedZoneId') ?? process.env.ROUTE53_HOSTED_ZONE_ID;
  const hostedZoneId = hostedZoneIdRaw
    ? String(hostedZoneIdRaw).trim().replace(/^\/hostedzone\//, '')
    : undefined;
  if (Boolean(domainName) !== Boolean(hostedZoneId)) {
    throw new Error('domainName and hostedZoneId must be provided together');
  }
  if (domainName && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domainName)) {
    throw new Error(`Invalid domainName: ${domainName}`);
  }

  const cors = node.tryGetContext('corsAllowedOrigins');
  const defaultOrigins = domainName ? [`https://${domainName}`, 'http://localhost:5173'] : ['http://localhost:5173'];
  const corsAllowedOrigins = cors
    ? String(cors)
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean)
    : defaultOrigins;

  const publicBaseUrlRaw = node.tryGetContext('publicBaseUrl');
  const publicBaseUrl = publicBaseUrlRaw
    ? String(publicBaseUrlRaw).trim().replace(/\/+$/, '')
    : domainName
      ? `https://${domainName}`
      : undefined;

  return {
    stage,
    isProd,
    region: String(node.tryGetContext('region') ?? process.env.CDK_DEFAULT_REGION ?? 'us-west-2'),
    account: process.env.CDK_DEFAULT_ACCOUNT,
    existingOidcProviderArn,
    includeCicdOidc,
    githubRepo,
    githubOidcSubs,
    lambdaAssetPath,
    corsAllowedOrigins,
    publicBaseUrl,
    domainName,
    hostedZoneId,
  };
}

export const prefix = (stage: string) => `otec-aldia-${stage}`;
export const ssmPrefix = (stage: string) => `/otec-aldia/${stage}`;

function resolveLambda(requested: string, stage: string): string {
  if (fs.existsSync(requested)) return requested;
  if (process.env.CI === 'true' || stage === 'prod') {
    throw new Error('Lambda artifact not found: ' + requested + ' (run cargo lambda build --release --arm64 --output-format zip)');
  }
  return PLACEHOLDER_LAMBDA;
}
