import * as cdk from 'aws-cdk-lib';
import { EnvConfig, prefix } from './config/env';
import { OtecCertStack } from './stacks/cert-stack';
import { OtecStack } from './stacks/otec-stack';

export function createApp(app: cdk.App, config: EnvConfig) {
  const env = { account: config.account, region: config.region };
  const certStack =
    config.domainName && config.hostedZoneId
      ? new OtecCertStack(app, `${prefix(config.stage)}-cert`, {
          env: { account: config.account, region: 'us-east-1' },
          crossRegionReferences: true,
          domainName: config.domainName,
          hostedZoneId: config.hostedZoneId,
        })
      : undefined;

  const stack = new OtecStack(app, prefix(config.stage), {
    env,
    crossRegionReferences: Boolean(certStack),
    config,
    certificate: certStack?.certificate,
  });
  return { stack, certStack };
}
