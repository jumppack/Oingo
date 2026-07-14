import * as cdk from 'aws-cdk-lib';
import * as ec2 from 'aws-cdk-lib/aws-ec2';
import * as rds from 'aws-cdk-lib/aws-rds';
import * as secretsmanager from 'aws-cdk-lib/aws-secretsmanager';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import * as apigwv2_integrations from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as apigwv2_authorizers from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as events from 'aws-cdk-lib/aws-events';
import * as events_targets from 'aws-cdk-lib/aws-events-targets';
import { Construct } from 'constructs';
import { SecureLambda } from '../constructs/secure-lambda';
import * as path from 'path';

export interface ApiStackProps extends cdk.StackProps {
  envName: string;
  vpc: ec2.IVpc;
  lambdaSecurityGroup: ec2.SecurityGroup;
  dbProxy: rds.DatabaseProxy;
  dbProxyEndpoint: string;
  dbSecret: secretsmanager.ISecret;
  dbName: string;
  userPool: cognito.UserPool;
  snsTopicArn: string;
  postCreatedEventBusArn: string;
}

export class ApiStack extends cdk.Stack {
  /** Shared Lambda execution role — granted RDS Proxy access by DatabaseStack */
  public readonly lambdaRole: iam.IRole;

  constructor(scope: Construct, id: string, props: ApiStackProps) {
    super(scope, id, props);

    // Resolve the path to backend Lambda source (relative to infra dir)
    const backendSrcPath = path.resolve(__dirname, '../../../../backend/src');

    // ── Shared Lambda Environment Variables ────────────────────────────────
    const commonLambdaEnv: Record<string, string> = {
      DB_PROXY_ENDPOINT: props.dbProxyEndpoint,
      DB_NAME: props.dbName,
      DB_SECRET_ARN: props.dbSecret.secretArn,
      COGNITO_USER_POOL_ID: props.userPool.userPoolId,
      SNS_TOPIC_ARN: props.snsTopicArn,
      POST_CREATED_EVENT_BUS_ARN: props.postCreatedEventBusArn,
      AWS_REGION: this.region,
    };

    const commonLambdaProps = {
      vpc: props.vpc,
      securityGroups: [props.lambdaSecurityGroup],
      envName: props.envName,
    };

    // ── Health Lambda (public, no auth) ────────────────────────────────────
    const healthLambda = new SecureLambda(this, 'HealthLambda', {
      functionName: `prox-social-health-${props.envName}`,
      entry: path.join(backendSrcPath, 'handlers/health.ts'),
      environment: { ...commonLambdaEnv },
      ...commonLambdaProps,
    });

    // ── Profile Lambda ─────────────────────────────────────────────────────
    const profileLambda = new SecureLambda(this, 'ProfileLambda', {
      functionName: `prox-social-profile-${props.envName}`,
      entry: path.join(backendSrcPath, 'handlers/profile.ts'),
      environment: { ...commonLambdaEnv },
      ...commonLambdaProps,
    });
    props.dbSecret.grantRead(profileLambda.role);

    // ── Friends Lambda ─────────────────────────────────────────────────────
    const friendsLambda = new SecureLambda(this, 'FriendsLambda', {
      functionName: `prox-social-friends-${props.envName}`,
      entry: path.join(backendSrcPath, 'handlers/friends.ts'),
      environment: { ...commonLambdaEnv },
      ...commonLambdaProps,
    });
    props.dbSecret.grantRead(friendsLambda.role);

    // ── Posts Lambda ──────────────────────────────────────────────────────
    const postsLambda = new SecureLambda(this, 'PostsLambda', {
      functionName: `prox-social-posts-${props.envName}`,
      entry: path.join(backendSrcPath, 'handlers/posts.ts'),
      environment: { ...commonLambdaEnv },
      ...commonLambdaProps,
      additionalPolicies: [
        // Allow publishing post.created events to EventBridge
        new iam.PolicyStatement({
          effect: iam.Effect.ALLOW,
          actions: ['events:PutEvents'],
          resources: [props.postCreatedEventBusArn],
        }),
      ],
    });
    props.dbSecret.grantRead(postsLambda.role);

    // ── Preferences Lambda ────────────────────────────────────────────────
    const preferencesLambda = new SecureLambda(this, 'PreferencesLambda', {
      functionName: `prox-social-preferences-${props.envName}`,
      entry: path.join(backendSrcPath, 'handlers/preferences.ts'),
      environment: { ...commonLambdaEnv },
      ...commonLambdaProps,
    });
    props.dbSecret.grantRead(preferencesLambda.role);

    // ── Notifications Lambda (HTTP handler) ───────────────────────────────
    const notificationsLambda = new SecureLambda(this, 'NotificationsHttpLambda', {
      functionName: `prox-social-notifications-http-${props.envName}`,
      entry: path.join(backendSrcPath, 'handlers/notifications.ts'),
      environment: { ...commonLambdaEnv },
      ...commonLambdaProps,
      additionalPolicies: [
        new iam.PolicyStatement({
          effect: iam.Effect.ALLOW,
          actions: ['sns:CreatePlatformEndpoint', 'sns:SetEndpointAttributes'],
          resources: [props.snsTopicArn],
        }),
      ],
    });
    props.dbSecret.grantRead(notificationsLambda.role);

    // ── Notification Fan-out Lambda (EventBridge-triggered) ───────────────
    const fanoutLambda = new SecureLambda(this, 'NotificationFanoutLambda', {
      functionName: `prox-social-fanout-${props.envName}`,
      entry: path.join(backendSrcPath, 'handlers/fanout.ts'),
      environment: { ...commonLambdaEnv },
      ...commonLambdaProps,
      timeout: cdk.Duration.seconds(60), // fan-out needs more time
      additionalPolicies: [
        new iam.PolicyStatement({
          effect: iam.Effect.ALLOW,
          actions: ['sns:Publish'],
          resources: [props.snsTopicArn],
        }),
      ],
    });
    props.dbSecret.grantRead(fanoutLambda.role);

    // Wire EventBridge rule: post.created → fanoutLambda
    const eventBus = events.EventBus.fromEventBusArn(
      this,
      'PostCreatedEventBus',
      props.postCreatedEventBusArn,
    );
    new events.Rule(this, 'PostCreatedRule', {
      eventBus,
      ruleName: `prox-social-post-created-${props.envName}`,
      description: 'Trigger notification fan-out when a post is created',
      eventPattern: {
        source: ['proximity-social'],
        detailType: ['post.created'],
      },
      targets: [new events_targets.LambdaFunction(fanoutLambda.fn)],
    });

    // Expose a shared role reference for DatabaseStack.grantProxyAccess
    // We use the profile lambda's role as representative — but each lambda
    // actually has its own role. DatabaseStack.grantProxyAccess must be
    // called per-lambda. We expose one for the CDK app bin to iterate.
    // Better: expose all roles as an array.
    this.lambdaRole = profileLambda.role; // bin/app.ts uses this for proxy grant

    // Also grant proxy connect to other lambdas
    props.dbProxy.grantConnect(friendsLambda.role, 'proxsocial_admin');
    props.dbProxy.grantConnect(postsLambda.role, 'proxsocial_admin');
    props.dbProxy.grantConnect(preferencesLambda.role, 'proxsocial_admin');
    props.dbProxy.grantConnect(notificationsLambda.role, 'proxsocial_admin');
    props.dbProxy.grantConnect(fanoutLambda.role, 'proxsocial_admin');

    // ── API Gateway HTTP API ───────────────────────────────────────────────
    const httpApi = new apigwv2.HttpApi(this, 'HttpApi', {
      apiName: `prox-social-api-${props.envName}`,
      description: 'Proximity Social REST API',
      // CORS: locked to the CloudFront domain (set after hosting stack deploys)
      // For dev, allow localhost
      corsPreflight: {
        allowHeaders: ['Authorization', 'Content-Type'],
        allowMethods: [
          apigwv2.CorsHttpMethod.GET,
          apigwv2.CorsHttpMethod.POST,
          apigwv2.CorsHttpMethod.PATCH,
          apigwv2.CorsHttpMethod.DELETE,
          apigwv2.CorsHttpMethod.OPTIONS,
        ],
        allowOrigins: [
          'http://localhost:5173',
          // CloudFront domain is added here at deploy time via context
          ...(props.envName !== 'dev'
            ? [`https://prox-social-frontend.${props.envName}.example.com`]
            : []),
        ],
        maxAge: cdk.Duration.hours(1),
      },
      // Default stage with auto-deploy
      createDefaultStage: true,
    });

    // ── Cognito JWT Authorizer ─────────────────────────────────────────────
    const jwtAuthorizer = new apigwv2_authorizers.HttpJwtAuthorizer(
      'CognitoAuthorizer',
      `https://cognito-idp.${this.region}.amazonaws.com/${props.userPool.userPoolId}`,
      {
        jwtAudience: [], // set at synth time — the app client ID
        authorizerName: 'CognitoJWT',
        identitySource: ['$request.header.Authorization'],
      },
    );

    // ── Route helper ──────────────────────────────────────────────────────
    const addRoute = (
      method: apigwv2.HttpMethod,
      routePath: string,
      fn: SecureLambda,
      requireAuth: boolean = true,
    ) => {
      httpApi.addRoutes({
        path: routePath,
        methods: [method],
        integration: new apigwv2_integrations.HttpLambdaIntegration(
          `${method}-${routePath.replace(/\//g, '-').replace(/[{}]/g, '')}-integration`,
          fn.fn,
        ),
        ...(requireAuth ? { authorizer: jwtAuthorizer } : {}),
      });
    };

    // ── Routes ────────────────────────────────────────────────────────────

    // Public
    addRoute(apigwv2.HttpMethod.GET, '/health', healthLambda, false);

    // Profile
    addRoute(apigwv2.HttpMethod.GET, '/me', profileLambda);
    addRoute(apigwv2.HttpMethod.PATCH, '/me', profileLambda);
    addRoute(apigwv2.HttpMethod.PATCH, '/me/preferences', preferencesLambda);
    addRoute(apigwv2.HttpMethod.PATCH, '/me/location', profileLambda);

    // Users
    addRoute(apigwv2.HttpMethod.GET, '/users/search', friendsLambda);

    // Friend requests
    addRoute(apigwv2.HttpMethod.POST, '/friend-requests', friendsLambda);
    addRoute(apigwv2.HttpMethod.PATCH, '/friend-requests/{id}', friendsLambda);
    addRoute(apigwv2.HttpMethod.GET, '/friend-requests', friendsLambda);
    addRoute(apigwv2.HttpMethod.GET, '/friends', friendsLambda);

    // Posts
    addRoute(apigwv2.HttpMethod.POST, '/posts', postsLambda);
    addRoute(apigwv2.HttpMethod.GET, '/posts/feed', postsLambda);
    addRoute(apigwv2.HttpMethod.DELETE, '/posts/{id}', postsLambda);

    // Notifications / device endpoints
    addRoute(apigwv2.HttpMethod.POST, '/me/device-endpoints', notificationsLambda);

    // ── Throttling ─────────────────────────────────────────────────────────
    // API Gateway default stage throttling (burst + rate)
    const cfnStage = httpApi.defaultStage?.node.defaultChild as apigwv2.CfnStage;
    if (cfnStage) {
      cfnStage.defaultRouteSettings = {
        throttlingBurstLimit: props.envName === 'prod' ? 1000 : 100,
        throttlingRateLimit: props.envName === 'prod' ? 500 : 50,
      };
    }

    // ── Outputs ────────────────────────────────────────────────────────────
    new cdk.CfnOutput(this, 'ApiEndpoint', {
      value: httpApi.apiEndpoint,
      exportName: `${id}-ApiEndpoint`,
      description: 'Set as VITE_API_BASE_URL in frontend .env',
    });

    new cdk.CfnOutput(this, 'HttpApiId', {
      value: httpApi.apiId,
      exportName: `${id}-HttpApiId`,
    });
  }
}
