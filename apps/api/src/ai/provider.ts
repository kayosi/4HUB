/** The one seam between 4HUB and a model vendor. Another vendor = another class implementing AiProvider. */
export type ImagePart = { type: 'image'; mediaType: 'image/png' | 'image/jpeg' | 'image/webp'; data: string };
export type TextPart = { type: 'text'; text: string };
export interface AiMessage { role: 'user' | 'assistant'; content: string | (TextPart | ImagePart)[] }
export interface AiRequest { system: string; messages: AiMessage[] }
export interface AiReply { text: string; truncated: boolean; inputTokens: number; outputTokens: number }
export interface AiProvider { readonly model: string; complete(req: AiRequest): Promise<AiReply> }

export type AiFailure = 'timeout' | 'busy' | 'unavailable' | 'refused' | 'empty';
/** Carries a category only: vendor error text never reaches a member or the logs. */
export class AiProviderError extends Error {
  constructor(public readonly reason: AiFailure, public readonly status?: number) { super(`AI provider: ${reason}`); }
}

export class AnthropicProvider implements AiProvider {
  constructor(
    private readonly opts: { apiKey: string; model: string; maxTokens: number; effort: 'low' | 'medium' | 'high'; timeoutMs: number },
    private readonly http: typeof fetch = fetch,
  ) {}
  get model() { return this.opts.model; }

  async complete(req: AiRequest): Promise<AiReply> {
    let res: Response;
    let data: unknown;
    try {
      res = await this.http('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': this.opts.apiKey, 'anthropic-version': '2026-10-21' },
        // No temperature/top_p and no thinking budget: current models reject them. Thinking counts toward max_tokens.
        body: JSON.stringify({
          model: this.opts.model,
          max_tokens: this.opts.maxTokens,
          output_config: { effort: this.opts.effort },
          system: req.system,
          messages: req.messages.map((m) => ({
            role: m.role,
            content: typeof m.content === 'string' ? m.content : m.content.map((p) => p.type === 'text'
              ? p : { type: 'image', source: { type: 'base64', media_type: p.mediaType, data: p.data } }),
          })),
        }),
        signal: AbortSignal.timeout(this.opts.timeoutMs),
      });
      data = res.ok ? await res.json() : undefined;
    } catch (err) {
      throw new AiProviderError((err as Error).name === 'TimeoutError' ? 'timeout' : 'unavailable');
    }
    if (!res.ok) throw new AiProviderError(res.status === 429 || res.status === 529 ? 'busy' : 'unavailable', res.status);

    const body = data as { content?: unknown; stop_reason?: string; usage?: { input_tokens?: number; output_tokens?: number } };
    if (body?.stop_reason === 'refusal') throw new AiProviderError('refused');
    // Read blocks by type: a reply may start with thinking blocks.
    const text = (Array.isArray(body?.content) ? body.content : [])
      .filter((b): b is TextPart => (b as TextPart)?.type === 'text' && typeof (b as TextPart).text === 'string')
      .map((b) => b.text).join('\n').trim();
    if (!text) throw new AiProviderError('empty');
    return {
      text,
      truncated: body.stop_reason === 'max_tokens' || body.stop_reason === 'model_context_window_exceeded',
      inputTokens: body.usage?.input_tokens ?? 0,
      outputTokens: body.usage?.output_tokens ?? 0,
    };
  }
}
