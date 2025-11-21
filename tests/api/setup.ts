import express from 'express';
import { registerRoutes } from '../../server/routes';

// Create a local test app that registers routes without requiring auth so
// integration tests that call `request(server)` can exercise endpoints
// without attaching Authorization headers.
const app = express();
app.use(express.json());
await registerRoutes(app, { requireAuth: false });

export { app as server };
