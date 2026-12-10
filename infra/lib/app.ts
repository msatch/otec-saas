import * as cdk from 'aws-cdk-lib';
import { EnvConfig, prefix } from './config/env';
import { OtecStack } from './stacks/otec-stack';

export function createApp(app: cdk.App, config: EnvConfig) {
  const env = { account: config.account, region: config.region };
  const stack = new OtecStack(app, prefix(config.stage), { env, config });
  return { stack };
}
