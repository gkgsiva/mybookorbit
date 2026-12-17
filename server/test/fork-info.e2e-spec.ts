import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ForkInfoResponse } from '@bookorbit/types';

import { closeE2EContext, createE2EContext, type E2EContext } from './e2e/app-harness';

describe('Fork info (e2e)', () => {
  let ctx: E2EContext;

  beforeAll(async () => {
    ctx = await createE2EContext({});
  });

  afterAll(async () => {
    await closeE2EContext(ctx);
  });

  it('tells a signed-in user which fork build is running and what it is based on', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/fork-info', headers: { authorization: `Bearer ${ctx.adminToken}` } });
    expect(res.statusCode).toBe(200);
    const body = res.json() as ForkInfoResponse;
    expect(body.forkVersion).toBe(body.releases[0]!.version);
    expect(body.base).toMatchObject({ name: 'BookOrbit', version: 'v3.13.0' });
  });

  it('refuses anonymous requests', async () => {
    const res = await ctx.app.inject({ method: 'GET', url: '/api/v1/fork-info' });
    expect(res.statusCode).toBe(401);
  });
});
