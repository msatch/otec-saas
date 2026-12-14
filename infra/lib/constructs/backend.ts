import { cpSync } from 'node:fs';
import { join } from 'node:path';
import { buildSync } from 'esbuild';
import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import * as integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as scheduler from 'aws-cdk-lib/aws-scheduler';
import * as ses from 'aws-cdk-lib/aws-ses';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as subscribers from 'aws-cdk-lib/aws-sns-subscriptions';
import * as cw from 'aws-cdk-lib/aws-cloudwatch';
import * as actions from 'aws-cdk-lib/aws-cloudwatch-actions';
import { Construct } from 'constructs';
import runtimeParameters from '../config/runtime-parameters.json';
import { EnvConfig, prefix, ssmPrefix } from '../config/env';

export interface BackendConstructProps {
  config: EnvConfig;
  vpc: ec2.IVpc;
  dbSecurityGroup: ec2.ISecurityGroup;
  databaseId: string;
  table: dynamodb.ITable;
  evidenceBucket: s3.IBucket;
}

export class BackendConstruct extends Construct {
  public readonly function: lambda.Function;
  public readonly httpApi: apigw.HttpApi;
  public readonly dailyRemindersSchedule: scheduler.CfnSchedule;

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

    const lambdaSg = new ec2.SecurityGroup(this, 'LambdaSg', {
      vpc,
      description: 'DOCOTEC application and migration functions',
    });
    const network = {
      vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [lambdaSg],
    };
    dbSecurityGroup.addIngressRule(lambdaSg, ec2.Port.tcp(5432), 'Private PostgreSQL');
    const migrations = join(__dirname, '../../../backend/migrations');
    const migrator = new lambda.Function(this, 'Migrate', {
      ...network,
      functionName: `${prefix(config.stage)}-migrate`,
      runtime: lambda.Runtime.NODEJS_22_X,
      handler: 'index.handler',
      timeout: cdk.Duration.minutes(5),
      environment: { STAGE: config.stage, NODE_EXTRA_CA_CERTS: '/var/runtime/ca-cert.pem' },
      code: lambda.Code.fromAsset(migrations, {
        assetHashType: cdk.AssetHashType.OUTPUT,
        bundling: {
          image: lambda.Runtime.NODEJS_22_X.bundlingImage,
          local: {
            tryBundle(outputDir) {
              buildSync({
                entryPoints: [join(__dirname, '../../migration/index.cjs')],
                outfile: join(outputDir, 'index.js'),
                platform: 'node', target: 'node22', bundle: true,
                external: ['@aws-sdk/client-ssm', 'pg-native'],
              });
              cpSync(migrations, join(outputDir, 'migrations'), { recursive: true });
              return true;
            },
          },
        },
      }),
    });
    migrator.addToRolePolicy(new iam.PolicyStatement({
      actions: ['ssm:GetParameters'],
      resources: [`arn:${stack.partition}:ssm:${stack.region}:${stack.account}:parameter${sp}/db/*`],
    }));

    this.function = new lambda.Function(this, 'ApiLambda', {
      functionName: `${prefix(config.stage)}-api`,
      runtime: lambda.Runtime.PROVIDED_AL2023,
      architecture: lambda.Architecture.ARM_64,
      handler: 'bootstrap',
      code: lambda.Code.fromAsset(config.lambdaAssetPath),
      memorySize: 256,
      timeout: cdk.Duration.seconds(29),
      logGroup,
      ...network,
      environment: {
        STAGE: config.stage,
        SSM_PREFIX: sp,
        RUST_LOG: config.isProd ? 'info' : 'debug',
        ...(config.publicBaseUrl ? { PUBLIC_BASE_URL: config.publicBaseUrl } : {}),
      },
    });

    // Never grant the parent path. It also contains migration-only credentials.
    const parameterArn = (name: string) =>
      `arn:${stack.partition}:ssm:${stack.region}:${stack.account}:parameter${sp}/${name}`;
    const secureArns = runtimeParameters.secure.map(parameterArn);
    this.function.addToRolePolicy(new iam.PolicyStatement({
      actions: ['ssm:GetParameters'],
      resources: [...runtimeParameters.plain.map(parameterArn), ...secureArns],
    }));
    this.function.addToRolePolicy(new iam.PolicyStatement({
      actions: ['kms:Decrypt'],
      resources: [`arn:${stack.partition}:kms:${stack.region}:${stack.account}:key/*`],
      conditions: {
        StringEquals: {
          'kms:ViaService': `ssm.${stack.region}.amazonaws.com`,
          'kms:EncryptionContext:PARAMETER_ARN': secureArns,
        },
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
        allowHeaders: ['authorization', 'content-type', 'x-organization-id', 'idempotency-key', 'x-requested-with'],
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

    // EventBridge Scheduler: daily NCh 2728 expiry alerts, 30-60d CAPA efficacy
    // reminders, and audit countdown checks (08:00 America/Santiago).
    const schedulerRole = new iam.Role(this, 'DailyRemindersRole', {
      roleName: `${prefix(config.stage)}-daily-reminders-role`,
      assumedBy: new iam.ServicePrincipal('scheduler.amazonaws.com'),
      description: 'Invokes OTEC Al Dia Lambda for daily NCh 2728 reminders',
    });
    this.function.grantInvoke(schedulerRole);

    const feedback = new sns.Topic(this, 'DeliveryFeedback');
    const mailSet = new ses.CfnConfigurationSet(this, 'TransactionalMail', {
      name: `${prefix(config.stage)}-mail`,
    });
    const setArn = stack.formatArn({
      service: 'ses',
      resource: 'configuration-set',
      resourceName: mailSet.ref,
    });
    const policy = feedback.addToResourcePolicy(
      new iam.PolicyStatement({
        principals: [new iam.ServicePrincipal('ses.amazonaws.com')],
        actions: ['sns:Publish'],
        resources: [feedback.topicArn],
        conditions: {
          StringEquals: { 'AWS:SourceAccount': stack.account },
          ArnEquals: { 'AWS:SourceArn': setArn },
        },
      }),
    );
    const events = new ses.CfnConfigurationSetEventDestination(this, 'MailEvents', {
      configurationSetName: mailSet.ref,
      eventDestination: {
        enabled: true,
        name: 'delivery-feedback',
        matchingEventTypes: ['DELIVERY', 'BOUNCE', 'COMPLAINT', 'REJECT'],
        snsDestination: { topicArn: feedback.topicArn },
      },
    });
    if (policy.policyDependable) events.node.addDependency(policy.policyDependable);
    feedback.addSubscription(new subscribers.LambdaSubscription(this.function));
    this.function.addEnvironment('MAIL_SET', mailSet.ref);
    this.function.addEnvironment('MAIL_TOPIC', feedback.topicArn);
    const sender = this.node.tryGetContext('mailFrom') || process.env.MAIL_FROM;
    if (sender) {
      this.function.addEnvironment('MAIL_FROM', sender);
      this.function.addToRolePolicy(new iam.PolicyStatement({
        actions: ['ses:GetAccount'], resources: ['*'],
      }));
      this.function.addToRolePolicy(
        new iam.PolicyStatement({
          actions: ['ses:SendEmail'],
          resources: [stack.formatArn({ service: 'ses', resource: 'identity', resourceName: '*' }), setArn],
          conditions: { StringEquals: { 'ses:FromAddress': sender } },
        }),
      );
    }
    new scheduler.CfnSchedule(this, 'LifecycleMail', {
      scheduleExpression: 'rate(5 minutes)',
      flexibleTimeWindow: { mode: 'OFF' },
      target: {
        arn: this.function.functionArn,
        roleArn: schedulerRole.roleArn,
        input: JSON.stringify({ task: 'mail' }),
      },
    });
    const alerts = new sns.Topic(this, 'Operations');
    if (process.env.OPS_ALERT_EMAIL)
      alerts.addSubscription(new subscribers.EmailSubscription(process.env.OPS_ALERT_EMAIL));
    new cdk.CfnOutput(this, 'OperationsTopic', { value: alerts.topicArn });
    const alarm = (id: string, metric: cw.IMetric, threshold: number) => {
      new cw.Alarm(this, id, {
        metric,
        threshold,
        evaluationPeriods: 1,
        treatMissingData: cw.TreatMissingData.NOT_BREACHING,
      }).addAlarmAction(new actions.SnsAction(alerts));
    };
    alarm('FunctionFailures', this.function.metricErrors({ statistic: 'Sum' }), 1);
    alarm('Throttled', this.function.metricThrottles({ statistic: 'Sum' }), 1);
    alarm(
      'DatabaseCPU',
      new cw.Metric({
        namespace: 'AWS/RDS',
        metricName: 'CPUUtilization',
        dimensionsMap: { DBInstanceIdentifier: props.databaseId },
      }),
      85,
    );
    const failures = new logs.MetricFilter(this, 'BusinessFailures', {
      logGroup,
      metricNamespace: prefix(config.stage),
      metricName: 'ProcessingFailures',
      metricValue: '1',
      filterPattern: logs.FilterPattern.anyTerm(
        'lifecycle_delivery_uncertain',
        'Mercado Pago reconciliation deferred',
        'lifecycle_queue_overdue',
      ),
    });
    alarm('ProcessingErrors', failures.metric({ statistic: 'Sum' }), 1);

    new scheduler.CfnSchedule(this, 'BillingReconciliation', {
      scheduleExpression: 'rate(1 minute)',
      flexibleTimeWindow: { mode: 'OFF' },
      target: { arn: this.function.functionArn, roleArn: schedulerRole.roleArn,
        input: JSON.stringify({ task: 'billing_reconcile' }) },
    });

    this.dailyRemindersSchedule = new scheduler.CfnSchedule(this, 'DailyRemindersSchedule', {
      name: `${prefix(config.stage)}-daily-reminders`,
      description: 'Daily NCh 2728 expiry alerts, 30-60d CAPA efficacy reminders, and audit countdown checks',
      scheduleExpression: 'cron(0 8 * * ? *)',
      scheduleExpressionTimezone: 'America/Santiago',
      flexibleTimeWindow: {
        mode: 'FLEXIBLE',
        maximumWindowInMinutes: 15,
      },
      state: 'ENABLED',
      target: {
        arn: this.function.functionArn,
        roleArn: schedulerRole.roleArn,
        input: JSON.stringify({ task: 'daily_reminders' }),
        retryPolicy: {
          maximumEventAgeInSeconds: 3600,
          maximumRetryAttempts: 2,
        },
      },
    });
  }
}
