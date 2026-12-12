import * as path from 'path';
import * as fs from 'fs';
import { Node } from 'constructs';

export interface EnvConfig {
  stage: string;
  isProd: boolean;
  region: string;
  account?: string;
  /** false = public subnets only (cheapest MVP); true = also isolated subnets for RDS. */
  vpcIsolated: boolean;
  dbAllowedCidr: string;
  existingOidcProviderArn?: string;
  includeCicdOidc: boolean;
  githubRepo: string;
  githubOidcSubs: string[];
  lambdaAssetPath: string;
  corsAllowedOrigins: string[];
  publicBaseUrl?: string;
}

export const PLACEHOLDER_LAMBDA = path.join(__dirname, '..', '..', 'placeholder-lambda');
export const DEFAULT_LAMBDA_PATH = path.join(__dirname, '..', '..', '..', 'backend', 'target', 'lambda', 'bootstrap', 'bootstrap.zip');

export function loadConfig(node: Node): EnvConfig {
  const stage = String(node.tryGetContext('stage') ?? 'prod');
  if (!/^[a-z0-9-]+$/.test(stage)) throw new Error(`Invalid stage: ${stage}`);
  const requested = String(node.tryGetContext('lambdaAssetPath') ?? process.env.LAMBDA_ASSET_PATH ?? DEFAULT_LAMBDA_PATH);
  const lambdaAssetPath = resolveLambda(requested, stage);
  const isolated = node.tryGetContext('vpcIsolated');
  const dbAllowedCidr = String(node.tryGetContext('dbAllowedCidr') ?? '0.0.0.0/0');
  const existingOidcRaw = node.tryGetContext('existingOidcProviderArn') ?? process.env.EXISTING_OIDC_PROVIDER_ARN;
  const existingOidcProviderArn = existingOidcRaw ? String(existingOidcRaw) : undefined;
  const includeCicdRaw = node.tryGetContext('includeCicdOidc');
  const includeCicdOidc = includeCicdRaw !== false && includeCicdRaw !== 'false';
  const githubRepo = String(node.tryGetContext('githubRepo') ?? 'msatch/otec-saas');
  const oidcSubsRaw = node.tryGetContext('githubOidcSubs');
  const githubOidcSubs = oidcSubsRaw
    ? String(oidcSubsRaw).split(',')
    : [`repo:${githubRepo}:*`, 'repo:msatch@68572928/otec-saas@1491942463:*'];
  const cors = node.tryGetContext('corsAllowedOrigins');
  const publicBaseUrlRaw = node.tryGetContext('publicBaseUrl');
  return {
    stage,
    isProd: stage === 'prod',
    region: String(node.tryGetContext('region') ?? process.env.CDK_DEFAULT_REGION ?? 'us-west-2'),
    account: process.env.CDK_DEFAULT_ACCOUNT,
    vpcIsolated: isolated === true || isolated === 'true',
    dbAllowedCidr,
    existingOidcProviderArn,
    includeCicdOidc,
    githubRepo,
    githubOidcSubs,
    lambdaAssetPath,
    corsAllowedOrigins: cors ? String(cors).split(',') : ['http://localhost:5173'],
    publicBaseUrl: publicBaseUrlRaw ? String(publicBaseUrlRaw) : undefined,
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

