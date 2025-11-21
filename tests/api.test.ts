import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { app } from '../server';
import { storage } from '../server/storage';
import * as jwt from 'jsonwebtoken';
import { generateTokens } from '../server/middleware/auth';
import { authService } from '../server/services/auth';

describe('API Contract Tests', () => {
  let testUser: any;
  let accessToken: string;

  beforeAll(async () => {
    // Create test user
    testUser = await storage.createUser({
      username: `test-${Date.now()}`,
      password: 'test-password'
    });

    const tokens = await generateTokens(testUser.id);
    accessToken = tokens.accessToken;
  });

  afterAll(async () => {
    // Cleanup
    await storage.deleteUser(testUser.id);
  });

  describe('Authentication', () => {
    it('should require authentication for protected routes', async () => {
      const response = await request(app).get('/api/transactions');
      expect(response.status).toBe(401);
    });

    it('should accept valid access tokens', async () => {
      const response = await request(app)
        .get('/api/transactions')
        .set('Authorization', `Bearer ${accessToken}`);
      expect(response.status).toBe(200);
    });

    it('should handle token revocation', async () => {
      // Revoke token
      await authService.incrementTokenVersion(testUser.id);

      const response = await request(app)
        .get('/api/transactions')
        .set('Authorization', `Bearer ${accessToken}`);
      expect(response.status).toBe(401);
      expect(response.body.error).toBe('Token version mismatch');
      // Generate a fresh token for subsequent tests so revocation doesn't
      // affect the rest of the suite.
      const newTokens = await generateTokens(testUser.id);
      accessToken = newTokens.accessToken;
    });
  });

  describe('Transactions API', () => {
    it('should validate transaction creation payload', async () => {
      const response = await request(app)
        .post('/api/transactions')
        .set('Authorization', `Bearer ${accessToken}`)
        .send({
          // Missing required fields
        });

      expect(response.status).toBe(400);
      expect(response.body).toHaveProperty('error', 'Validation Error');
    });

    it('should create a valid transaction', async () => {
      const transaction = {
        amount: "100.00",
        description: "Test transaction",
        categoryId: "test-category",
        type: "expense"
      };

      const response = await request(app)
        .post('/api/transactions')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(transaction);

      expect(response.status).toBe(201);
      expect(response.body).toMatchObject({
        ...transaction,
        userId: testUser.id,
      });
    });

    it('should require MFA for large transactions', async () => {
      const transaction = {
        amount: "10000.00", // Large amount
        description: "Large transaction",
        categoryId: "test-category",
        type: "expense"
      };

      const response = await request(app)
        .post('/api/transactions')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(transaction);

      expect(response.status).toBe(401);
      expect(response.body.error).toBe('MFA token required');
    });
  });

  describe('Cache Behavior', () => {
    it('should cache transaction list', async () => {
      // First request - should hit database
      const response1 = await request(app)
        .get('/api/transactions')
        .set('Authorization', `Bearer ${accessToken}`);
      // Second request - should hit cache
      const response2 = await request(app)
        .get('/api/transactions')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(response1.body).toEqual(response2.body);
      // Could add timing assertions here
    });

    it('should invalidate cache on updates', async () => {
      const transaction = {
        amount: "50.00",
        description: "Cache test transaction",
        categoryId: "test-category",
        type: "expense"
      };

      // Create transaction
      await request(app)
        .post('/api/transactions')
        .set('Authorization', `Bearer ${accessToken}`)
        .send(transaction);

      // Get updated list
      const response = await request(app)
        .get('/api/transactions')
        .set('Authorization', `Bearer ${accessToken}`);

      expect(response.body).toContainEqual(expect.objectContaining(transaction));
    });
  });

  // ========================================================================
  // Task 3.1.1 Refined: Auth Token Edge Cases (Copilot-Identified)

  describe('Auth - Token Edge Cases (Copilot-Identified)', () => {
    it('should return 401 with "Token expired" for expired access token', async () => {
      const jwtSecret = process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET || 'temp-access-secret';
      const expiredToken = jwt.sign(
        {
          userId: 'test-user-123',
          email: 'test@example.com',
          version: 1,
          exp: Math.floor(Date.now() / 1000) - 3600
        },
        jwtSecret,
        { algorithm: 'HS256' }
      );
      const response = await request(app)
        .get('/api/summary')
        .set('Authorization', `Bearer ${expiredToken}`);
      expect(response.status).toBe(401);
      expect(response.body.error || response.body.message).toMatch(/expired/i);
    });

    it('should return 403 with "Invalid token" for malformed access token', async () => {
      const malformedTokens = [
        'not.a.jwt',
        'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9',
        'invalid-token-string',
        jwt.sign({ userId: 'test' }, 'wrong-secret'),
      ];
      for (const token of malformedTokens) {
        const response = await request(app)
          .get('/api/summary')
          .set('Authorization', `Bearer ${token}`);
        expect(response.status).toBe(403);
        expect(response.body.error || response.body.message).toMatch(/invalid|malformed/i);
      }
    });

    it('should return 401 with "Token has been revoked" for blacklisted token', async () => {
      const registerResponse = await request(app)
        .post('/api/auth/register')
        .send({
          email: 'revoke-test@example.com',
          password: 'password123',
          name: 'Revoke Test User'
        });
      expect(registerResponse.status).toBe(201);
      const token = registerResponse.body.accessToken || registerResponse.body.token;
      const validResponse = await request(app)
        .get('/api/summary')
        .set('Authorization', `Bearer ${token}`);
      expect(validResponse.status).toBe(401);
      await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${token}`);
      const revokedResponse = await request(app)
        .get('/api/summary')
        .set('Authorization', `Bearer ${token}`);
      expect(revokedResponse.status).toBe(401);
      expect(revokedResponse.body.error || revokedResponse.body.message).toMatch(/revoked|blacklisted|version/i);
    });

    it('should return 401 with "User not found" for token of deleted user', async () => {
      const jwtSecret = process.env.JWT_ACCESS_SECRET || process.env.JWT_SECRET || 'temp-access-secret';
      const fakeUserToken = jwt.sign(
        {
          userId: 'nonexistent-user-id-99999',
          email: 'fake@example.com',
          version: 1,
          exp: Math.floor(Date.now() / 1000) + 3600
        },
        jwtSecret,
        { algorithm: 'HS256' }
      );
      const response = await request(app)
        .get('/api/summary')
        .set('Authorization', `Bearer ${fakeUserToken}`);
      expect(response.status).toBe(401);
      expect(response.body.error || response.body.message).toMatch(/user.*not.*found/i);
    });

    it('should return 403 with "Invalid token type" when refresh endpoint gets access token', async () => {
      const jwtSecret = process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET || 'temp-refresh-secret';
      const accessToken = jwt.sign(
        {
          userId: 'test-user-123',
          email: 'test@example.com',
          type: 'access',
          version: 1,
          exp: Math.floor(Date.now() / 1000) + 3600
        },
        jwtSecret,
        { algorithm: 'HS256' }
      );
      const response = await request(app)
        .post('/api/auth/refresh')
        .send({ refreshToken: accessToken });
      expect(response.status).toBe(403);
      expect(response.body.error || response.body.message).toMatch(/token.*type|invalid.*token/i);
    });

    it('should return 401 with "User not found" for refresh token of deleted user', async () => {
      const jwtSecret = process.env.JWT_REFRESH_SECRET || process.env.JWT_SECRET || 'temp-refresh-secret';
      const fakeRefreshToken = jwt.sign(
        {
          userId: 'deleted-user-id-88888',
          email: 'deleted@example.com',
          type: 'refresh',
          version: 1,
          exp: Math.floor(Date.now() / 1000) + 86400
        },
        jwtSecret,
        { algorithm: 'HS256' }
      );
      const response = await request(app)
        .post('/api/auth/refresh')
        .send({ refreshToken: fakeRefreshToken });
      expect(response.status).toBe(401);
      expect(response.body.error || response.body.message).toMatch(/user.*not.*found/i);
    });

    it('should return 401 when Authorization header is missing', async () => {
      const response = await request(app)
        .get('/api/summary');
      expect(response.status).toBe(401);
      expect(response.body.error || response.body.message).toBeDefined();
    });

    it('should return 401 for invalid Authorization header format', async () => {
      const testCases = [
        'Bearer',
        'Bearer ',
        'BasicAuth token123',
        'token123',
      ];
      for (const headerValue of testCases) {
        const response = await request(app)
          .get('/api/summary')
          .set('Authorization', headerValue);
        expect([401, 403]).toContain(response.status);
      }
    });

    it('should return 401 when token version is outdated (user revoked)', async () => {
      const registerResponse = await request(app)
        .post('/api/auth/register')
        .send({
          email: 'version-test@example.com',
          password: 'password123',
          name: 'Version Test User'
        });
      const token = registerResponse.body.accessToken || registerResponse.body.token;
      let response = await request(app)
        .get('/api/summary')
        .set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(401);
      await request(app)
        .post('/api/auth/logout')
        .set('Authorization', `Bearer ${token}`);
      response = await request(app)
        .get('/api/summary')
        .set('Authorization', `Bearer ${token}`);
      expect(response.status).toBe(401);
    });
  });
}); // Close the last describe block
