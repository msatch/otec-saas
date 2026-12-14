import * as cdk from 'aws-cdk-lib';
import * as acm from 'aws-cdk-lib/aws-certificatemanager';
import { Construct } from 'constructs';
import { EnvConfig } from '../config/env';
import { NetworkConstruct } from '../constructs/network';
import { DataConstruct } from '../constructs/data';
import { BackendConstruct } from '../constructs/backend';
import { FrontendConstruct } from '../constructs/frontend';
import { CicdOidcConstruct } from '../constructs/cicd-oidc';
import { NameTagAspect } from '../aspects/name-tag-aspect';

export interface OtecStackProps extends cdk.StackProps {
  config: EnvConfig;
  certificate?: acm.ICertificate;
}

/** Unified single CDK stack composing all DOCOTEC L3 constructs. */
export class OtecStack extends cdk.Stack {
  public readonly network: NetworkConstruct;
  public readonly data: DataConstruct;
  public readonly backend: BackendConstruct;
  public readonly frontend: FrontendConstruct;
  public readonly cicdOidc?: CicdOidcConstruct;

  constructor(scope: Construct, id: string, props: OtecStackProps) {
    super(scope, id, props);
    const { config, certificate } = props;

    this.network = new NetworkConstruct(this, 'Network', { config });
    this.data = new DataConstruct(this, 'Data', { config, vpc: this.network.vpc });
    this.backend = new BackendConstruct(this, 'Backend', {
      config,
      vpc: this.network.vpc,
      dbSecurityGroup: this.data.dbSecurityGroup,
      databaseId: this.data.database.instanceIdentifier,
      table: this.data.table,
      evidenceBucket: this.data.evidenceBucket,
    });
    this.frontend = new FrontendConstruct(this, 'Frontend', {
      config,
      httpApi: this.backend.httpApi,
      certificate,
    });
    if (config.includeCicdOidc) {
      this.cicdOidc = new CicdOidcConstruct(this, 'CicdOidc', { config });
    }

    cdk.Aspects.of(this).add(new NameTagAspect());
  }
}
