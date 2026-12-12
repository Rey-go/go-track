import { loadMcpConfig } from './config.js';
import { createMcpHttpServer } from './server.js';

const config = loadMcpConfig();
const server = createMcpHttpServer(config);
server.listen(config.PORT, config.HOST, () => {
  console.log(`MCP de go-track en ${config.MCP_PUBLIC_URL} (API: ${config.API_URL})`);
});
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => server.close(() => process.exit(0)));
}
