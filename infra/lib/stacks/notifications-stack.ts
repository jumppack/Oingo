import * as cdk from 'aws-cdk-lib';
import * as sns from 'aws-cdk-lib/aws-sns';
import * as events from 'aws-cdk-lib/aws-events';
import * as kms from 'aws-cdk-lib/aws-kms';
import { Construct } from 'constructs';

export interface NotificationsStackProps extends cdk.StackProps {
  envName: string;
}

export class NotificationsStack extends cdk.Stack {
  public readonly notificationTopic: sns.Topic;
  public readonly notificationTopicArn: string;
  public readonly eventBus: events.EventBus;
  public readonly eventBusArn: string;

  constructor(scope: Construct, id: string, props: NotificationsStackProps) {
    super(scope, id, props);

    // ── KMS key for SNS encryption ─────────────────────────────────────────
    const snsKmsKey = new kms.Key(this, 'SnsKmsKey', {
      description: `Proximity Social SNS encryption key (${props.envName})`,
      enableKeyRotation: true,
      removalPolicy:
        props.envName === 'prod' ? cdk.RemovalPolicy.RETAIN : cdk.RemovalPolicy.DESTROY,
    });

    // ── SNS Topic for push notifications ──────────────────────────────────
    // Each user's device endpoint will be subscribed to this topic or
    // targeted directly via publish to endpoint ARN.
    this.notificationTopic = new sns.Topic(this, 'NotificationTopic', {
      topicName: `prox-social-notifications-${props.envName}`,
      displayName: 'Proximity Social Notifications',
      masterKey: snsKmsKey,
    });

    this.notificationTopicArn = this.notificationTopic.topicArn;

    // ── EventBridge custom bus for async post-created events ──────────────
    // The posts Lambda publishes a 'post.created' event here after a DB write.
    // A rule then triggers the notification fan-out Lambda asynchronously.
    this.eventBus = new events.EventBus(this, 'ProxSocialEventBus', {
      eventBusName: `prox-social-${props.envName}`,
      description: 'Proximity Social application event bus',
    });

    this.eventBusArn = this.eventBus.eventBusArn;

    // Archive for debugging / replay (7 days in non-prod, 30 in prod)
    this.eventBus.archive('EventBusArchive', {
      archiveName: `prox-social-${props.envName}-archive`,
      description: 'Proximity Social event archive for replay',
      retention: cdk.Duration.days(props.envName === 'prod' ? 30 : 7),
      eventPattern: {
        source: ['proximity-social'],
      },
    });

    // ── Outputs ────────────────────────────────────────────────────────────
    new cdk.CfnOutput(this, 'NotificationTopicArn', {
      value: this.notificationTopic.topicArn,
      exportName: `${id}-TopicArn`,
      description: 'SNS_TOPIC_ARN for Lambda env vars',
    });

    new cdk.CfnOutput(this, 'EventBusArn', {
      value: this.eventBus.eventBusArn,
      exportName: `${id}-EventBusArn`,
    });

    new cdk.CfnOutput(this, 'EventBusName', {
      value: this.eventBus.eventBusName,
      exportName: `${id}-EventBusName`,
    });
  }
}
