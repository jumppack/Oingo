import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import { Construct } from 'constructs';

export interface NetworkStackProps extends cdk.StackProps {
  envName: string;
}

export class NetworkStack extends cdk.Stack {
  public readonly vpc: ec2.IVpc;
  /** Security group for Lambda functions — allows outbound to DB and internet */
  public readonly lambdaSecurityGroup: ec2.SecurityGroup;
  /** Security group for RDS Proxy — allows inbound only from Lambda SG */
  public readonly dbSecurityGroup: ec2.SecurityGroup;

  constructor(scope: Construct, id: string, props: NetworkStackProps) {
    super(scope, id, props);

    // ── VPC ────────────────────────────────────────────────────────────────
    // 2 AZs, private+public subnets, NAT Gateway for Lambda → Secrets Manager
    this.vpc = new ec2.Vpc(this, 'VPC', {
      vpcName: `prox-social-${props.envName}`,
      maxAzs: 2,
      natGateways: 1, // single NAT is sufficient for non-prod; increase for HA prod
      subnetConfiguration: [
        {
          cidrMask: 24,
          name: 'Public',
          subnetType: ec2.SubnetType.PUBLIC,
        },
        {
          cidrMask: 24,
          name: 'Private',
          subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS,
        },
        {
          cidrMask: 28,
          name: 'Isolated', // for RDS — no outbound internet
          subnetType: ec2.SubnetType.PRIVATE_ISOLATED,
        },
      ],
      // VPC Flow Logs for audit
      flowLogs: {
        'FlowLog': {
          destination: ec2.FlowLogDestination.toCloudWatchLogs(),
          trafficType: ec2.FlowLogTrafficType.ALL,
        },
      },
    });

    // ── Security Groups ────────────────────────────────────────────────────

    // Lambda SG: no inbound, full outbound (Secrets Manager, SNS, EventBridge via VPC endpoints)
    this.lambdaSecurityGroup = new ec2.SecurityGroup(this, 'LambdaSG', {
      vpc: this.vpc,
      description: 'Security group for Proximity Social Lambda functions',
      securityGroupName: `prox-social-lambda-${props.envName}`,
      allowAllOutbound: true, // Lambda needs to reach Secrets Manager, SNS endpoints
    });

    // DB SG: inbound only on 3306 from Lambda SG
    this.dbSecurityGroup = new ec2.SecurityGroup(this, 'DbSG', {
      vpc: this.vpc,
      description: 'Security group for RDS MySQL and RDS Proxy',
      securityGroupName: `prox-social-db-${props.envName}`,
      allowAllOutbound: false,
    });

    this.dbSecurityGroup.addIngressRule(
      this.lambdaSecurityGroup,
      ec2.Port.tcp(3306),
      'Allow MySQL access from Lambda functions only',
    );

    // ── VPC Endpoints (to avoid NAT costs for AWS API calls) ──────────────
    // Secrets Manager endpoint — Lambdas in private subnet call this
    this.vpc.addInterfaceEndpoint('SecretsManagerEndpoint', {
      service: ec2.InterfaceVpcEndpointAwsService.SECRETS_MANAGER,
      subnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [this.lambdaSecurityGroup],
    });

    // SSM endpoint (CDK custom resources use it)
    this.vpc.addInterfaceEndpoint('SSMEndpoint', {
      service: ec2.InterfaceVpcEndpointAwsService.SSM,
      subnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: [this.lambdaSecurityGroup],
    });

    // ── Outputs ────────────────────────────────────────────────────────────
    new cdk.CfnOutput(this, 'VpcId', {
      value: this.vpc.vpcId,
      exportName: `${id}-VpcId`,
    });

    new cdk.CfnOutput(this, 'LambdaSGId', {
      value: this.lambdaSecurityGroup.securityGroupId,
      exportName: `${id}-LambdaSGId`,
    });

    new cdk.CfnOutput(this, 'DbSGId', {
      value: this.dbSecurityGroup.securityGroupId,
      exportName: `${id}-DbSGId`,
    });
  }
}
