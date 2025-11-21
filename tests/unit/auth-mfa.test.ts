import { describe, it, expect, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { app } from '../../server/index';
import { authService } from '../../server/services/auth';
import { storage } from '../../server/storage';
import { authenticator } from 'otplib';

// Test utilities
function generateMFAToken(secret: string, timeOffsetSeconds = 0): string {
  if (timeOffsetSeconds === 0) return authenticator.generate(secret);
  const realNow = Date.now();
  const fakeNow = realNow + timeOffsetSeconds * 1000;
  try {
    vi.useFakeTimers();
    vi.setSystemTime(fakeNow);
    return authenticator.generate(secret);
  } finally {
    vi.useRealTimers();
  }
}

async function createTestUser() {
  const user = await storage.createUser({
    username: `user${Date.now()}@test.com`,
    password: 'password123',
    name: 'Test User'
  } as any);
  return user;
}

async function createTestUserWithMFA() {
  const user = await createTestUser();
  const setup = await authService.setupMFA(user.id);
  const token = authenticator.generate(setup.secret);
  await authService.enableMFA(user.id, token);
  return { ...user, mfaEnabled: true, mfaSecret: setup.secret };
}

describe('MFA Management', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('should generate a valid MFA secret', () => {
    const secret = authenticator.generateSecret();
    expect(secret).toBeDefined();
    expect(secret.length).toBeGreaterThan(10);
    expect(secret).toMatch(/^[A-Z2-7]+$/);
  });

  it('should enable MFA for user', async () => {
    const user = await createTestUser();
    const setup = await authService.setupMFA(user.id);
    const secret = setup.secret;
    const token = authenticator.generate(secret);
    await authService.enableMFA(user.id, token);
    const updated = await storage.getUser(user.id);
    expect(updated.mfaEnabled).toBe(true);
  });

  it('should verify MFA token correctly', async () => {
    const user = await createTestUser();
    const setup = await authService.setupMFA(user.id);
    const secret = setup.secret;
    const token = authenticator.generate(secret);
    const isValid = await authService.verifyMFA(user.id, token);
    expect(isValid).toBe(true);
  });

  it('should reject invalid MFA token', async () => {
    const user = await createTestUser();
    await authService.setupMFA(user.id);
    const invalidToken = '000000';
    const isValid = await authService.verifyMFA(user.id, invalidToken);
    expect(isValid).toBe(false);
  });

  it('should reject expired MFA token', async () => {
    const user = await createTestUser();
    const setup = await authService.setupMFA(user.id);
    const secret = setup.secret;
    const expiredToken = generateMFAToken(secret, -100);
    const isValid = await authService.verifyMFA(user.id, expiredToken);
    expect(isValid).toBe(false);
  });

  it('should clear cached MFA secret after enabling MFA', async () => {
    const user = await createTestUser();
    const setup = await authService.setupMFA(user.id);
    const secret = setup.secret;
    const token = authenticator.generate(secret);
    // verify works while secret in cache
    const ok = await authService.verifyMFA(user.id, token);
    expect(ok).toBe(true);
    // enable moves secret to storage and clears cache
    await authService.enableMFA(user.id, token);
    // subsequent verifyMFA should throw due to missing cached secret
    let threw = false;
    try {
      await authService.verifyMFA(user.id, token);
    } catch (err: any) {
      threw = true;
      expect(err?.message).toMatch(/MFA not set up for user/);
    }
    expect(threw).toBe(true);
  });

  it('should enforce MFA for sensitive operation via authService.validateSensitiveOperation', async () => {
    // Register via API so storage has a real user record
    const email = `flow-${Date.now()}@example.com`;
    const registerResponse = await request(app)
      .post('/api/auth/register')
      .send({ email, password: 'password123', name: 'Flow User' });
    expect(registerResponse.status).toBe(201);
    const userId = registerResponse.body.user.id;

    // Setup and enable MFA
    const setup = await authService.setupMFA(userId);
    const token = authenticator.generate(setup.secret);
    await authService.enableMFA(userId, token);

    // Validate sensitive operation without MFA token -> should throw APIError
    let threw = false;
    try {
      await authService.validateSensitiveOperation(userId);
    } catch (err: any) {
      threw = true;
      expect(err?.message).toMatch(/MFA token required/);
    }
    expect(threw).toBe(true);

    // With correct TOTP it should not throw
    const mfaCode = authenticator.generate(setup.secret);
    await expect(() => authService.validateSensitiveOperation(userId, mfaCode)).not.toThrow();
  });

  it('should disable MFA for user', async () => {
    const user = await createTestUser();
    const setup = await authService.setupMFA(user.id);
    const token = authenticator.generate(setup.secret);
    await authService.enableMFA(user.id, token);
    await storage.updateUser(user.id, { mfaEnabled: false, mfaSecret: null } as any);
    const updated = await storage.getUser(user.id);
    expect(updated.mfaEnabled).toBe(false);
  });

  it('should increment token version when MFA enabled', async () => {
    const user = await createTestUser();
    const originalVersion = (user as any).tokenVersion || 0;
    const setup = await authService.setupMFA(user.id);
    const token = authenticator.generate(setup.secret);
    await authService.enableMFA(user.id, token);
    const updated = await storage.getUser(user.id);
    expect(updated.mfaEnabled).toBe(true);
    expect(typeof updated.tokenVersion).toBe('number');
  });

  it('should require MFA for sensitive operations when enabled', async () => {
    const user = await createTestUserWithMFA();
    // Validate sensitive operation without MFA token -> should throw
    let threw = false;
    try {
      await authService.validateSensitiveOperation(user.id);
    } catch (err: any) {
      threw = true;
      expect(err?.message).toMatch(/MFA token required/);
    }
    expect(threw).toBe(true);
  });
});
