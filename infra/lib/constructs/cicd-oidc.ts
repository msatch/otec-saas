import * as cdk from 'aws-cdk-lib';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';
import { EnvConfig, prefix, ssmPrefix } from '../config/env';

export interface CicdOidcConstructProps {
  config: EnvConfig;
}

export class CicdOidcConstruct extends Construct {
  public readonly deployRole: iam.Role;

  constructor(scope: Construct, id: string, props: CicdOidcConstructProps) {
    super(scope, id);
    const { config } = props;
    const stack = cdk.Stack.of(this);
    const sp = ssmPrefix(config.stage);

    const provider = config.existingOidcProviderArn
      ? iam.OpenIdConnectProvider.fromOpenIdConnectProviderArn(this, 'GithubOidc', config.existingOidcProviderArn)
      : new iam.OpenIdConnectProvider(this, 'GithubOidc', {
          url: 'https://token.actions.githubusercontent.com',
          clientIds: ['sts.amazonaws.com'],
        });

    const audience = { 'token.actions.githubusercontent.com:aud': 'sts.amazonaws.com' };
    const subjects = { 'token.actions.githubusercontent.com:sub': config.githubOidcSubs };
    const trust = config.isProd
      ? { StringEquals: { ...audience, ...subjects } }
      : { StringEquals: audience, StringLike: subjects };

    this.deployRole = new iam.Role(this, 'DeployRole', {
      roleName: `${prefix(config.stage)}-github-deploy`,
      maxSessionDuration: cdk.Duration.hours(1),
      assumedBy: new iam.WebIdentityPrincipal(provider.openIdConnectProviderArn, trust),
    });

    const arn = (svc: string, res: string) => `arn:${stack.partition}:${svc}:${stack.region}:${stack.account}:${res}`;

    // CDK deploy: assume the bootstrap roles only.
    this.deployRole.addToPolicy(new iam.PolicyStatement({
      actions: ['sts:AssumeRole'],
      resources: [`arn:${stack.partition}:iam::${stack.account}:role/cdk-*`],
    }));
    this.deployRole.addToPolicy(new iam.PolicyStatement({
      actions: ['lambda:InvokeFunction'],
      resources: [arn('lambda', `function:${prefix(config.stage)}-migrate`)],
    }));
    // Frontend sync
    this.deployRole.addToPolicy(new iam.PolicyStatement({
      actions: ['s3:ListBucket', 's3:GetObject', 's3:PutObject', 's3:DeleteObject'],
      resources: [
        `arn:${stack.partition}:s3:::${prefix(config.stage)}-frontend-*`,
        `arn:${stack.partition}:s3:::${prefix(config.stage)}-frontend-*/*`,
      ],
    }));
    this.deployRole.addToPolicy(new iam.PolicyStatement({
      actions: ['cloudfront:CreateInvalidation', 'cloudfront:GetInvalidation'],
      resources: [`arn:${stack.partition}:cloudfront::${stack.account}:distribution/*`],
    }));
    this.deployRole.addToPolicy(new iam.PolicyStatement({
      actions: ['ssm:GetParameter', 'ssm:GetParameters', 'ssm:GetParametersByPath'],
      resources: [
        arn('ssm', `parameter${sp}/*`),
        arn('ssm', 'parameter/cdk-bootstrap/*'),
        arn('ssm', 'parameter/cdk/exports/*'),
        `arn:${stack.partition}:ssm:us-east-1:${stack.account}:parameter/cdk-bootstrap/*`,
        `arn:${stack.partition}:ssm:us-east-1:${stack.account}:parameter/cdk/exports/*`,
      ],
    }));
    this.deployRole.addToPolicy(new iam.PolicyStatement({
      actions: ['kms:Decrypt'],
      resources: [`arn:${stack.partition}:kms:${stack.region}:${stack.account}:key/*`],
      conditions: {
        StringEquals: { 'kms:ViaService': `ssm.${stack.region}.amazonaws.com` },
      },
    }));
    this.deployRole.addToPolicy(new iam.PolicyStatement({
      actions: ['cloudformation:DescribeStacks'],
      resources: [
        arn('cloudformation', `stack/${prefix(config.stage)}*/*`),
        arn('cloudformation', 'stack/CDKToolkit/*'),
        `arn:${stack.partition}:cloudformation:us-east-1:${stack.account}:stack/${prefix(config.stage)}*/*`,
        `arn:${stack.partition}:cloudformation:us-east-1:${stack.account}:stack/CDKToolkit/*`,
      ],
    }));

    new cdk.CfnOutput(this, 'DeployRoleArn', { value: this.deployRole.roleArn });
  }
}
