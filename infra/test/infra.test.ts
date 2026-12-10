import * as cdk from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { loadConfig } from '../lib/config/env';
import { createApp } from '../lib/app';

process.env.CDK_DEFAULT_ACCOUNT = '123456789012';
const app = new cdk.App({ context: { stage: 'dev' } });
const { stack } = createApp(app, loadConfig(app.node));
const template = Template.fromStack(stack);

test('single unified stack named otec-aldia-dev', () => {
  const assembly = app.synth();
  expect(assembly.stacks.map((s) => s.stackName)).toEqual(['otec-aldia-dev']);
});

test('network: no NAT gateways and 2 gateway endpoints', () => {
  template.resourceCountIs('AWS::EC2::NatGateway', 0);
  template.resourceCountIs('AWS::EC2::VPCEndpoint', 2);
});

test('data: RDS t4g.micro postgres 16 gp3 + port 5432 SG', () => {
  template.hasResourceProperties('AWS::RDS::DBInstance', {
    DBInstanceClass: 'db.t4g.micro',
    Engine: 'postgres',
    StorageType: 'gp3',
    AllocatedStorage: '20',
    MaxAllocatedStorage: 50,
    MultiAZ: false,
    StorageEncrypted: true,
    BackupRetentionPeriod: 7,
    DeletionProtection: false,
  });
  template.hasResourceProperties('AWS::RDS::DBParameterGroup', { Parameters: { 'rds.force_ssl': '1' } });
  template.hasResourceProperties('AWS::EC2::SecurityGroup', {
    SecurityGroupIngress: Match.arrayWith([
      Match.objectLike({ IpProtocol: 'tcp', FromPort: 5432, ToPort: 5432, CidrIp: '0.0.0.0/0' }),
    ]),
  });
});

test('data: DynamoDB on-demand + TTL', () => {
  template.hasResourceProperties('AWS::DynamoDB::Table', {
    TableName: 'otec-aldia-dev-core',
    BillingMode: 'PAY_PER_REQUEST',
    TimeToLiveSpecification: { AttributeName: 'expires_at', Enabled: true },
  });
});

test('data: evidence bucket private + versioned', () => {
  template.hasResourceProperties('AWS::S3::Bucket', {
    VersioningConfiguration: { Status: 'Enabled' },
    PublicAccessBlockConfiguration: Match.objectLike({ BlockPublicAcls: true, RestrictPublicBuckets: true }),
  });
});

test('data: SSM parameters', () => {
  template.hasResourceProperties('AWS::SSM::Parameter', { Name: '/otec-aldia/dev/db/host' });
  template.hasResourceProperties('AWS::SSM::Parameter', { Name: '/otec-aldia/dev/dynamodb/table-name' });
});

test('backend: lambda arm64 provided.al2023 + LogGroup + HTTP API CORS', () => {
  template.hasResourceProperties('AWS::Lambda::Function', {
    Runtime: 'provided.al2023',
    Architectures: ['arm64'],
    Handler: 'bootstrap',
    MemorySize: 256,
    Timeout: 29,
  });
  template.hasResourceProperties('AWS::Logs::LogGroup', {
    LogGroupName: '/aws/lambda/otec-aldia-dev-api',
    RetentionInDays: 30,
  });
  template.hasResourceProperties('AWS::ApiGatewayV2::Api', {
    ProtocolType: 'HTTP',
    CorsConfiguration: Match.objectLike({
      AllowHeaders: Match.arrayWith(['authorization', 'content-type', 'x-organization-id']),
    }),
  });
});

test('frontend: CloudFront OAC, SPA function, no global errorResponses, and /api/* behavior', () => {
  template.resourceCountIs('AWS::CloudFront::OriginAccessControl', 1);
  template.resourceCountIs('AWS::CloudFront::Function', 1);
  template.hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: Match.objectLike({
      CustomErrorResponses: Match.absent(),
      DefaultCacheBehavior: Match.objectLike({
        FunctionAssociations: Match.arrayWith([Match.objectLike({ EventType: 'viewer-request' })]),
      }),
      CacheBehaviors: Match.arrayWith([Match.objectLike({ PathPattern: '/api/*' })]),
    }),
  });
  template.hasResourceProperties('AWS::SSM::Parameter', { Name: '/otec-aldia/dev/cloudfront/distribution-id' });
});

test('cicd: OIDC role scoped to repo, supports existingOidcProviderArn, vpcIsolated, and includeCicdOidc=false', () => {
  template.resourceCountIs('Custom::AWSCDKOpenIdConnectProvider', 1);
  template.hasResourceProperties('AWS::IAM::Role', {
    AssumeRolePolicyDocument: Match.objectLike({
      Statement: Match.arrayWith([
        Match.objectLike({
          Condition: Match.objectLike({
            StringLike: { 'token.actions.githubusercontent.com:sub': 'repo:msatch/otec-saas:*' },
          }),
        }),
      ]),
    }),
  });

  const existingArn = 'arn:aws:iam::123456789012:oidc-provider/token.actions.githubusercontent.com';
  const app2 = new cdk.App({ context: { stage: 'dev', existingOidcProviderArn: existingArn, vpcIsolated: true } });
  const t2 = Template.fromStack(createApp(app2, loadConfig(app2.node)).stack);
  t2.resourceCountIs('Custom::AWSCDKOpenIdConnectProvider', 0);
  t2.hasResourceProperties('AWS::EC2::SecurityGroupIngress', {
    IpProtocol: 'tcp',
    FromPort: 5432,
    ToPort: 5432,
  });

  const app3 = new cdk.App({ context: { stage: 'dev', includeCicdOidc: false } });
  const t3 = Template.fromStack(createApp(app3, loadConfig(app3.node)).stack);
  t3.resourceCountIs('Custom::AWSCDKOpenIdConnectProvider', 0);
});

test('tags: every taggable resource has Name=arrenda-stack-{resource_name} with distinct core names', () => {
  const json = template.toJSON() as {
    Resources: Record<string, { Type: string; Properties?: { Tags?: unknown } }>;
  };

  const nameTags: Record<string, string> = {};
  for (const [logicalId, res] of Object.entries(json.Resources)) {
    const rawTags = res.Properties?.Tags;
    if (!rawTags) continue;

    let nameValue: string | undefined;
    if (Array.isArray(rawTags)) {
      const entry = rawTags.find((t: { Key?: string; Value?: string }) => t.Key === 'Name');
      nameValue = entry?.Value;
    } else if (typeof rawTags === 'object') {
      nameValue = (rawTags as Record<string, string>).Name;
    }

    expect(nameValue).toBeDefined();
    expect(nameValue).toMatch(/^arrenda-stack-[a-z0-9-]+$/);
    nameTags[logicalId] = nameValue!;
  }

  expect(Object.keys(nameTags).length).toBeGreaterThan(15);

  const values = Object.values(nameTags);
  expect(values).toContain('arrenda-stack-network-vpc');
  expect(values).toContain('arrenda-stack-data-postgres');
  expect(values).toContain('arrenda-stack-data-db-sg');
  expect(values).toContain('arrenda-stack-data-core-table');
  expect(values).toContain('arrenda-stack-data-evidence-bucket');
  expect(values).toContain('arrenda-stack-backend-api-lambda');
  expect(values).toContain('arrenda-stack-backend-api-logs');
  expect(values).toContain('arrenda-stack-backend-http-api');
  expect(values).toContain('arrenda-stack-frontend-bucket');
  expect(values).toContain('arrenda-stack-frontend-cdn');
  expect(values).toContain('arrenda-stack-cicd-oidc-deploy-role');
  expect(new Set(values).size).toBe(values.length);
});
