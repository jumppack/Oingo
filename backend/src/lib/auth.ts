import type { APIGatewayProxyEventV2WithJWTAuthorizer } from 'aws-lambda';

/**
 * Extract the authenticated user's Cognito `sub` from the verified JWT claims.
 *
 * API Gateway JWT Authorizer populates `event.requestContext.authorizer.jwt.claims`
 * after validating the Cognito token. We NEVER trust a user-supplied ID in the
 * request body or query string — always use this function.
 *
 * @throws Error if the sub claim is missing (should never happen if the authorizer
 *   is configured correctly, but we fail fast rather than proceeding without identity)
 */
export function getUserId(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
): string {
  const sub = event.requestContext.authorizer.jwt.claims['sub'];
  if (!sub || typeof sub !== 'string') {
    throw new Error(
      'Missing or invalid sub claim in JWT — this indicates a misconfigured authorizer',
    );
  }
  return sub;
}

/**
 * Build a standard JSON error response.
 */
export function errorResponse(
  statusCode: number,
  message: string,
  details?: unknown,
) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ error: message, ...(details ? { details } : {}) }),
  };
}

/**
 * Build a standard JSON success response.
 */
export function okResponse(data: unknown, statusCode = 200) {
  return {
    statusCode,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  };
}
