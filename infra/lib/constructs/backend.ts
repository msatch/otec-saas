import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import * as integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as s3 from 'aws-cdk-lib/aws-s3';
import { Construct } from 'constructs';
import { EnvConfig, prefix, ssmPrefix } from '../config/env';

export interface BackendConstructProps {
  config: EnvConfig;
  vpc: ec2.IVpc;
  dbSecurityGroup: ec2.ISecurityGroup;
  table: dynamodb.ITable;
  evidenceBucket: s3.IBucket;
}

export class BackendConstruct extends Construct {
  public readonly function: lambda.Function;
  public readonly httpApi: apigw.HttpApi;

  constructor(scope: Construct, id: string, props: BackendConstructProps) {
    super(scope, id);
    const { config, vpc, dbSecurityGroup, table, evidenceBucket } = props;
    const stack = cdk.Stack.of(this);
    const sp = ssmPrefix(config.stage);

    const logGroup = new logs.LogGroup(this, 'ApiLogs', {
      logGroupName: `/aws/lambda/${prefix(config.stage)}-api`,
      retention: config.isProd ? logs.RetentionDays.ONE_YEAR : logs.RetentionDays.ONE_MONTH,
      removalPolicy: config.isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
    });

    const lambdaSg = config.vpcIsolated
      ? new ec2.SecurityGroup(this, 'LambdaSg', {
          vpc,
          description: 'OTEC Al Dia API Lambda',
          allowAllOutbound: true,
        })
      : undefined;

    this.function = new lambda.Function(this, 'ApiLambda', {
      functionName: `${prefix(config.stage)}-api`,
      runtime: lambda.Runtime.PROVIDED_AL2023,
      architecture: lambda.Architecture.ARM_64,
      handler: 'bootstrap',
      code: lambda.Code.fromAsset(config.lambdaAssetPath),
      memorySize: 256,
      timeout: cdk.Duration.seconds(29),
      logGroup,
      ...(config.vpcIsolated && lambdaSg
        ? {
            vpc,
            vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
            securityGroups: [lambdaSg],
          }
        : {}),
      environment: {
        STAGE: config.stage,
        SSM_PREFIX: sp,
        RUST_LOG: config.isProd ? 'info' : 'debug',
      },
    });

    if (config.vpcIsolated && lambdaSg) {
      new ec2.CfnSecurityGroupIngress(this, 'LambdaToDbIngress', {
        groupId: dbSecurityGroup.securityGroupId,
        ipProtocol: 'tcp',
        fromPort: 5432,
        toPort: 5432,
        sourceSecurityGroupId: lambdaSg.securityGroupId,
        description: 'Allow isolated Lambda to reach RDS PostgreSQL',
      });
    }

    this.function.addToRolePolicy(new iam.PolicyStatement({
      actions: ['ssm:GetParameter', 'ssm:GetParameters', 'ssm:GetParametersByPath'],
      resources: [
        `arn:${stack.partition}:ssm:${stack.region}:${stack.account}:parameter${sp}`,
        `arn:${stack.partition}:ssm:${stack.region}:${stack.account}:parameter${sp}/*`,
      ],
    }));
    this.function.addToRolePolicy(new iam.PolicyStatement({
      actions: ['kms:Decrypt'],
      resources: [`arn:${stack.partition}:kms:${stack.region}:${stack.account}:key/*`],
      conditions: {
        StringEquals: { 'kms:ViaService': `ssm.${stack.region}.amazonaws.com` },
      },
    }));

    evidenceBucket.grantReadWrite(this.function);

    // DynamoDB: audit trail is append-only from the app. DeleteItem is deliberately
    // NOT granted (TTL expiry is performed by the DynamoDB service, not via IAM).
    this.function.addToRolePolicy(new iam.PolicyStatement({
      actions: ['dynamodb:PutItem', 'dynamodb:GetItem', 'dynamodb:UpdateItem', 'dynamodb:Query', 'dynamodb:BatchGetItem'],
      resources: [table.tableArn, `${table.tableArn}/index/GSI1`],
    }));

    this.httpApi = new apigw.HttpApi(this, 'HttpApi', {
      apiName: `${prefix(config.stage)}-http-api`,
      corsPreflight: {
        allowOrigins: config.corsAllowedOrigins,
        allowMethods: [apigw.CorsHttpMethod.ANY],
        allowHeaders: ['authorization', 'content-type', 'x-organization-id'],
        maxAge: cdk.Duration.hours(1),
      },
      defaultIntegration: new integrations.HttpLambdaIntegration('LambdaIntegration', this.function),
      createDefaultStage: false,
    });
    new apigw.HttpStage(this, 'DefaultStage', {
      httpApi: this.httpApi,
      stageName: '$default',
      autoDeploy: true,
      throttle: { rateLimit: 50, burstLimit: 100 },
    });
  }
}
