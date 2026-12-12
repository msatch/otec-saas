import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import { Construct } from 'constructs';
import { EnvConfig, prefix, ssmPrefix } from '../config/env';

export interface DataConstructProps {
  config: EnvConfig;
  vpc: ec2.IVpc;
}

export class DataConstruct extends Construct {
  public readonly database: rds.DatabaseInstance;
  public readonly dbSecurityGroup: ec2.SecurityGroup;
  public readonly table: dynamodb.Table;
  public readonly evidenceBucket: s3.Bucket;

  constructor(scope: Construct, id: string, props: DataConstructProps) {
    super(scope, id);
    const { config, vpc } = props;
    const stack = cdk.Stack.of(this);
    const isProd = config.isProd;
    const removal = isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY;
    const sp = ssmPrefix(config.stage);

    const parameterGroup = new rds.ParameterGroup(this, 'PgParams', {
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_16 }),
      parameters: { 'rds.force_ssl': '1' },
    });

    this.dbSecurityGroup = new ec2.SecurityGroup(this, 'DbSg', {
      vpc,
      description: 'OTEC Al Dia RDS',
      allowAllOutbound: false,
    });
    if (!config.vpcIsolated) {
      this.dbSecurityGroup.addIngressRule(
        ec2.Peer.ipv4(config.dbAllowedCidr),
        ec2.Port.tcp(5432),
        'PostgreSQL access (SSL enforced via rds.force_ssl=1)',
      );
    }

    this.database = new rds.DatabaseInstance(this, 'Postgres', {
      instanceIdentifier: `${prefix(config.stage)}-pg`,
      engine: rds.DatabaseInstanceEngine.postgres({ version: rds.PostgresEngineVersion.VER_16 }),
      instanceType: ec2.InstanceType.of(ec2.InstanceClass.T4G, ec2.InstanceSize.MICRO),
      vpc,
      vpcSubnets: { subnetType: config.vpcIsolated ? ec2.SubnetType.PRIVATE_ISOLATED : ec2.SubnetType.PUBLIC },
      publiclyAccessible: !config.vpcIsolated,
      securityGroups: [this.dbSecurityGroup],
      parameterGroup,
      databaseName: 'otec_aldia',
      credentials: rds.Credentials.fromPassword(
        'otec_admin',
        cdk.SecretValue.ssmSecure(`${sp}/db/password`),
      ),
      storageType: rds.StorageType.GP3,
      allocatedStorage: 20,
      maxAllocatedStorage: 50,
      multiAz: false,
      storageEncrypted: true,
      backupRetention: cdk.Duration.days(7),
      deletionProtection: isProd,
      removalPolicy: removal,
    });

    this.table = new dynamodb.Table(this, 'CoreTable', {
      tableName: `${prefix(config.stage)}-core`,
      partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      timeToLiveAttribute: 'expires_at',
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: isProd },
      removalPolicy: removal,
    });
    this.table.addGlobalSecondaryIndex({
      indexName: 'GSI1',
      partitionKey: { name: 'GSI1PK', type: dynamodb.AttributeType.STRING },
      sortKey: { name: 'GSI1SK', type: dynamodb.AttributeType.STRING },
    });

    this.evidenceBucket = new s3.Bucket(this, 'EvidenceBucket', {
      bucketName: `${prefix(config.stage)}-evidence-${stack.account}-${stack.region}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      versioned: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      removalPolicy: removal,
      lifecycleRules: [
        {
          id: 'glacier-ir-after-1y',
          transitions: [{ storageClass: s3.StorageClass.GLACIER_INSTANT_RETRIEVAL, transitionAfter: cdk.Duration.days(365) }],
          noncurrentVersionTransitions: [
            { storageClass: s3.StorageClass.GLACIER_INSTANT_RETRIEVAL, transitionAfter: cdk.Duration.days(365) },
          ],
          // NCh 2728 3-year cycle: never expire before 1,095 days.
          noncurrentVersionExpiration: cdk.Duration.days(1095 + 365),
        },
      ],
    });

    const params: Record<string, string> = {
      'app/environment': config.stage,
      'app/cors-allowed-origins': config.corsAllowedOrigins.join(','),
      'db/host': this.database.dbInstanceEndpointAddress,
      'db/port': this.database.dbInstanceEndpointPort,
      'db/name': 'otec_aldia',
      // Runtime Lambda uses non-owner NOBYPASSRLS role provisioned by scripts/migrate.mjs.
      'db/username': 'otec_app',
      // Admin/migration role used exclusively by RDS master & scripts/migrate.mjs.
      'db/admin-username': 'otec_admin',
      'dynamodb/table-name': this.table.tableName,
      's3/evidence-bucket': this.evidenceBucket.bucketName,
      'auth/jwt-issuer': `https://${prefix(config.stage)}.internal`,
      'auth/jwt-audience': `${prefix(config.stage)}-web`,
      // Phase 6 Billing (SecureString provider secrets seeded via scripts/seed-ssm.{sh,ps1}).
      'billing/uf-clp-rate': '38500',
    };
    for (const [name, value] of Object.entries(params)) {
      new ssm.StringParameter(this, `Param-${name.replace(/[/]/g, '-')}`, {
        parameterName: `${sp}/${name}`,
        stringValue: value,
        tier: ssm.ParameterTier.STANDARD,
      });
    }
  }
}
