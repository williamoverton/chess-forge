import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT as context } from '@earendil-works/chord/context';
import { createAssistantMessageEventStream, type AssistantMessage, type ThinkingContent } from '@earendil-works/pi-ai';
import { decodeThinkingSignature } from '@earendil-works/pi-ai/api/openai-completions-reasoning';
import { createModels } from '@earendil-works/pi-ai/models';
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter';
import {
  createRegistry, defineDoc, defineDocFamily, defineExtension, defineTask,
  GenerationTask, Harness, hook, hookTask, ToolTask,
  type AfterToolsDecision, type ConversationCreateOptions, type ConversationId,
  type EntryId, type TaskId, type ToolRegistration,
} from '@earendil-works/pi-durable';
import { openNodeSqliteStorage } from '@earendil-works/pi-durable/storage/sqlite/node';
import type { PublicRunEvent } from '../feed.ts';
import { GenerationFailure } from './diagnostics.ts';
import type { WorkspaceCheckpoint } from './workspace.ts';

export type DurableAttempt = {
  generationId: string;
  attemptId: string;
  baseRevision: number;
  priorAttemptId?: string;
};

type Options = {
  workspace: WorkspaceCheckpoint;
  system: string;
  modelId: string;
  maxTurns: number;
  tools: readonly ToolRegistration<any>[];
  input: string;
  finish: () => boolean;
  onTurn?: (turn: number) => void;
  onProviderResponse?: (status: number) => void;
  onProviderStop?: (reason: AssistantMessage['stopReason'], message?: string) => void;
  onToolRejected?: (name: string, reason: 'invalid_arguments' | 'tool_unavailable') => void;
  onLive?: (event: PublicRunEvent) => void;
  toolSummary?: (name: string, args: Record<string, unknown>) => string | undefined;
};

type AttemptRecord = {
  conversationId: ConversationId;
  baseRevision: number;
  priorAttemptId: string | null;
  checkpoint: EntryId | null;
};

const Attempts = defineDocFamily<AttemptRecord, AttemptRecord>({
  kind: 'forge.attempt', version: 1, scope: 'session', family: true,
  initial: attempt => attempt, checkpointWhen: () => true,
});

const Workspace = defineDoc<{ files: Record<string, string> }>({
  kind: 'forge.workspace', version: 1, scope: 'conversation', history: 'latest', fork: 'initial',
  initial: () => ({ files: {} }), checkpointWhen: () => false,
});

// A successful submit ends the round even when the answer called other tools too.
const EndSubmittedRound = defineTask<null, { phase: 'end' }, AfterToolsDecision>({
  name: 'forge.end-submitted-round', version: 1, initial: () => ({ phase: 'end' }),
  phases: {
    end: (_task, runtime, ctx) =>
      runtime.commit(() => ({ status: 'terminal', outcome: { status: 'completed', result: { terminate: true } } }), ctx),
  },
  abort: (_task, runtime, ctx) => runtime.commit(() => ({ status: 'terminal', outcome: { status: 'aborted' } }), ctx),
});

const NOTE_OPEN = '<designer-note>';
const NOTE_CLOSE = '</designer-note>';
const MAX_PUBLIC_TEXT = 320;
const MAX_TEXT_BUFFER = 1024;
const MAX_REASONING_TEXT = 4096;

function publicProse(text: string) {
  // Fail closed on multiline text, code, markup, serialized payloads and secret-shaped strings.
  return text.length <= MAX_PUBLIC_TEXT
    && /\p{L}/u.test(text)
    && /^[\p{L}\p{M}\p{N} .,!?:;'"’“”‘()—–…-]+$/u.test(text)
    && !/\b(?:function|import|export|return|const|let|var|class)\s+[\w-]+\s*(?:[():;]|from\b)/iu.test(text)
    && !/^[\w.]+\([^)]*\);?$/u.test(text)
    && !/\b(?:sk|ghp|gho|xox[baprs])[-_][\p{L}\p{N}-]+/iu.test(text)
    && !/\b(?:api[ -]?key|authorization|bearer|credential|password|private[ -]key|secret|system prompt|tool payload)\b/iu.test(text)
    && !/[\p{L}\p{N}-]{32,}/u.test(text);
}

function reasoningForFeed(block: ThinkingContent, content: string, apiKey: string, limit: number) {
  if (block.redacted) return '';
  const replay = decodeThinkingSignature(block.thinkingSignature);
  if (block.thinkingSignature && (!replay || replay.kind === 'opaque')) return '';

  // Look beyond the display limit so truncation cannot expose the start of a split key.
  const scanLimit = limit + apiKey.length;
  let text = content.slice(0, scanLimit);
  if (replay?.kind === 'details') {
    // Pi combines OpenRouter's details into one finalized block. Never publish any part of a mixed opaque block.
    if (replay.details.some(detail => detail.type === 'reasoning.encrypted' || detail.redacted === true)) return '';
    // Some OpenRouter backends send only the structured text or summary, with no plain reasoning deltas.
    if (!/\S/u.test(text)) {
      text = '';
      for (const detail of replay.details) {
        const prose = detail.type === 'reasoning.text' ? detail.text
          : detail.type === 'reasoning.summary' ? detail.summary : '';
        if (prose) {
          if (text) text += '\n\n'.slice(0, scanLimit - text.length);
          text += prose.slice(0, scanLimit - text.length);
        }
        if (text.length >= scanLimit) break;
      }
    }
  }
  const truncated = text.length > limit;
  const crossing = text.indexOf(apiKey, Math.max(0, limit - apiKey.length + 1));
  const endOfRawText = crossing >= 0 && crossing < limit ? crossing : limit;
  text = (text.slice(0, endOfRawText).replaceAll(apiKey, '[redacted]')
    + (endOfRawText < limit ? '[redacted]' : '')).trim();
  if (text.length <= limit && !truncated) return text;
  if (!text) return '';
  const end = Math.min(text.length, limit - 1);
  return text.slice(0, /[\uD800-\uDBFF]/u.test(text[end - 1] ?? '') ? end - 1 : end).trimEnd() + '…';
}

export async function runDurable(attempt: DurableAttempt, options: Options): Promise<void> {
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) throw new GenerationFailure('provider_key_missing', 'Generation requires a server OpenRouter API key.');
  const openrouter = openrouterProvider();
  let live = options.onLive;
  const publish = (event: PublicRunEvent) => {
    try {
      live?.(event);
    } catch {
      // The observer must not change the agent's outcome.
      live = undefined;
    }
  };
  const catalogModel = openrouter.getModels().find(model => model.id === options.modelId);
  if (!catalogModel) {
    throw new GenerationFailure('model_missing_catalog', 'The required OpenRouter model is missing from the AI model catalog.');
  }
  // The shipped catalog marks native medium as unavailable. Require the exact requested effort.
  const model: typeof catalogModel = { ...catalogModel, thinkingLevelMap: { ...catalogModel.thinkingLevelMap, medium: 'medium' } };
  const catalog = [model];
  const models = createModels();
  models.setProvider({
    ...openrouter,
    getModels: () => catalog,
    streamSimple(_selected, transcript, streamOptions) {
      const source = openrouter.streamSimple(model, transcript, {
        ...streamOptions, apiKey,
        async onResponse(response, actualModel) {
          await streamOptions?.onResponse?.(response, actualModel);
          options.onProviderResponse?.(response.status);
        },
      });
      const safe = createAssistantMessageEventStream();
      let text = '';
      let textOverflow = false;
      let sent = false;
      let lastPublicText: string | undefined;
      let textIndex: number | undefined;
      let reasoningLength = 0;
      const show = (candidate: string) => {
        const prose = candidate.trim();
        if (!live || prose === lastPublicText || !publicProse(prose)
          || prose.includes(apiKey) || options.system.includes(prose) || options.input.includes(prose)) return;
        if (Object.values(options.workspace.snapshot()).some(file => file.includes(prose))
          || transcript.messages.some(message => {
            if (message.role === 'assistant') return false;
            return typeof message.content === 'string' ? message.content.includes(prose)
              : message.content.some(block => block.type === 'text' && block.text.includes(prose));
          })) return;
        const separator = lastPublicText ? '\n' : '';
        lastPublicText = prose;
        publish({ kind: 'text', turn: turns, text: separator + prose });
      };
      const append = (delta: string) => {
        if (sent || textOverflow) return;
        const room = MAX_TEXT_BUFFER - text.length;
        text += delta.slice(0, room);
        textOverflow = delta.length > room;
        const start = text.trimStart();
        if (!start.startsWith(NOTE_OPEN)) return;
        const end = start.indexOf(NOTE_CLOSE, NOTE_OPEN.length);
        if (end !== -1) {
          // Wait for a complete bounded unit: secrets and source syntax can straddle provider deltas.
          sent = true;
          show(start.slice(NOTE_OPEN.length, end));
        }
      };
      // A provider can echo a rejected credential in an error body. Scrub that before Durable journals the error.
      void (async () => {
        for await (const event of source) {
          if (event.type === 'error' && event.error.errorMessage?.includes(apiKey)) {
            event.error.errorMessage = event.error.errorMessage.replaceAll(apiKey, '[redacted]');
          }
          if (live && event.type === 'text_start') {
            textIndex = event.contentIndex;
            text = '';
            textOverflow = false;
            sent = false;
          } else if (live && event.type === 'text_delta' && event.contentIndex === textIndex) {
            append(event.delta);
          } else if (live && event.type === 'text_end' && event.contentIndex === textIndex) {
            // Only process the full text if the provider didn't stream it; never replay the final assistant message.
            if (!text) append(event.content);
            if (!sent && !textOverflow && !text.includes('```') && !text.includes('~~~')) {
              for (const paragraph of text.split(/\r?\n[ \t]*\r?\n/u)) show(paragraph);
            }
            textIndex = undefined;
          }
          if (live && event.type === 'thinking_end' && reasoningLength < MAX_REASONING_TEXT) {
            // Deltas are not publishable: an opaque signature or redaction may arrive at block end.
            const block = event.partial.content[event.contentIndex];
            if (block?.type === 'thinking') {
              const separator = reasoningLength ? '\n\n' : '';
              const remaining = MAX_REASONING_TEXT - reasoningLength - separator.length;
              if (remaining > 0) {
                const reasoning = reasoningForFeed(block, event.content, apiKey, remaining);
                if (reasoning) {
                  reasoningLength += separator.length + reasoning.length;
                  publish({ kind: 'reasoning', turn: turns, text: separator + reasoning });
                }
              }
            }
          }
          safe.push(event);
        }
        safe.end(await source.result());
      })().catch(() => {
        const cost = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 };
        safe.push({ type: 'error', reason: 'error', error: {
          role: 'assistant', content: [], api: model.api, provider: model.provider, model: model.id,
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost },
          timestamp: Date.now(), stopReason: 'error', errorMessage: 'The provider stream ended unexpectedly.',
        } });
        safe.end();
      });
      return safe;
    },
  });

  const registry = createRegistry<ToolRegistration<any>>();
  let turns = 0;
  let lastTurn: TaskId | undefined;
  let liveConversation: ConversationId | undefined;
  const names = new Set(options.tools.map(tool => tool.name));
  const startedCalls = new Set<TaskId>();
  registry.install(defineExtension({
    name: 'forge.author',
    tasks: [EndSubmittedRound],
    tools: options.tools.map<ToolRegistration<any>>(tool => {
      if (tool.name !== 'write' && tool.name !== 'edit') return tool;
      return {
        ...tool,
        async execute(args, api, ctx) {
          const result = await tool.execute(args, api, ctx);
          const path: unknown = args.path;
          if (typeof path !== 'string') throw new Error('Workspace mutation has no file path.');
          const text = options.workspace.get(path);
          await api.commit(async tx => {
            (await tx.doc(Workspace, api.conversationId)).files[path] = text;
          }, ctx);
          return result;
        },
      };
    }),
    hooks: [
      hook(ToolTask, {
        beforeTool(call, api) {
          if (live && api.conversationId === liveConversation && names.has(call.name)) {
            startedCalls.add(api.taskId);
            const summary = options.toolSummary?.(call.name, call.arguments);
            publish({ kind: 'tool', phase: 'start', callId: String(api.taskId), name: call.name, summary });
          }
          return options.finish() ? { block: 'The draft is already validated and submitted.' } : undefined;
        },
        afterTool(call, result, api) {
          if (live && api.conversationId === liveConversation && names.has(call.name)) {
            const callId = String(api.taskId);
            // Invalid arguments bypass beforeTool; still surface their failed call, without previews.
            if (!startedCalls.delete(api.taskId)) {
              publish({ kind: 'tool', phase: 'start', callId, name: call.name });
            }
            publish({ kind: 'tool', phase: 'finish', callId, name: call.name, success: !result.isError });
          }
          if (!options.onToolRejected || !result.isError) return;
          const reason = result.diagnostics?.find(({ code }) => code === 'invalid_arguments' || code === 'tool_unavailable')?.code;
          if (reason === 'invalid_arguments' || reason === 'tool_unavailable') options.onToolRejected(call.name, reason);
        },
      }),
      hook(GenerationTask, {
        beforeRequest: (_request, api) => {
          if (lastTurn !== api.taskId) {
            lastTurn = api.taskId;
            options.onTurn?.(++turns);
          }
        },
        afterResponse: message => options.onProviderStop?.(message.stopReason, message.errorMessage),
        afterTools: () => options.finish() ? { tasks: [hookTask(EndSubmittedRound, null)] } : undefined,
      }),
    ],
  }));

  let runFailure: string | undefined;
  try {
    if (!/^[\da-f-]{36}$/i.test(attempt.generationId)) throw new Error('Invalid generation identity.');
    const directory = resolve(process.env.DATA_DIR || 'data', 'pi-sessions');
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const storage = await openNodeSqliteStorage(resolve(directory, `${attempt.generationId}.sqlite`));
    const harness = await Harness.open(storage, {
      models, registry, settings: { toolExecution: 'sequential', retry: { enabled: false } },
    }, context);
    try {
      // The app treats process-interrupted attempts as failed. Keep their journals but mark their tasks before
      // scheduling starts, so reopening a draft cannot execute a stale branch against the new workspace or key.
      const interrupted = await harness.inspect(context);
      if (interrupted.tasks.length) {
        for (const { record } of interrupted.tasks) await harness.abortTask(record.id, context);
        await harness.waitForIdle(context);
      }

      const prior = attempt.priorAttemptId ? await harness.snapshot(Attempts, attempt.priorAttemptId, context) : undefined;
      if (attempt.priorAttemptId && (!prior?.checkpoint || prior.baseRevision + 1 !== attempt.baseRevision)) {
        throw new Error('The previous revision has no matching checkpoint.');
      }
      if (prior) {
        const workspace = await harness.snapshot(Workspace, prior.conversationId, context);
        if (!workspace) throw new Error('The previous revision has no matching workspace.');
        options.workspace.restore(workspace.files);
      }

      const seed = options.workspace.snapshot();
      const create: ConversationCreateOptions = {
        ownership: { kind: 'ownerless' },
        agent: {
          model: { provider: openrouter.id, modelId: model.id }, thinkingLevel: 'medium',
          instructions: options.system, maxTurns: options.maxTurns,
        },
        async init(tx, conversationId) {
          await tx.doc(Attempts, attempt.attemptId, {
            conversationId, baseRevision: attempt.baseRevision, priorAttemptId: attempt.priorAttemptId ?? null,
            checkpoint: null,
          });
          (await tx.doc(Workspace, conversationId)).files = seed;
        },
      };
      const parent = prior ? await harness.conversation(prior.conversationId, context) : undefined;
      if (prior && !parent) throw new Error('The previous revision conversation is missing.');
      const conversation = parent && prior?.checkpoint
        ? await parent.fork(prior.checkpoint, create, context)
        : await harness.createConversation(create, context);
      liveConversation = conversation.id;
      const input = await conversation.submit({ type: 'input', content: options.input, requestId: attempt.attemptId }, context);
      const settled = await input.wait(context);
      await conversation.waitForIdle(context);
      if (settled.status === 'unanswered') {
        if (settled.reason === 'turn_limit' && !options.finish()) return;
        runFailure = settled.reason;
        throw new Error('The AI did not complete the run.');
      }
      if (!options.finish()) return;

      // A terminate round's settled.answer is the tool-calling Assistant entry, not its later results.
      // Fork through the actual tail so the next request also sees the complete round.
      const { items: [tail] } = await conversation.entries({ order: 'descending' }, 1, undefined, context);
      if (!tail) throw new Error('Missing completed transcript.');
      await conversation.commit(async tx => {
        (await tx.doc(Attempts, attempt.attemptId, {
          conversationId: conversation.id, baseRevision: attempt.baseRevision, priorAttemptId: attempt.priorAttemptId ?? null,
          checkpoint: null,
        })).checkpoint = tail.id;
      }, context);
    } finally {
      await harness.close(context);
    }
  } catch {
    if (runFailure) throw new Error('The AI did not complete the run.');
    throw new GenerationFailure('durable_trace_error', 'The agent session could not be saved or resumed.');
  }
}
