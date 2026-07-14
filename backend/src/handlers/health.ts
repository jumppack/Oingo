import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';

/**
 * GET /health — public endpoint, no auth required.
 * Returns 200 with service status. Used by load balancer health checks
 * and uptime monitoring. Does NOT touch the DB (avoid adding DB latency
 * to health check cold paths).
 */
export const handler = async (
  _event: APIGatewayProxyEventV2,
): Promise<APIGatewayProxyResultV2> => {
  return {
    statusCode: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    },
    body: JSON.stringify({
      status: 'ok',
      service: 'proximity-social-api',
      timestamp: new Date().toISOString(),
    }),
  };
};
