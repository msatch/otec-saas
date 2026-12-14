import runtimeParameters from '../lib/config/runtime-parameters.json';
import * as cdk from 'aws-cdk-lib';
import { Template, Match } from 'aws-cdk-lib/assertions';
import { loadConfig, PLACEHOLDER_LAMBDA } from '../lib/config/env';
import { createApp } from '../lib/app';

process.env.CDK_DEFAULT_ACCOUNT = '123456789012';
process.env.LAMBDA_ASSET_PATH = PLACEHOLDER_LAMBDA;
const app = new cdk.App();
const config = loadConfig(app.node);
const { stack } = createApp(app, config);
const template = Template.fromStack(stack);

test('single unified prod stack named otec-aldia-prod in us-west-2', () => {
  expect(config.stage).toBe('prod');
  expect(config.region).toBe('us-west-2');
  const assembly = app.synth();
  expect(assembly.stacks.map((s) => s.stackName)).toEqual(['otec-aldia-prod']);
});

test('network: one NAT gateway and 2 gateway endpoints', () => {
  template.resourceCountIs('AWS::EC2::NatGateway', 1);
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
    DeletionProtection: true,
    MasterUsername: 'otec_admin',
    MasterUserPassword: '{{resolve:ssm-secure:/otec-aldia/prod/db/password}}',
  });
  template.hasResourceProperties('AWS::RDS::DBParameterGroup', { Parameters: { 'rds.force_ssl': '1' } });
  template.hasResourceProperties('AWS::RDS::DBInstance', { PubliclyAccessible: false });
  const dbGroups = template.findResources('AWS::EC2::SecurityGroup', {
    Properties: { GroupDescription: 'OTEC Al Dia RDS' },
  });
  expect(Object.keys(dbGroups)).toHaveLength(1);
  expect(Object.values(dbGroups)[0].Properties.SecurityGroupIngress).toBeUndefined();
  const rules = Object.values(template.findResources('AWS::EC2::SecurityGroupIngress'));
  expect(rules).toHaveLength(1);
  const rule = rules[0].Properties;
  expect(rule.GroupId).toEqual({ 'Fn::GetAtt': [Object.keys(dbGroups)[0], 'GroupId'] });
  expect(rule).toMatchObject({ IpProtocol: 'tcp', FromPort: 5432, ToPort: 5432 });
  for (const suffix of ['api', 'migrate']) {
    template.hasResourceProperties('AWS::Lambda::Function', {
      FunctionName: 'otec-aldia-prod-' + suffix,
      VpcConfig: { SecurityGroupIds: [rule.SourceSecurityGroupId], SubnetIds: Match.anyValue() },
    });
  }
  template.hasResourceProperties('AWS::IAM::Policy', {
    PolicyDocument: { Statement: Match.arrayWith([Match.objectLike({ Action: 'lambda:InvokeFunction' })]) },
  });
});

test('data: DynamoDB on-demand + TTL + PITR', () => {
  template.hasResourceProperties('AWS::DynamoDB::Table', {
    TableName: 'otec-aldia-prod-core',
    BillingMode: 'PAY_PER_REQUEST',
    TimeToLiveSpecification: { AttributeName: 'expires_at', Enabled: true },
    PointInTimeRecoverySpecification: { PointInTimeRecoveryEnabled: true },
  });
});

test('data: evidence bucket private + versioned', () => {
  template.hasResourceProperties('AWS::S3::Bucket', {
    VersioningConfiguration: { Status: 'Enabled' },
    PublicAccessBlockConfiguration: Match.objectLike({ BlockPublicAcls: true, RestrictPublicBuckets: true }),
  });
});

test('data: SSM parameters including otec_app separation and Phase 6 billing', () => {
  template.hasResourceProperties('AWS::SSM::Parameter', { Name: '/otec-aldia/prod/db/host' });
  template.hasResourceProperties('AWS::SSM::Parameter', {
    Name: '/otec-aldia/prod/db/username',
    Value: 'otec_app',
  });
  template.hasResourceProperties('AWS::SSM::Parameter', {
    Name: '/otec-aldia/prod/db/admin-username',
    Value: 'otec_admin',
  });
  template.hasResourceProperties('AWS::SSM::Parameter', { Name: '/otec-aldia/prod/dynamodb/table-name' });
  template.hasResourceProperties('AWS::SSM::Parameter', {
    Name: '/otec-aldia/prod/billing/uf-clp-rate',
    Value: '38500',
  });
  template.hasResourceProperties('AWS::SSM::Parameter', {
    Name: '/otec-aldia/prod/auth/jwt-issuer',
    Value: 'https://otec-aldia-prod.internal',
  });
  template.hasResourceProperties('AWS::SSM::Parameter', {
    Name: '/otec-aldia/prod/auth/jwt-audience',
    Value: 'otec-aldia-prod-web',
  });
});

test('backend: lambda arm64 provided.al2023 + LogGroup + HTTP API CORS + EventBridge Scheduler', () => {
  template.hasResourceProperties('AWS::Lambda::Function', {
    Runtime: 'provided.al2023',
    Architectures: ['arm64'],
    Handler: 'bootstrap',
    MemorySize: 256,
    Timeout: 29,
  });
  template.hasResourceProperties('AWS::Logs::LogGroup', {
    LogGroupName: '/aws/lambda/otec-aldia-prod-api',
    RetentionInDays: 365,
  });
  template.hasResourceProperties('AWS::ApiGatewayV2::Api', {
    ProtocolType: 'HTTP',
    CorsConfiguration: Match.objectLike({
      AllowHeaders: Match.arrayWith([
        'authorization',
        'content-type',
        'x-organization-id',
        'idempotency-key',
        'x-requested-with',
      ]),
    }),
  });
  template.hasResourceProperties('AWS::Scheduler::Schedule', {
    Name: 'otec-aldia-prod-daily-reminders',
    ScheduleExpression: 'cron(0 8 * * ? *)',
    ScheduleExpressionTimezone: 'America/Santiago',
    State: 'ENABLED',
    Target: Match.objectLike({
      Input: JSON.stringify({ task: 'daily_reminders' }),
    }),
  });
  template.hasResourceProperties('AWS::IAM::Role', {
    RoleName: 'otec-aldia-prod-daily-reminders-role',
    AssumeRolePolicyDocument: Match.objectLike({
      Statement: Match.arrayWith([
        Match.objectLike({
          Principal: { Service: 'scheduler.amazonaws.com' },
        }),
      ]),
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
  template.hasResourceProperties('AWS::SSM::Parameter', { Name: '/otec-aldia/prod/cloudfront/distribution-id' });
  template.hasResourceProperties('AWS::SSM::Parameter', { Name: '/otec-aldia/prod/app/public-base-url' });
  template.hasResourceProperties('AWS::CloudFront::ResponseHeadersPolicy', {
    ResponseHeadersPolicyConfig: Match.objectLike({
      SecurityHeadersConfig: Match.objectLike({
        ContentSecurityPolicy: Match.objectLike({
          ContentSecurityPolicy: Match.stringLikeRegexp('https://accounts\\.google\\.com/gsi/client'),
        }),
      }),
      CustomHeadersConfig: {
        Items: Match.arrayWith([
          Match.objectLike({
            Header: 'Cross-Origin-Opener-Policy',
            Value: 'same-origin-allow-popups',
          }),
          Match.objectLike({
            Header: 'Permissions-Policy',
            Value: 'identity-credentials-get=(self "https://accounts.google.com")',
          }),
        ]),
      },
    }),
  });
});

test('cicd: OIDC role scoped to repo, supports existingOidcProviderArn (context & env), and includeCicdOidc=false', () => {
  template.resourceCountIs('Custom::AWSCDKOpenIdConnectProvider', 1);
  template.hasResourceProperties('AWS::IAM::Role', {
    AssumeRolePolicyDocument: Match.objectLike({
      Statement: Match.arrayWith([
        Match.objectLike({
          Condition: Match.objectLike({
            StringLike: {
              'token.actions.githubusercontent.com:sub': [
                'repo:msatch/otec-saas:*',
                'repo:msatch@68572928/otec-saas@1491942463:*',
              ],
            },
          }),
        }),
      ]),
    }),
  });

  const existingArn = 'arn:aws:iam::782070146500:oidc-provider/token.actions.githubusercontent.com';
  const app2 = new cdk.App({ context: { stage: 'prod', existingOidcProviderArn: existingArn } });
  const t2 = Template.fromStack(createApp(app2, loadConfig(app2.node)).stack);
  t2.resourceCountIs('Custom::AWSCDKOpenIdConnectProvider', 0);
  t2.hasResourceProperties('AWS::EC2::SecurityGroupIngress', {
    IpProtocol: 'tcp',
    FromPort: 5432,
    ToPort: 5432,
  });

  const app3 = new cdk.App({ context: { stage: 'prod', includeCicdOidc: false } });
  const t3 = Template.fromStack(createApp(app3, loadConfig(app3.node)).stack);
  t3.resourceCountIs('Custom::AWSCDKOpenIdConnectProvider', 0);
});

test('tags: every taggable resource has Name=otec-stack-{resource_name} with distinct core names', () => {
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
    expect(nameValue).toMatch(/^otec-stack-[a-z0-9-]+$/);
    nameTags[logicalId] = nameValue!;
  }

  expect(Object.keys(nameTags).length).toBeGreaterThan(15);

  const values = Object.values(nameTags);
  expect(values).toContain('otec-stack-network-vpc');
  expect(values).toContain('otec-stack-data-postgres');
  expect(values).toContain('otec-stack-data-db-sg');
  expect(values).toContain('otec-stack-data-core-table');
  expect(values).toContain('otec-stack-data-evidence-bucket');
  expect(values).toContain('otec-stack-backend-api-lambda');
  expect(values).toContain('otec-stack-backend-api-logs');
  expect(values).toContain('otec-stack-backend-http-api');
  expect(values).toContain('otec-stack-backend-daily-reminders-role');
  expect(values).toContain('otec-stack-frontend-bucket');
  expect(values).toContain('otec-stack-frontend-cdn');
  expect(values).toContain('otec-stack-cicd-oidc-deploy-role');
  expect(new Set(values).size).toBe(values.length);
});

test('custom domain: provisions us-east-1 ACM cert, Route 53 Alias records, canonical redirect from CloudFront, and OAuth/CSRF origin config', () => {
  const domainApp = new cdk.App({
    context: {
      stage: 'prod',
      domainName: 'docotec.cl',
      hostedZoneId: '/hostedzone/Z00530712869WM7KVE5T1',
    },
  });
  const domainConfig = loadConfig(domainApp.node);
  const { stack: domainStack } = createApp(domainApp, domainConfig);
  const domainTemplate = Template.fromStack(domainStack);
  const assembly = domainApp.synth();

  expect(assembly.stacks.map((s) => s.stackName).sort()).toEqual([
    'otec-aldia-prod',
    'otec-aldia-prod-cert',
  ]);

  const certArtifact = assembly.getStackByName('otec-aldia-prod-cert');
  expect(certArtifact.environment.region).toBe('us-east-1');
  const certTemplate = Template.fromJSON(certArtifact.template as Record<string, unknown>);
  certTemplate.hasResourceProperties('AWS::CertificateManager::Certificate', {
    DomainName: 'docotec.cl',
    SubjectAlternativeNames: ['www.docotec.cl'],
    ValidationMethod: 'DNS',
    DomainValidationOptions: Match.arrayWith([
      Match.objectLike({
        DomainName: 'docotec.cl',
        HostedZoneId: 'Z00530712869WM7KVE5T1',
      }),
    ]),
  });

  domainTemplate.hasResourceProperties('AWS::CloudFront::Distribution', {
    DistributionConfig: Match.objectLike({
      Aliases: ['docotec.cl', 'www.docotec.cl'],
      ViewerCertificate: Match.objectLike({
        MinimumProtocolVersion: 'TLSv1.2_2021',
        SslSupportMethod: 'sni-only',
      }),
    }),
  });

  domainTemplate.hasResourceProperties('AWS::CloudFront::Function', {
    Name: 'otec-aldia-prod-spa-rewrite',
    FunctionCode: Match.stringLikeRegexp("https://docotec\\.cl"),
  });
  domainTemplate.hasResourceProperties('AWS::CloudFront::Function', {
    Name: 'otec-aldia-prod-spa-rewrite',
    FunctionCode: Match.stringLikeRegexp('statusCode:\\s*301'),
  });

  for (const [name, type] of [
    ['docotec.cl.', 'A'],
    ['docotec.cl.', 'AAAA'],
    ['www.docotec.cl.', 'A'],
    ['www.docotec.cl.', 'AAAA'],
  ] as const) {
    domainTemplate.hasResourceProperties('AWS::Route53::RecordSet', {
      HostedZoneId: 'Z00530712869WM7KVE5T1',
      Name: name,
      Type: type,
      AliasTarget: Match.objectLike({
        DNSName: { 'Fn::GetAtt': [Match.stringLikeRegexp('^FrontendCdn'), 'DomainName'] },
      }),
    });
  }

  domainTemplate.hasResourceProperties('AWS::SSM::Parameter', {
    Name: '/otec-aldia/prod/app/public-base-url',
    Value: 'https://docotec.cl',
  });
  domainTemplate.hasResourceProperties('AWS::SSM::Parameter', {
    Name: '/otec-aldia/prod/app/cors-allowed-origins',
    Value: 'https://docotec.cl,http://localhost:5173',
  });
  domainTemplate.hasResourceProperties('AWS::Lambda::Function', {
    Environment: {
      Variables: Match.objectLike({
        PUBLIC_BASE_URL: 'https://docotec.cl',
      }),
    },
  });

  // Cross-region GitHub Actions OIDC deploy role must cover us-east-1 cert stack + CDK exports
  const partitionArn = (suffix: string) => ({
    'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, suffix]],
  });
  domainTemplate.hasResourceProperties('AWS::IAM::Policy', {
    PolicyDocument: {
      Statement: Match.arrayWith([
        Match.objectLike({
          Action: ['ssm:GetParameter', 'ssm:GetParameters', 'ssm:GetParametersByPath'],
          Resource: Match.arrayWith([
            partitionArn(':ssm:us-west-2:123456789012:parameter/cdk/exports/*'),
            partitionArn(':ssm:us-east-1:123456789012:parameter/cdk-bootstrap/*'),
            partitionArn(':ssm:us-east-1:123456789012:parameter/cdk/exports/*'),
          ]),
        }),
        Match.objectLike({
          Action: 'cloudformation:DescribeStacks',
          Resource: Match.arrayWith([
            partitionArn(':cloudformation:us-east-1:123456789012:stack/otec-aldia-prod*/*'),
            partitionArn(':cloudformation:us-east-1:123456789012:stack/CDKToolkit/*'),
          ]),
        }),
      ]),
    },
  });
});

test('custom domain: rejects partial domainName / hostedZoneId configuration', () => {
  const onlyDomain = new cdk.App({ context: { stage: 'prod', domainName: 'docotec.cl' } });
  expect(() => loadConfig(onlyDomain.node)).toThrow(/domainName and hostedZoneId must be provided together/);

  const onlyZone = new cdk.App({ context: { stage: 'prod', hostedZoneId: 'Z00530712869WM7KVE5T1' } });
  expect(() => loadConfig(onlyZone.node)).toThrow(/domainName and hostedZoneId must be provided together/);
});
test('mail feedback and operational alarms', () => {
  template.resourceCountIs('AWS::SES::ConfigurationSet', 1);
  template.hasResourceProperties('AWS::CloudWatch::Alarm', { MetricName: 'Errors' });
});

function apiRoleId(t: Template): string {
  const [api] = Object.values(t.findResources('AWS::Lambda::Function', {
    Properties: { FunctionName: 'otec-aldia-prod-api' },
  }));
  return api.Properties.Role['Fn::GetAtt'][0];
}

function apiRoleStatements(t: Template) {
  const roleId = apiRoleId(t);
  const role = t.toJSON().Resources[roleId].Properties;
  // Only the standard logging and VPC policies are attached outside this template.
  const executionPolicies = ['AWSLambdaBasicExecutionRole', 'AWSLambdaVPCAccessExecutionRole'];
  expect(role.ManagedPolicyArns).toEqual(executionPolicies.map(name => ({
    'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, `:iam::aws:policy/service-role/${name}`]],
  })));
  const attached = [
    ...Object.values(t.findResources('AWS::IAM::Policy')),
    ...Object.values(t.findResources('AWS::IAM::ManagedPolicy')),
  ]
    .map(p => p.Properties)
    .filter(p => p.Roles?.some((r: { Ref: string }) => r.Ref === roleId));
  return [...attached, ...(role.Policies ?? [])].flatMap(p => p.PolicyDocument.Statement);
}

function parameterGrants(t: Template) {
  return apiRoleStatements(t).filter(s => s.Effect === 'Allow' && (
    s.NotAction || [s.Action].flat().some((a: string) => /^(ssm:|kms:|[^:]*[?*])/i.test(a))
  ));
}

const regionalArn = (suffix: string) => ({
  'Fn::Join': ['', ['arn:', { Ref: 'AWS::Partition' }, `:${suffix}`]],
});
const parameterArn = (key: string) =>
  regionalArn(`ssm:us-west-2:123456789012:parameter/otec-aldia/prod/${key}`);

function expectNamedReads(t: Template) {
  const keys = [...runtimeParameters.plain, ...runtimeParameters.secure];
  expect(keys).toContain('db/password');
  expect(keys).toContain('db/platform-password');
  expect(keys).toContain('billing/bsale-json');
  expect(keys.some(k => /admin|[?*]/.test(k))).toBe(false);
  const grants = parameterGrants(t);
  expect(grants.flatMap(s => s.Action).sort()).toEqual(['kms:Decrypt', 'ssm:GetParameters']);
  const reads = grants.find(s => [s.Action].flat().includes('ssm:GetParameters'));
  expect(reads.Resource).toEqual(keys.map(parameterArn));
}

test('API role permits only named GetParameters reads and bound KMS decryption', () => {
  expectNamedReads(template);
});

test('API role check rejects an extra broad managed grant alongside the named reads', () => {
  expectNamedReads(template);
  const widened = JSON.parse(JSON.stringify(template.toJSON()));
  widened.Resources.ExtraPolicy = {
    Type: 'AWS::IAM::ManagedPolicy',
    Properties: {
      Roles: [{ Ref: apiRoleId(template) }],
      PolicyDocument: {
        Version: '2012-10-17',
        Statement: [{ Effect: 'Allow', Action: ['ssm:GetParameters'], Resource: '*' }],
      },
    },
  };
  const unsafeTemplate = Template.fromJSON(widened);
  expect(() => expectNamedReads(unsafeTemplate)).toThrow();
});

test('API role binds KMS to SSM and the secure parameter encryption contexts', () => {
  const decrypt = parameterGrants(template).find(s => [s.Action].flat().includes('kms:Decrypt'));
  expect(decrypt.Resource).toEqual(regionalArn('kms:us-west-2:123456789012:key/*'));
  expect(decrypt.Condition).toEqual({
    StringEquals: {
      'kms:ViaService': 'ssm.us-west-2.amazonaws.com',
      'kms:EncryptionContext:PARAMETER_ARN': runtimeParameters.secure.map(parameterArn),
    },
  });
});
