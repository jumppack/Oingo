import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as kms from 'aws-cdk-lib/aws-kms';
import * as iam from 'aws-cdk-lib/aws-iam';
import { Construct } from 'constructs';

export interface DatabaseStackProps extends cdk.StackProps {
  envName: string;
  vpc: ec2.IVpc;
  dbSecurityGroup: ec2.SecurityGroup;
  lambdaSecurityGroup: ec2.SecurityGroup;
  /** Enable Multi-AZ (should be true for prod only to control cost) */
  multiAz: boolean;
}

export class DatabaseStack extends cdk.Stack {
  public readonly dbProxy: rds.DatabaseProxy;
  public readonly dbProxyEndpoint: string;
  public readonly dbSecret: secretsmanager.ISecret;
  public readonly dbName: string;

  constructor(scope: Construct, id: string, props: DatabaseStackProps) {
    super(scope, id, props);

    this.dbName = 'proximity_social';

    // ── KMS key for RDS + Secrets Manager encryption ──────────────────────
    const dbKmsKey = new kms.Key(this, 'DbKmsKey', {
      description: `Proximity Social RDS encryption key (${props.envName})`,
      enableKeyRotation: true,
      removalPolicy:
        props.envName === 'prod' ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
    });

    // ── DB Credentials (auto-generated, rotated) ───────────────────────────
    const dbCredentials = rds.Credentials.fromGeneratedSecret('proxsocial_admin', {
      secretName: `prox-social/${props.envName}/db-credentials`,
      encryptionKey: dbKmsKey,
    });

    // ── RDS Parameter Group ────────────────────────────────────────────────
    const paramGroup = new rds.ParameterGroup(this, 'DbParamGroup', {
      engine: rds.DatabaseInstanceEngine.mysql({
        version: rds.MysqlEngineVersion.VER_8_0_35,
      }),
      description: 'Proximity Social MySQL 8 params',
      parameters: {
        // Enable general_log for debugging in dev only
        general_log: props.envName === 'dev' ? '1' : '0',
        slow_query_log: '1',
        long_query_time: '1',
        // Performance Schema for query analysis
        performance_schema: '1',
        // Charset
        character_set_server: 'utf8mb4',
        collation_server: 'utf8mb4_unicode_ci',
        // Increase sort buffer for spatial queries
        sort_buffer_size: '4194304',
      },
    });

    // ── RDS MySQL 8 Instance ───────────────────────────────────────────────
    const dbInstance = new rds.DatabaseInstance(this, 'DbInstance', {
      engine: rds.DatabaseInstanceEngine.mysql({
        version: rds.MysqlEngineVersion.VER_8_0_35,
      }),
      instanceType: ec2.InstanceType.of(
        ec2.InstanceClass.T3,
        props.envName === 'prod' ? ec2.InstanceSize.MEDIUM : ec2.InstanceSize.MICRO,
      ),
      credentials: dbCredentials,
      vpc: props.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [props.dbSecurityGroup],
      multiAz: props.multiAz,
      allocatedStorage: props.envName === 'prod' ? 100 : 20,
      maxAllocatedStorage: props.envName === 'prod' ? 500 : 50,
      storageEncrypted: true,
      storageEncryptionKey: dbKmsKey,
      databaseName: this.dbName,
      parameterGroup: paramGroup,
      backupRetention: cdk.Duration.days(props.envName === 'prod' ? 14 : 1),
      deletionProtection: props.envName === 'prod',
      removalPolicy:
        props.envName === 'prod' ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      enablePerformanceInsights: props.envName !== 'dev',
      cloudwatchLogsExports: ['error', 'slowquery'],
      autoMinorVersionUpgrade: true,
      // No public accessibility — isolated subnet with no internet route
      publiclyAccessible: false,
    });

    // Expose the generated secret for Lambda use
    this.dbSecret = dbInstance.secret!;

    // ── RDS Proxy ─────────────────────────────────────────────────────────
    // IAM authentication enabled — no long-lived DB passwords in Lambda env vars
    this.dbProxy = new rds.DatabaseProxy(this, 'DbProxy', {
      proxyTarget: rds.ProxyTarget.fromInstance(dbInstance),
      secrets: [this.dbSecret],
      vpc: props.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_ISOLATED },
      securityGroups: [props.dbSecurityGroup],
      iamAuth: true,
      requireTLS: true,
      idleClientTimeout: cdk.Duration.minutes(5),
      maxConnectionsPercent: 90,
      debugLogging: props.envName === 'dev',
      dbProxyName: `prox-social-proxy-${props.envName}`,
    });

    this.dbProxyEndpoint = this.dbProxy.endpoint;

    // ── Outputs ────────────────────────────────────────────────────────────
    new cdk.CfnOutput(this, 'DbProxyEndpoint', {
      value: this.dbProxy.endpoint,
      exportName: `${id}-DbProxyEndpoint`,
    });

    new cdk.CfnOutput(this, 'DbSecretArn', {
      value: this.dbSecret.secretArn,
      exportName: `${id}-DbSecretArn`,
    });

    new cdk.CfnOutput(this, 'DbName', {
      value: this.dbName,
      exportName: `${id}-DbName`,
    });
  }

  /**
   * Grant an IAM role (the shared Lambda execution role) permission to
   * connect through RDS Proxy using IAM authentication.
   * Called from the CDK app after ApiStack is created.
   */
  grantProxyAccess(role: iam.IRole): void {
    this.dbProxy.grantConnect(role, 'proxsocial_admin');
  }
}
