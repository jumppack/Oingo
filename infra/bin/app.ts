#!/usr/bin/env node
import 'source-map-support/register';
import * as cdk from 'aws-cdk-lib';
import { NetworkStack } from '../lib/stacks/network-stack';
import { DatabaseStack } from '../lib/stacks/database-stack';
import { AuthStack } from '../lib/stacks/auth-stack';
import { HostingStack } from '../lib/stacks/hosting-stack';
import { ApiStack } from '../lib/stacks/api-stack';
import { NotificationsStack } from '../lib/stacks/notifications-stack';

const app = new cdk.App();

// ── Environment resolution ─────────────────────────────────────────────────
const envName = (app.node.tryGetContext('env') as string | undefined) ?? 'dev';
const allowedEnvs = ['dev', 'staging', 'prod'] as const;
type Env = (typeof allowedEnvs)[number];

if (!allowedEnvs.includes(envName as Env)) {
  throw new Error(
    `Invalid env context value "${envName}". Must be one of: ${allowedEnvs.join(', ')}`,
  );
}
const env = envName as Env;

const awsEnv: cdk.Environment = {
  account: process.env.CDK_DEFAULT_ACCOUNT,
  region: process.env.CDK_DEFAULT_REGION ?? 'us-east-1',
};

const isProd = env === 'prod';
const prefix = `ProxSocial-${env}`;

// ── Shared tags ────────────────────────────────────────────────────────────
const commonTags: Record<string, string> = {
  Project: 'ProximitySocial',
  Environment: env,
  ManagedBy: 'CDK',
};

// ── Stacks ─────────────────────────────────────────────────────────────────

const networkStack = new NetworkStack(app, `${prefix}-Network`, {
  env: awsEnv,
  envName: env,
  tags: commonTags,
});

const databaseStack = new DatabaseStack(app, `${prefix}-Database`, {
  env: awsEnv,
  envName: env,
  vpc: networkStack.vpc,
  dbSecurityGroup: networkStack.dbSecurityGroup,
  lambdaSecurityGroup: networkStack.lambdaSecurityGroup,
  multiAz: isProd,
  tags: commonTags,
});
databaseStack.addDependency(networkStack);

const authStack = new AuthStack(app, `${prefix}-Auth`, {
  env: awsEnv,
  envName: env,
  tags: commonTags,
});

const hostingStack = new HostingStack(app, `${prefix}-Hosting`, {
  env: awsEnv,
  envName: env,
  tags: commonTags,
});

const notificationsStack = new NotificationsStack(app, `${prefix}-Notifications`, {
  env: awsEnv,
  envName: env,
  tags: commonTags,
});

const apiStack = new ApiStack(app, `${prefix}-Api`, {
  env: awsEnv,
  envName: env,
  vpc: networkStack.vpc,
  lambdaSecurityGroup: networkStack.lambdaSecurityGroup,
  dbProxy: databaseStack.dbProxy,
  dbProxyEndpoint: databaseStack.dbProxyEndpoint,
  dbSecret: databaseStack.dbSecret,
  dbName: databaseStack.dbName,
  userPool: authStack.userPool,
  snsTopicArn: notificationsStack.notificationTopicArn,
  postCreatedEventBusArn: notificationsStack.eventBusArn,
  tags: commonTags,
});
apiStack.addDependency(networkStack);
apiStack.addDependency(databaseStack);
apiStack.addDependency(authStack);
apiStack.addDependency(notificationsStack);

// Allow API stack Lambdas to connect through RDS Proxy
databaseStack.grantProxyAccess(apiStack.lambdaRole);

app.synth();
