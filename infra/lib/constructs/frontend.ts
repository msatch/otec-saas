import * as cdk from 'aws-cdk-lib';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as ssm from 'aws-cdk-lib/aws-ssm';
import * as apigw from 'aws-cdk-lib/aws-apigatewayv2';
import { Construct } from 'constructs';
import { EnvConfig, prefix, ssmPrefix } from '../config/env';

export interface FrontendConstructProps {
  config: EnvConfig;
  httpApi: apigw.IHttpApi;
}

export class FrontendConstruct extends Construct {
  public readonly bucket: s3.Bucket;
  public readonly distribution: cloudfront.Distribution;

  constructor(scope: Construct, id: string, props: FrontendConstructProps) {
    super(scope, id);
    const { config, httpApi } = props;
    const stack = cdk.Stack.of(this);
    const sp = ssmPrefix(config.stage);
    const removal = config.isProd ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY;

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
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(
        "function handler(event) { var req = event.request; if (!req.uri.includes('.')) { req.uri = '/index.html'; } return req; }",
      ),
    });

    const securityHeadersPolicy = new cloudfront.ResponseHeadersPolicy(this, 'SecurityHeaders', {
      responseHeadersPolicyName: `${prefix(config.stage)}-security-headers`,
      comment: 'Security headers for OTEC Al Dia SPA + Google Identity Services (COOP, CSP, FedCM)',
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

    const params: Record<string, string> = {
      's3/frontend-bucket': this.bucket.bucketName,
      'cloudfront/distribution-id': this.distribution.distributionId,
      'cloudfront/domain-name': this.distribution.distributionDomainName,
      'app/public-base-url': config.publicBaseUrl ?? `https://${this.distribution.distributionDomainName}`,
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
