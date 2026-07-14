import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyResultV2 } from 'aws-lambda';
import { getUserId, errorResponse, okResponse } from '../lib/auth';
import { logger } from '../lib/logger';
import { execute } from '../lib/db';
import { SNSClient, CreatePlatformEndpointCommand } from '@aws-sdk/client-sns';
import { z } from 'zod';

// ── AWS Clients ─────────────────────────────────────────────────────────────

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) throw new Error(`Missing required env var: ${name}`);
  return val;
}

const snsClient = new SNSClient({ region: requireEnv('AWS_REGION') });
// Validate SNS_TOPIC_ARN at startup; individual publishes use endpoint ARNs from request body
void requireEnv('SNS_TOPIC_ARN');

// ── Zod Schemas ────────────────────────────────────────────────────────────

const RegisterEndpointSchema = z.object({
  /** FCM/APNs device token */
  token: z.string().min(1).max(2048),
  platform: z.enum(['APNS', 'FCM', 'WEB']),
  /** Platform application ARN (from SNS console/CDK output) */
  platformApplicationArn: z.string().min(1),
}).strict();

// ── Handler ────────────────────────────────────────────────────────────────

export const handler = async (
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
): Promise<APIGatewayProxyResultV2> => {
  const method = event.requestContext.http.method;
  const path = event.requestContext.http.path;
  const log = logger.child({ handler: 'notifications', method, path });

  try {
    const userId = getUserId(event);

    // POST /me/device-endpoints
    if (method === 'POST' && path === '/me/device-endpoints') {
      const body = JSON.parse(event.body ?? '{}');
      const parsed = RegisterEndpointSchema.safeParse(body);
      if (!parsed.success) {
        return errorResponse(400, 'Invalid request body', parsed.error.flatten());
      }

      const { token, platform, platformApplicationArn } = parsed.data;

      // Create or update SNS platform endpoint
      const snsResult = await snsClient.send(
        new CreatePlatformEndpointCommand({
          PlatformApplicationArn: platformApplicationArn,
          Token: token,
          CustomUserData: userId,
        }),
      );

      const endpointArn = snsResult.EndpointArn;
      if (!endpointArn) {
        return errorResponse(500, 'Failed to create SNS endpoint');
      }

      // Persist in our DB (upsert)
      await execute(
        `INSERT INTO device_endpoints (user_id, endpoint_arn, platform)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE platform = VALUES(platform)`,
        [userId, endpointArn, platform],
      );

      log.info({ userId, platform }, 'POST /me/device-endpoints');
      return okResponse({ endpointArn }, 201);
    }

    return errorResponse(404, 'Route not found');
  } catch (err) {
    logger.error({ err }, 'Unhandled error in notifications handler');
    return errorResponse(500, 'Internal server error');
  }
};
