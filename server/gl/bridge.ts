import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';

export interface GlTool {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

export interface GlResult {
  ok: boolean;
  /** Parsed JSON payload when the tool answered with JSON, otherwise the raw text. */
  data: unknown;
  text: string;
}

/** Path of the gl-mcp command shipped as a dependency, so no network install happens at run time. */
function glMcpCli(): string {
  const require = createRequire(import.meta.url);
  const pkgPath = require.resolve('@kineviz/gl-mcp/package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { bin: Record<string, string> };
  return join(dirname(pkgPath), pkg.bin['gl-mcp']!);
}

/**
 * Runs one gl-mcp server for the whole app. The app is its MCP client: the web client's
 * buttons and every AI provider reach the canvas through this one connection.
 */
export class GlBridge {
  private client = new Client({ name: 'ransom-trail', version: '0.1.0' });
  private pageUrl?: string;
  private pageWaiters: ((url: string) => void)[] = [];
  private transport?: StdioClientTransport;
  tools: GlTool[] = [];

  constructor(private opts: { dataDir: string; port: number }) {}

  async start() {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [glMcpCli(), '--data-dir', this.opts.dataDir],
      env: { ...(process.env as Record<string, string>), GL_BRIDGE_WS_PORT: String(this.opts.port) },
      stderr: 'pipe',
    });
    transport.stderr?.on('data', (chunk: Buffer) => {
      const text = chunk.toString();
      const match = /preview page: (http:\/\/\S+)/.exec(text);
      if (match) {
        this.pageUrl = match[1];
        for (const w of this.pageWaiters.splice(0)) w(match[1]!);
      } else if (text.trim()) {
        process.stderr.write(`[gl-mcp] ${text}`);
      }
    });
    this.transport = transport;
    // However this process ends, gl-mcp goes with it: it does not exit when its stdin closes, so
    // left behind it would hold its port and the next start would fail.
    process.once('exit', () => this.kill('SIGKILL'));
    await this.client.connect(transport);
    this.tools = (await this.client.listTools()).tools as GlTool[];
  }

  /** The canvas page URL, with its access token, as gl-mcp printed it. */
  async page(): Promise<URL> {
    const url = this.pageUrl ?? (await new Promise<string>((resolve) => this.pageWaiters.push(resolve)));
    return new URL(url);
  }

  async call(name: string, args: Record<string, unknown> = {}): Promise<GlResult> {
    const res = (await this.client.callTool({ name, arguments: args })) as {
      content?: { type: string; text?: string }[];
      isError?: boolean;
    };
    const text = (res.content ?? []).map((c) => c.text ?? '').join('\n');
    let data: unknown = text;
    try {
      data = JSON.parse(text);
    } catch {
      // Plain text answer.
    }
    const failed = res.isError || (typeof data === 'object' && data !== null && (data as { ok?: boolean }).ok === false);
    return { ok: !failed, data, text };
  }

  /**
   * Stop gl-mcp. It keeps nothing worth a graceful close and ignores its stdin closing, so it is
   * told to go at once rather than after the MCP client's grace period.
   */
  async stop() {
    this.kill('SIGTERM');
    await this.client.close();
  }

  private kill(signal: NodeJS.Signals) {
    const pid = this.transport?.pid;
    if (!pid) return;
    try {
      process.kill(pid, signal);
    } catch {
      // Already gone.
    }
  }
}

/** Turn a failed gl-mcp answer into a sentence for people. */
export function glError(result: GlResult): string {
  const d = result.data as { reason?: string; detail?: string; message?: string } | string;
  if (typeof d === 'object' && d) {
    if (d.detail === 'no_browser_session') return 'The canvas page is not open. Open Ransom Trail in the browser, then try again.';
    return d.message ?? d.detail ?? d.reason ?? result.text;
  }
  return result.text || 'The graph canvas did not respond.';
}
