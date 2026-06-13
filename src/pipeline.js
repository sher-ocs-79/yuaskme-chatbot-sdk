// ─────────────────────────────────────────────────────────────────────────────
// Pipeline runner
//
// The pipeline is an ordered array of async step functions.  Each step:
//   - receives the current context object (ctx)
//   - returns a new (or mutated) context object
//   - can set ctx.done = true to stop subsequent steps
//
// Context (ctx) always carries at minimum:
//   { io, socket, message, sessionStore, guardRegistry, enricherRegistry, dispatcherRegistry }
//
// Steps add domain fields as they run:
//   { category, intent, kb, responseData, CustomerPrompt, … }
//
// Steps are pure functions of ctx — they must not keep mutable state outside
// the Maps in sessionStore, which are explicitly keyed by socket.id.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Executes an ordered array of pipeline steps against an initial context.
 *
 * - Each step is called with the current ctx and must return a ctx.
 * - Setting ctx.done = true stops the pipeline immediately (no further steps run).
 * - If a step throws, onError is called with (error, ctx).  If no onError is
 *   provided the error propagates to the caller.
 *
 * @param {Array<(ctx: object) => Promise<object>>} steps
 * @param {object} initialCtx
 * @param {function} [onError]  async (error, ctx) => void
 * @returns {Promise<object>} final ctx
 */
export async function runPipeline(steps, initialCtx, onError) {
    let ctx = initialCtx;
    try {
        for (const step of steps) {
            const next = await step(ctx);
            if (next == null) {
                throw new Error(
                    `[chatbot-sdk] Pipeline step "${step.name || 'anonymous'}" returned ${next}. ` +
                    'Every step must return ctx (or a new object derived from ctx).'
                );
            }
            ctx = next;
            if (ctx.done) break;
        }
    } catch (error) {
        if (onError) {
            await onError(error, ctx);
        } else {
            throw error;
        }
    }
    return ctx;
}

/**
 * Creates a Socket.IO message handler that runs the given pipeline for every
 * incoming message on a socket.
 *
 * Usage:
 *   const handler = createChatbotHandler(io, socket, steps, registries, sessionStore, onError);
 *   socket.on('chat', handler);
 *
 * The handler merges io, socket, message, sessionStore, and the three
 * registries into the initial ctx so every step has access to them.
 * Steps can extend ctx freely by returning new properties.
 *
 * @param {object} io            Socket.IO server
 * @param {object} socket        Socket.IO socket
 * @param {Array<function>} steps  Ordered pipeline step functions
 * @param {object} [registries]
 * @param {object} [registries.guardRegistry]      built with buildGuardRegistry()
 * @param {object} [registries.enricherRegistry]   built with buildEnricherRegistry()
 * @param {object} [registries.dispatcherRegistry] built with buildDispatcherRegistry()
 * @param {object} [sessionStore]  shared session store (from createSessionStore())
 * @param {function} [onError]     async (error, ctx) => void
 * @returns {function}             async (message) => void
 *
 * @example
 * const handler = createChatbotHandler(io, socket, [
 *   async (ctx) => {
 *     const intent = await classifyIntent(ctx.message.text);
 *     return { ...ctx, intent };
 *   },
 *   async (ctx) => {
 *     const guards = ctx.guardRegistry['support'] ?? [];
 *     const handled = await runGuards(guards, ctx);
 *     return handled ? { ...ctx, done: true } : ctx;
 *   },
 *   async (ctx) => {
 *     const reply = await generateReply(ctx.message.text, ctx.intent);
 *     ctx.socket.emit('message', reply);
 *     return ctx;
 *   },
 * ], registries, store);
 */
export function createChatbotHandler(io, socket, steps, registries = {}, sessionStore = {}, onError) {
    const {
        guardRegistry      = {},
        enricherRegistry   = {},
        dispatcherRegistry = {},
    } = registries;

    const defaultErrorHandler = async (error, ctx) => {
        console.error('[chatbot-sdk] Pipeline error:', error);
        socket.emit('message', "Sorry, I didn't quite get that, can you please say it again.");
    };

    return async (message) => {
        const initialCtx = {
            io,
            socket,
            message,
            sessionStore,
            guardRegistry,
            enricherRegistry,
            dispatcherRegistry,
        };

        await runPipeline(steps, initialCtx, onError ?? defaultErrorHandler);
    };
}
