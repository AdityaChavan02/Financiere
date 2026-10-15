/**
 * A minimal client for any OpenAI-compatible chat endpoint with tool calling (Ollama, llama.cpp
 * server, vLLM, LM Studio, or a hosted API). Nothing else in the app knows which model is behind it,
 * and tests substitute a scripted `LlmClient`.
 */
export interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolCall {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export interface ToolSpec {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface LlmReply {
  content: string;
  toolCalls: ToolCall[];
}

export interface LlmClient {
  readonly model: string;
  chat(messages: ChatMessage[], tools: ToolSpec[], signal?: AbortSignal): Promise<LlmReply>;
}

export class OpenAiCompatibleClient implements LlmClient {
  constructor(
    private readonly baseUrl: string,
    readonly model: string,
    private readonly apiKey = "",
  ) {}

  async chat(messages: ChatMessage[], tools: ToolSpec[], signal?: AbortSignal): Promise<LlmReply> {
    const res = await fetch(`${this.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: this.model,
        messages,
        ...(tools.length > 0 ? { tools, tool_choice: "auto" } : {}),
        temperature: 0.1,
      }),
      signal: signal ?? AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`The language model returned ${res.status}`);
    const data = (await res.json()) as {
      choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[];
    };
    const msg = data.choices?.[0]?.message;
    return { content: msg?.content ?? "", toolCalls: msg?.tool_calls ?? [] };
  }
}
