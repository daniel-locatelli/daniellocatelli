import type { APIRoute } from "astro";
import Anthropic from "@anthropic-ai/sdk";
import { env as cfEnv } from "cloudflare:workers";
import {
  DevModelAPIAlias,
  ProdModelAPIAlias,
  CHAT_EFFORT,
  getSystemPrompt,
  supportsEffort,
} from "@/config/ai";
import { formatUrlsAsMarkdown } from "@/lib/chat-markdown";
import { profileFor } from "@/lib/chat-profiles";

interface ModelOverride {
  models: string[];
  deprecated: string[];
  updatedAt: number;
}

/**
 * Read model override from KV, written by the ai-health-check Worker.
 * Returns the override model list if fresh and valid, otherwise null.
 */
async function getModelOverride(env: any): Promise<string[] | null> {
  try {
    const kv = env?.AI_HEALTH_KV;
    if (!kv) return null;

    const raw = await kv.get("model-override");
    if (!raw) return null;

    const override: ModelOverride = JSON.parse(raw);

    // KV TTL handles expiry, but double-check freshness (48h)
    const age = Date.now() - override.updatedAt;
    if (age > 48 * 60 * 60 * 1000) return null;

    if (!Array.isArray(override.models) || override.models.length === 0) {
      return null;
    }

    return override.models;
  } catch {
    return null;
  }
}

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  try {
    const {
      question,
      stream: wantsStream,
      locale,
    } = (await request.json()) as {
      question?: string;
      /** The page's locale (en, pt, de); picks which profile to send. */
      locale?: string;
      /** Stream the answer as plain text instead of one JSON reply. */
      stream?: boolean;
    };
    if (typeof question !== "string" || !question.trim()) {
      return new Response(JSON.stringify({ error: "Question is required" }), {
        status: 400,
      });
    }
    if (question.length > 2000) {
      return new Response(JSON.stringify({ error: "Question is too long" }), {
        status: 400,
      });
    }

    const env = cfEnv as unknown as {
      AI_HEALTH_KV?: { get(key: string): Promise<string | null> };
      ANTHROPIC_API_KEY?: string;
    };
    const ANTHROPIC_API_KEY =
      env?.ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY;

    if (!ANTHROPIC_API_KEY) {
      console.error("Missing Anthropic API key");
      return new Response(
        JSON.stringify({ error: "Server configuration error" }),
        { status: 500 },
      );
    }

    // 1. The whole profile for the page's locale goes into the prompt;
    // there is no retrieval step to miss the relevant entry.
    const profile = profileFor(locale);

    // 2. Ask Claude
    const anthropic = new Anthropic({
      apiKey: ANTHROPIC_API_KEY,
    });

    const kvOverride = import.meta.env.DEV ? null : await getModelOverride(env);
    const modelsToTry = import.meta.env.DEV
      ? [DevModelAPIAlias]
      : (kvOverride ?? [...ProdModelAPIAlias]);

    // max_tokens covers the model's thinking as well as the answer.
    const params = (model: string) => ({
      model,
      max_tokens: 4096,
      system: getSystemPrompt(profile),
      messages: [{ role: "user" as const, content: question }],
      ...(supportsEffort(model)
        ? { output_config: { effort: CHAT_EFFORT } }
        : {}),
    });

    if (wantsStream) {
      // Commit to a model only once its stream has produced its first event,
      // so a failing model still falls through to the next one.
      for (const model of modelsToTry) {
        const stream = anthropic.messages.stream(params(model));
        const events = stream[Symbol.asyncIterator]();
        try {
          await events.next();
        } catch (err) {
          console.error(`Error with model ${model}:`, err);
          continue;
        }
        const encoder = new TextEncoder();
        const body = new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              for (;;) {
                const { value, done } = await events.next();
                if (done) {
                  controller.close();
                  return;
                }
                if (
                  value.type === "content_block_delta" &&
                  value.delta.type === "text_delta"
                ) {
                  controller.enqueue(encoder.encode(value.delta.text));
                  return;
                }
              }
            } catch (err) {
              console.error(`Stream error with model ${model}:`, err);
              controller.error(err);
            }
          },
          cancel() {
            stream.abort();
          },
        });
        return new Response(body, {
          headers: {
            "content-type": "text/plain; charset=utf-8",
            "cache-control": "no-store",
            "x-content-type-options": "nosniff",
          },
        });
      }
      console.error("All Claude models failed.");
      return new Response(JSON.stringify({ error: "All models failed" }), {
        status: 502,
      });
    }

    let msg;

    for (const model of modelsToTry) {
      try {
        msg = await anthropic.messages.create(params(model));
        if (import.meta.env.DEV) {
          const u = msg.usage;
          console.log(
            `[ai] ${model} input=${u.input_tokens} cache_read=${u.cache_read_input_tokens ?? 0} cache_write=${u.cache_creation_input_tokens ?? 0} output=${u.output_tokens}`,
          );
        }
        break;
      } catch (err) {
        console.error(`Error with model ${model}:`, err);
      }
    }

    if (!msg) {
      console.error("All Claude models failed.");
      return new Response(
        JSON.stringify({
          error:
            "I'm sorry, I'm having trouble connecting to my brain right now. Please try again later.",
        }),
        { status: 500 },
      );
    }

    // Thinking blocks come before the answer, so find the text block.
    const textBlock = msg.content.find((b) => b.type === "text");
    let answer = textBlock
      ? textBlock.text
      : "I'm sorry, I couldn't process that.";

    // Post-process to ensure all URLs are in markdown format
    answer = formatUrlsAsMarkdown(answer);

    return new Response(JSON.stringify({ answer }), {
      headers: { "content-type": "application/json" },
    });
  } catch (err) {
    console.error("AI API Error:", err);
    return new Response(JSON.stringify({ error: "Internal server error" }), {
      status: 500,
    });
  }
};
