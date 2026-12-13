import * as cdk from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import * as route53 from 'aws-cdk-lib/aws-route53';
import { Construct } from 'constructs';
import { NameTagAspect } from '../aspects/name-tag-aspect';

export interface OtecCertStackProps extends cdk.StackProps {
  domainName: string;
  hostedZoneId: string;
}

/**
 * Provisions the CloudFront ACM TLS certificate in `us-east-1` with automatic
 * Route 53 DNS validation records for `<domainName>` and `www.<domainName>`.
 */
export class OtecCertStack extends cdk.Stack {
  public readonly certificate: acm.ICertificate;

  constructor(scope: Construct, id: string, props: OtecCertStackProps) {
    super(scope, id, props);

    const hostedZone = route53.HostedZone.fromHostedZoneAttributes(this, 'HostedZone', {
      hostedZoneId: props.hostedZoneId,
      zoneName: props.domainName,
    });

    this.certificate = new acm.Certificate(this, 'SiteCertificate', {
      domainName: props.domainName,
      subjectAlternativeNames: [`www.${props.domainName}`],
      validation: acm.CertificateValidation.fromDns(hostedZone),
    });

    new cdk.CfnOutput(this, 'CertificateArn', {
      value: this.certificate.certificateArn,
    });

    cdk.Aspects.of(this).add(new NameTagAspect());
  }
}
