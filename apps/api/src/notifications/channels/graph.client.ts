import type { AppConfig } from '../../config/config.js';
import { PermanentChannelError } from './channel.js';

/** Cliente mínimo de Microsoft Graph con credenciales de aplicación. */
export class GraphClient {
  private token: { value: string; expiresAt: number } | null = null;

  constructor(
    private readonly config: AppConfig,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  get configured(): boolean {
    return !!(this.config.GRAPH_CLIENT_ID && this.config.GRAPH_CLIENT_SECRET);
  }

  async post(path: string, body: unknown): Promise<void> {
    const response = await this.fetchImpl(`https://graph.microsoft.com/v1.0${path}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${await this.accessToken()}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (response.ok) return;
    const text = await response.text();
    const message = `Graph ${response.status}: ${text.slice(0, 500)}`;
    if (response.status === 400 || response.status === 403 || response.status === 404) {
      throw new PermanentChannelError(message);
    }
    if (response.status === 401) this.token = null;
    throw new Error(message);
  }

  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt > Date.now() + 60_000) return this.token.value;
    const response = await this.fetchImpl(
      `https://login.microsoftonline.com/${this.config.ENTRA_TENANT_ID}/oauth2/v2.0/token`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: this.config.GRAPH_CLIENT_ID!,
          client_secret: this.config.GRAPH_CLIENT_SECRET!,
          scope: 'https://graph.microsoft.com/.default',
          grant_type: 'client_credentials',
        }),
      },
    );
    if (!response.ok) throw new Error(`Token de Graph: ${response.status}`);
    const data = (await response.json()) as { access_token: string; expires_in: number };
    this.token = { value: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 };
    return data.access_token;
  }
}
