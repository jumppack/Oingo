import * as cdk from 'aws-cdk-lib';
import * as s3 from 'aws-cdk-lib/aws-s3';
import * as cloudfront from 'aws-cdk-lib/aws-cloudfront';
import * as origins from 'aws-cdk-lib/aws-cloudfront-origins';
import * as s3deploy from 'aws-cdk-lib/aws-s3-deployment';
import { Construct } from 'constructs';

export interface HostingStackProps extends cdk.StackProps {
  envName: string;
}

export class HostingStack extends cdk.Stack {
  public readonly siteBucket: s3.Bucket;
  public readonly distribution: cloudfront.Distribution;
  public readonly distributionDomain: string;

  constructor(scope: Construct, id: string, props: HostingStackProps) {
    super(scope, id, props);

    // ── S3 Bucket (private — served via CloudFront OAC only) ──────────────
    this.siteBucket = new s3.Bucket(this, 'SiteBucket', {
      bucketName: `prox-social-frontend-${props.envName}-${this.account}`,
      // Block all public access — CloudFront OAC serves the content
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      publicReadAccess: false,
      // Enable versioning for rollback capability
      versioned: true,
      // Encryption
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      // Server access logging
      serverAccessLogsPrefix: 'access-logs/',
      // Dev: allow destroy; Prod: retain
      removalPolicy:
        props.envName === 'prod' ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: props.envName !== 'prod',
    });

    // ── Security Headers Response Policy ─────────────────────────────────
    // CSP allows self + Google Maps JS + connects to API Gateway domain
    const securityHeadersPolicy = new cloudfront.ResponseHeadersPolicy(
      this,
      'SecurityHeadersPolicy',
      {
        responseHeadersPolicyName: `prox-social-security-${props.envName}`,
        comment: 'Security headers for Proximity Social SPA',
        securityHeadersBehavior: {
          contentSecurityPolicy: {
            contentSecurityPolicy: [
              "default-src 'self'",
              // Google Maps JS API
              "script-src 'self' https://maps.googleapis.com https://maps.gstatic.com",
              "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://maps.googleapis.com",
              "font-src 'self' https://fonts.gstatic.com",
              "img-src 'self' data: https://maps.googleapis.com https://maps.gstatic.com https://streetviewpixels-pa.googleapis.com blob:",
              // connect-src will be extended with the real API domain at deploy time
              "connect-src 'self' https://*.execute-api.*.amazonaws.com https://cognito-idp.*.amazonaws.com https://maps.googleapis.com",
              "worker-src blob:",
              "frame-src 'none'",
              "object-src 'none'",
              "base-uri 'self'",
              "form-action 'self'",
            ].join('; '),
            override: true,
          },
          strictTransportSecurity: {
            accessControlMaxAge: cdk.Duration.days(365),
            includeSubdomains: true,
            preload: true,
            override: true,
          },
          contentTypeOptions: { override: true },
          frameOptions: {
            frameOption: cloudfront.HeadersFrameOption.DENY,
            override: true,
          },
          xssProtection: {
            protection: true,
            modeBlock: true,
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
              header: 'Permissions-Policy',
              value: 'geolocation=(self), camera=(), microphone=()',
              override: true,
            },
          ],
        },
      },
    );

    // ── Origin Access Control (OAC) ────────────────────────────────────────
    const oac = new cloudfront.S3OriginAccessControl(this, 'SiteOAC', {
      description: `Proximity Social SPA OAC (${props.envName})`,
    });

    // ── CloudFront Distribution ────────────────────────────────────────────
    this.distribution = new cloudfront.Distribution(this, 'Distribution', {
      comment: `Proximity Social SPA (${props.envName})`,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(this.siteBucket, {
          originAccessControl: oac,
        }),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        responseHeadersPolicy: securityHeadersPolicy,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        allowedMethods: cloudfront.AllowedMethods.ALLOW_GET_HEAD,
        compress: true,
      },
      // SPA routing: return index.html for all paths (React Router handles client-side)
      errorResponses: [
        {
          httpStatus: 403,
          responsePagePath: '/index.html',
          responseHttpStatus: 200,
          ttl: cdk.Duration.seconds(0),
        },
        {
          httpStatus: 404,
          responsePagePath: '/index.html',
          responseHttpStatus: 200,
          ttl: cdk.Duration.seconds(0),
        },
      ],
      // Enable access logs
      enableLogging: true,
      logBucket: this.siteBucket,
      logFilePrefix: 'cf-logs/',
      // Minimum TLS 1.2
      minimumProtocolVersion: cloudfront.SecurityPolicyProtocol.TLS_V1_2_2021,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      // Price class: all edge locations in prod, cheaper in dev
      priceClass:
        props.envName === 'prod'
          ? cloudfront.PriceClass.PRICE_CLASS_ALL
          : cloudfront.PriceClass.PRICE_CLASS_100,
      defaultRootObject: 'index.html',
    });

    this.distributionDomain = this.distribution.distributionDomainName;

    // ── Outputs ────────────────────────────────────────────────────────────
    new cdk.CfnOutput(this, 'SiteBucketName', {
      value: this.siteBucket.bucketName,
      exportName: `${id}-SiteBucketName`,
      description: 'Deploy frontend build output here',
    });

    new cdk.CfnOutput(this, 'CloudFrontDomain', {
      value: `https://${this.distributionDomain}`,
      exportName: `${id}-CloudFrontDomain`,
      description: 'SPA URL — use this as VITE_APP_URL and CloudFront CORS origin',
    });

    new cdk.CfnOutput(this, 'DistributionId', {
      value: this.distribution.distributionId,
      exportName: `${id}-DistributionId`,
      description: 'Use for CloudFront cache invalidation on deploy',
    });
  }
}
