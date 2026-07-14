import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as lambda_nodejs from 'aws-cdk-lib/aws-lambda-nodejs';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as logs from 'aws-cdk-lib/aws-logs';
import * as xray from 'aws-cdk-lib/aws-xray';
import { Construct } from 'constructs';
import * as path from 'path';

export interface SecureLambdaProps {
  /** Human-readable name, used for resource naming */
  functionName: string;
  /** Absolute path to the handler entry-point TypeScript file */
  entry: string;
  /** Handler export name (default: 'handler') */
  handler?: string;
  /** Environment variables for the Lambda */
  environment?: Record<string, string>;
  /** VPC to place the Lambda in */
  vpc: ec2.IVpc;
  /** Security group(s) for the Lambda */
  securityGroups: ec2.SecurityGroup[];
  /** IAM role to use — if not provided, one is created */
  role?: iam.IRole;
  /** Memory in MB (default: 512) */
  memorySize?: number;
  /** Timeout (default: 30s) */
  timeout?: cdk.Duration;
  /** Additional IAM policies to attach to the auto-created role */
  additionalPolicies?: iam.PolicyStatement[];
  /** Environment name (dev/staging/prod) — affects log retention */
  envName: string;
}

/**
 * Reusable construct that creates a Lambda function with:
 * - VPC attachment (private subnet, Lambda SG)
 * - X-Ray active tracing
 * - CloudWatch log group with appropriate retention
 * - Least-privilege execution role (read-only by default; caller adds specific grants)
 * - esbuild bundling via NodejsFunction
 * - ARM64 (Graviton2) for better price/performance
 */
export class SecureLambda extends Construct {
  public readonly fn: lambda_nodejs.NodejsFunction;
  public readonly role: iam.Role;
  public readonly logGroup: logs.LogGroup;

  constructor(scope: Construct, id: string, props: SecureLambdaProps) {
    super(scope, id);

    // ── Log Group ─────────────────────────────────────────────────────────
    this.logGroup = new logs.LogGroup(this, 'LogGroup', {
      logGroupName: `/aws/lambda/${props.functionName}`,
      retention:
        props.envName === 'prod'
          ? logs.RetentionDays.THREE_MONTHS
          : logs.RetentionDays.ONE_WEEK,
      removalPolicy:
        props.envName === 'prod' ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
    });

    // ── IAM Role (least privilege) ─────────────────────────────────────────
    this.role = new iam.Role(this, 'ExecutionRole', {
      roleName: `prox-social-${props.functionName}-role`,
      assumedBy: new iam.ServicePrincipal('lambda.amazonaws.com'),
      description: `Execution role for ${props.functionName} Lambda`,
      managedPolicies: [
        // VPC execution: create/delete ENIs for VPC attachment
        iam.ManagedPolicy.fromAwsManagedPolicyName(
          'service-role/AWSLambdaVPCAccessExecutionRole',
        ),
      ],
      inlinePolicies: {
        CloudWatchLogs: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              effect: iam.Effect.ALLOW,
              actions: ['logs:CreateLogStream', 'logs:PutLogEvents'],
              resources: [this.logGroup.logGroupArn],
            }),
          ],
        }),
        XRay: new iam.PolicyDocument({
          statements: [
            new iam.PolicyStatement({
              effect: iam.Effect.ALLOW,
              actions: ['xray:PutTraceSegments', 'xray:PutTelemetryRecords'],
              resources: ['*'], // X-Ray requires * for PutTraceSegments
            }),
          ],
        }),
      },
    });

    // Attach any additional caller-provided policies
    if (props.additionalPolicies) {
      const policy = new iam.Policy(this, 'AdditionalPolicy', {
        statements: props.additionalPolicies,
      });
      this.role.attachInlinePolicy(policy);
    }

    // ── Lambda Function ────────────────────────────────────────────────────
    this.fn = new lambda_nodejs.NodejsFunction(this, 'Function', {
      functionName: props.functionName,
      entry: props.entry,
      handler: props.handler ?? 'handler',
      runtime: lambda.Runtime.NODEJS_20_X,
      architecture: lambda.Architecture.ARM_64, // Graviton2: cheaper + faster cold start
      memorySize: props.memorySize ?? 512,
      timeout: props.timeout ?? cdk.Duration.seconds(30),
      role: this.role,
      vpc: props.vpc,
      vpcSubnets: { subnetType: ec2.SubnetType.PRIVATE_WITH_EGRESS },
      securityGroups: props.securityGroups,
      logGroup: this.logGroup,
      tracing: lambda.Tracing.ACTIVE, // X-Ray
      environment: {
        NODE_ENV: 'production',
        LOG_LEVEL: props.envName === 'prod' ? 'info' : 'debug',
        AWS_NODEJS_CONNECTION_REUSE_ENABLED: '1', // keep-alive for aws-sdk
        ...props.environment,
      },
      bundling: {
        minify: true,
        sourceMap: props.envName !== 'prod',
        target: 'node20',
        externalModules: [
          // mysql2 has native bindings; keep it external and layer it if needed
          // But for Lambda, we bundle everything to avoid layer complexity
        ],
        esbuildArgs: {
          '--tree-shaking': 'true',
        },
      },
      // Prevent Lambda from accessing internet (it uses VPC endpoints/NAT for AWS APIs)
      allowPublicSubnet: false,
    });
  }
}
