import * as cdk from 'aws-cdk-lib';
import * as cognito from 'aws-cdk-lib/aws-cognito';
import { Construct } from 'constructs';

export interface AuthStackProps extends cdk.StackProps {
  envName: string;
}

export class AuthStack extends cdk.Stack {
  public readonly userPool: cognito.UserPool;
  public readonly userPoolClient: cognito.UserPoolClient;

  constructor(scope: Construct, id: string, props: AuthStackProps) {
    super(scope, id, props);

    // ── Cognito User Pool ──────────────────────────────────────────────────
    this.userPool = new cognito.UserPool(this, 'UserPool', {
      userPoolName: `prox-social-${props.envName}`,

      // Sign-in with username OR email
      signInAliases: {
        username: true,
        email: true,
      },
      signInCaseSensitive: false,

      // Auto-verify email on sign-up (sends confirmation code)
      autoVerify: { email: true },

      // Standard attributes
      standardAttributes: {
        email: { required: true, mutable: true },
        preferredUsername: { required: false, mutable: true },
      },

      // Custom attributes for profile (mirrors DB columns)
      customAttributes: {
        display_name: new cognito.StringAttribute({ minLen: 1, maxLen: 60, mutable: true }),
        avatar_url: new cognito.StringAttribute({ maxLen: 512, mutable: true }),
      },

      // Password policy
      passwordPolicy: {
        minLength: 10,
        requireLowercase: true,
        requireUppercase: true,
        requireDigits: true,
        requireSymbols: false,
        tempPasswordValidity: cdk.Duration.days(3),
      },

      // Account recovery via email only
      accountRecovery: cognito.AccountRecovery.EMAIL_ONLY,

      // Email configuration (Cognito's built-in SES for non-prod; configure SES ARN for prod)
      email: cognito.UserPoolEmail.withCognito(),

      // Enable MFA optional (user-opt-in TOTP)
      mfa: cognito.Mfa.OPTIONAL,
      mfaSecondFactor: {
        sms: false,
        otp: true,
      },

      // Self sign-up enabled
      selfSignUpEnabled: true,

      // Retain user pool in prod; destroy in dev/staging
      removalPolicy:
        props.envName === 'prod' ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,

      // Advanced security mode
      advancedSecurityMode: cognito.AdvancedSecurityMode.ENFORCED,

      // User pool Lambda triggers (none at this stage)
      lambdaTriggers: {},
    });

    // ── App Client (public SPA — no client secret) ─────────────────────────
    this.userPoolClient = this.userPool.addClient('WebAppClient', {
      userPoolClientName: `prox-social-spa-${props.envName}`,

      // No client secret — browser-side OAuth public client
      generateSecret: false,

      // Auth flows: SRP for secure password exchange (no plain USER_PASSWORD_AUTH)
      authFlows: {
        userSrp: true,
        userPassword: false, // SRP only
        custom: false,
      },

      // Token validity
      accessTokenValidity: cdk.Duration.hours(1),
      idTokenValidity: cdk.Duration.hours(1),
      refreshTokenValidity: cdk.Duration.days(30),

      // Prevent user existence errors (security: don't leak which emails are registered)
      preventUserExistenceErrors: true,

      // OAuth for future social login expansion
      oAuth: {
        flows: {
          authorizationCodeGrant: true,
          implicitCodeGrant: false,
        },
        scopes: [
          cognito.OAuthScope.OPENID,
          cognito.OAuthScope.EMAIL,
          cognito.OAuthScope.PROFILE,
        ],
        callbackUrls: [
          'http://localhost:5173', // Vite dev server
          'http://localhost:5173/auth/callback',
        ],
        logoutUrls: ['http://localhost:5173'],
      },

      // Read/write only needed attributes
      readAttributes: new cognito.ClientAttributes()
        .withStandardAttributes({ email: true, preferredUsername: true })
        .withCustomAttributes('display_name', 'avatar_url'),
      writeAttributes: new cognito.ClientAttributes()
        .withStandardAttributes({ email: true, preferredUsername: true })
        .withCustomAttributes('display_name'),
    });

    // ── Outputs ────────────────────────────────────────────────────────────
    new cdk.CfnOutput(this, 'UserPoolId', {
      value: this.userPool.userPoolId,
      exportName: `${id}-UserPoolId`,
      description: 'Set as VITE_COGNITO_USER_POOL_ID in frontend .env',
    });

    new cdk.CfnOutput(this, 'UserPoolClientId', {
      value: this.userPoolClient.userPoolClientId,
      exportName: `${id}-UserPoolClientId`,
      description: 'Set as VITE_COGNITO_CLIENT_ID in frontend .env',
    });

    new cdk.CfnOutput(this, 'UserPoolArn', {
      value: this.userPool.userPoolArn,
      exportName: `${id}-UserPoolArn`,
    });
  }
}
