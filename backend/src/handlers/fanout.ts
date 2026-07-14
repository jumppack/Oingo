import type { EventBridgeEvent } from 'aws-lambda';
import { logger } from '../lib/logger';
import { query } from '../lib/db';
import { buildFanoutQuery } from '../lib/visibility';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';

// ── AWS Clients ─────────────────────────────────────────────────────────────

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) throw new Error(`Missing required env var: ${name}`);
  return val;
}

const snsClient = new SNSClient({ region: requireEnv('AWS_REGION') });
// SNS_TOPIC_ARN available via env but fan-out publishes to individual endpoint ARNs
void requireEnv('SNS_TOPIC_ARN'); // validate at startup even if not used directly here

// ── Event Shape ────────────────────────────────────────────────────────────

interface PostCreatedDetail {
  postId: number;
  authorId: string;
  visibility: 'everyone' | 'friends' | 'custom';
}

// ── Fan-out Logic ──────────────────────────────────────────────────────────

/**
 * EventBridge-triggered Lambda.
 *
 * On post.created event:
 * 1. Run the authorization predicate (no proximity in v1 — Decision 1)
 * 2. Find all users who pass auth + have notifications_on + have a device endpoint
 * 3. Publish SNS notification to each endpoint ARN
 * 4. Record in notification_log to prevent duplicate sends
 */
export const handler = async (
  event: EventBridgeEvent<'post.created', PostCreatedDetail>,
): Promise<void> => {
  const { postId, authorId, visibility } = event.detail;
  const log = logger.child({ handler: 'fanout', postId, authorId });

  log.info('Fan-out started');

  // Build and run the authorization query (shared predicate — no proximity in v1)
  const { sql, params } = buildFanoutQuery({ postId, authorId, postVisibility: visibility });

  const recipients = await query<{
    user_id: string;
    endpoint_arn: string;
    platform: string;
  }>(sql, params);

  log.info({ recipientCount: recipients.length }, 'Authorization query complete');

  // Check notification_log to skip already-notified recipients
  const existingLog = await query<{ recipient_id: string }>(
    `SELECT recipient_id FROM notification_log WHERE post_id = ?`,
    [postId],
  );
  const alreadyNotified = new Set(existingLog.map((r) => r.recipient_id));

  const toNotify = recipients.filter((r) => !alreadyNotified.has(r.user_id));
  log.info({ toNotifyCount: toNotify.length }, 'After dedup');

  // Send notifications (with concurrency limit to avoid SNS throttling)
  const BATCH_SIZE = 10;
  let successCount = 0;
  let failCount = 0;

  for (let i = 0; i < toNotify.length; i += BATCH_SIZE) {
    const batch = toNotify.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (recipient) => {
        try {
          await snsClient.send(
            new PublishCommand({
              TargetArn: recipient.endpoint_arn,
              Message: JSON.stringify({
                default: 'New post nearby',
                GCM: JSON.stringify({
                  notification: {
                    title: 'Proximity Social',
                    body: 'There is a new post near you',
                  },
                  data: { postId: String(postId) },
                }),
              }),
              MessageStructure: 'json',
            }),
          );

          // Log the notification
          await query(
            `INSERT IGNORE INTO notification_log (post_id, recipient_id) VALUES (?, ?)`,
            [postId, recipient.user_id],
          );

          successCount++;
        } catch (err) {
          // Non-fatal: log and continue (SNS endpoint may be stale)
          log.error({ err, recipientId: recipient.user_id }, 'Failed to send SNS notification');
          failCount++;
        }
      }),
    );
  }

  log.info({ successCount, failCount }, 'Fan-out complete');
};
