import * as cdk from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as route53 from 'aws-cdk-lib/aws-route53';
import * as route53Targets from 'aws-cdk-lib/aws-route53-targets';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import { Construct } from 'constructs';
import { EnvConfig, prefix, ssmPrefix } from '../config/env';

export interface FrontendConstructProps {
  config: EnvConfig;
  httpApi: apigw.IHttpApi;
  certificate?: acm.ICertificate;
}

function buildSpaViewerRequestCode(apexDomain?: string): string {
  if (!apexDomain) {
    return "function handler(event) { var req = event.request; if (!req.uri.includes('.')) { req.uri = '/index.html'; } return req; }";
  }

  return [
    'function handler(event) {',
    '  var req = event.request;',
    '  var host = req.headers.host && req.headers.host.value;',
    `  if (host && host.toLowerCase() !== '${apexDomain}') {`,
    '    var qsParts = [];',
    '    for (var key in req.querystring) {',
    '      var entry = req.querystring[key];',
    '      if (entry.multiValue) {',
    '        for (var i = 0; i < entry.multiValue.length; i++) {',
    "          qsParts.push(encodeURIComponent(key) + '=' + encodeURIComponent(entry.multiValue[i].value));",
    '        }',
    "      } else if (entry.value !== '') {",
    "        qsParts.push(encodeURIComponent(key) + '=' + encodeURIComponent(entry.value));",
    '      } else {',
    '        qsParts.push(encodeURIComponent(key));',
    '      }',
    '    }',
    "    var qs = qsParts.length > 0 ? '?' + qsParts.join('&') : '';",
    '    return {',
    '      statusCode: 301,',
    "      statusDescription: 'Moved Permanently',",
    '      headers: {',
    `        location: { value: 'https://${apexDomain}' + req.uri + qs }`,
    '      }',
    '    };',
    '  }',
    "  if (!req.uri.includes('.')) { req.uri = '/index.html'; }",
    '  return req;',
    '}',
  ].join('\n');
}

export class FrontendConstruct extends Construct {
  public readonly bucket: s3.Bucket;
  public readonly distribution: cloudfront.Distribution;
  public readonly publicAppUrl: string;

  constructor(scope: Construct, id: string, props: FrontendConstructProps) {
    super(scope, id);
    const { config, httpApi, certificate } = props;
    const stack = cdk.Stack.of(this);
    const sp = ssmPrefix(config.stage);
    const removal = config.isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY;
    const apexDomain = config.domainName;
    const wwwDomain = apexDomain ? `www.${apexDomain}` : undefined;

    this.bucket = new s3.Bucket(this, 'Bucket', {
      bucketName: `${prefix(config.stage)}-frontend-${stack.account}-${stack.region}`,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      enforceSSL: true,
      encryption: s3.BucketEncryption.S3_MANAGED,
      removalPolicy: removal,
      autoDeleteObjects: !config.isProd,
    });

    const apiDomain = cdk.Fn.select(2, cdk.Fn.split('/', httpApi.apiEndpoint));

    const spaRewriteFn = new cloudfront.Function(this, 'SpaRewrite', {
      functionName: `${prefix(config.stage)}-spa-rewrite`,
      comment: apexDomain
        ? `Redirects www.${apexDomain} and *.cloudfront.net to https://${apexDomain} and rewrites SPA routes`
        : 'Rewrites extensionless SPA routes to /index.html',
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(buildSpaViewerRequestCode(apexDomain)),
    });

    const securityHeadersPolicy = new cloudfront.ResponseHeadersPolicy(this, 'SecurityHeaders', {
      responseHeadersPolicyName: `${prefix(config.stage)}-security-headers`,
      comment: 'Security headers for DOCOTEC SPA + Google Identity Services (COOP, CSP, FedCM)',
      securityHeadersBehavior: {
        contentSecurityPolicy: {
          contentSecurityPolicy: [
            "default-src 'self'",
            "script-src 'self' https://accounts.google.com/gsi/client",
            "style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style",
            "frame-src 'self' https://accounts.google.com/gsi/",
            "connect-src 'self' https://accounts.google.com/gsi/ https://*.amazonaws.com",
            "img-src 'self' data: blob: https://*.googleusercontent.com https://*.amazonaws.com",
            "font-src 'self' data:",
            "frame-ancestors 'self'",
            "base-uri 'self'",
            "form-action 'self' https://accounts.google.com",
          ].join('; '),
          override: true,
        },
        strictTransportSecurity: {
          accessControlMaxAge: cdk.Duration.days(365),
          includeSubdomains: true,
          override: true,
        },
        contentTypeOptions: { override: true },
        frameOptions: {
          frameOption: cloudfront.HeadersFrameOption.SAMEORIGIN,
          override: true,
        },
        referrerPolicy: {
          referrerPolicy: cloudfront.HeadersReferrerPolicy.STRICT_ORIGIN_WHEN_CROSS_ORIGIN,
          override: true,
        },
      },
      customHeadersBehavior: {
        customHeaders: [
          {
            header: 'Cross-Origin-Opener-Policy',
            value: 'same-origin-allow-popups',
            override: true,
          },
          {
            header: 'Permissions-Policy',
            value: 'identity-credentials-get=(self "https://accounts.google.com")',
            override: true,
          },
        ],
      },
    });

    this.distribution = new cloudfront.Distribution(this, 'Cdn', {
      comment: `${prefix(config.stage)} frontend`,
      defaultRootObject: 'index.html',
      ...(apexDomain && wwwDomain && certificate
        ? {
            domainNames: [apexDomain, wwwDomain],
            certificate,
            minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
          }
        : {}),
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(this.bucket),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: securityHeadersPolicy,
        functionAssociations: [
          {
            function: spaRewriteFn,
            eventType: cloudfront.FunctionEventType.VIEWER_REQUEST,
          },
        ],
      },
      additionalBehaviors: {
        '/api/*': {
          origin: new origins.HttpOrigin(apiDomain, { protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY }),
          viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.HTTPS_ONLY,
          allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
          cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
          originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
        },
      },
    });

    if (apexDomain && config.hostedZoneId) {
      const hostedZone = route53.HostedZone.fromHostedZoneAttributes(this, 'HostedZone', {
        hostedZoneId: config.hostedZoneId,
        zoneName: apexDomain,
      });
      const cfAliasTarget = route53.RecordTarget.fromAlias(
        new route53Targets.CloudFrontTarget(this.distribution),
      );

      new route53.ARecord(this, 'ApexAliasRecordV4', {
        zone: hostedZone,
        target: cfAliasTarget,
        comment: `DOCOTEC apex IPv4 Alias (${apexDomain})`,
      });
      new route53.AaaaRecord(this, 'ApexAliasRecordV6', {
        zone: hostedZone,
        target: cfAliasTarget,
        comment: `DOCOTEC apex IPv6 Alias (${apexDomain})`,
      });
      new route53.ARecord(this, 'WwwAliasRecordV4', {
        zone: hostedZone,
        recordName: 'www',
        target: cfAliasTarget,
        comment: `DOCOTEC www IPv4 Alias (www.${apexDomain})`,
      });
      new route53.AaaaRecord(this, 'WwwAliasRecordV6', {
        zone: hostedZone,
        recordName: 'www',
        target: cfAliasTarget,
        comment: `DOCOTEC www IPv6 Alias (www.${apexDomain})`,
      });
    }

    this.publicAppUrl =
      config.publicBaseUrl ??
      (apexDomain ? `https://${apexDomain}` : `https://${this.distribution.distributionDomainName}`);

    const params: Record<string, string> = {
      's3/frontend-bucket': this.bucket.bucketName,
      'cloudfront/distribution-id': this.distribution.distributionId,
      'cloudfront/domain-name': this.distribution.distributionDomainName,
      'app/public-base-url': this.publicAppUrl,
    };
    for (const [name, value] of Object.entries(params)) {
      new ssm.StringParameter(this, `Param-${name.replace(/[/]/g, '-')}`, {
        parameterName: `${sp}/${name}`,
        stringValue: value,
        tier: ssm.ParameterTier.STANDARD,
      });
    }

    new cdk.CfnOutput(this, 'PublicAppUrl', {
      value: this.publicAppUrl,
      description: 'Canonical public HTTPS URL for DOCOTEC',
    });
  }
}
