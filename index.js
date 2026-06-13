// ─────────────────────────────────────────────────────────────────────────────
// @yuaskme/chatbot-sdk
//
// Reusable chatbot pipeline framework extracted from yuaskme-node.
//
// Quick-start:
//
//   import http from 'http';
//   import { createChatbotSocket, buildGuardRegistry, buildDispatcherRegistry } from '@yuaskme/chatbot-sdk';
//
//   const server = http.createServer();
//
//   const io = createChatbotSocket(server, {
//     pipeline: [
//       // Step 1 — classify intent with your own AI
//       async (ctx) => {
//         const intent = await myAI.classify(ctx.message.text);
//         return { ...ctx, intent };
//       },
//       // Step 2 — run guards for the current category
//       async (ctx) => {
//         const guards  = ctx.guardRegistry['support'] ?? [];
//         const handled = await runGuards(guards, ctx);
//         return handled ? { ...ctx, done: true } : ctx;
//       },
//       // Step 3 — generate and emit the response
//       async (ctx) => {
//         const reply = await myAI.respond(ctx.message.text, ctx.intent);
//         ctx.socket.emit('message', reply);
//         return { ...ctx, responseData: { text: reply } };
//       },
//       // Step 4 — dispatch to intent handler for side-effects
//       async (ctx) => {
//         await runDispatcher(ctx.dispatcherRegistry, ctx.intent, ctx);
//         return ctx;
//       },
//     ],
//     guardRegistry: buildGuardRegistry([
//       { for: 'support', guard: outsideHoursGuard },
//     ]),
//     dispatcherRegistry: buildDispatcherRegistry([
//       { intent: 'booking', dispatcher: bookingDispatcher },
//       { intent: 'default', dispatcher: defaultDispatcher },
//     ]),
//   });
//
//   server.listen(3000);
// ─────────────────────────────────────────────────────────────────────────────

// Socket.IO server factory — the main entry point for most consumers
export { createChatbotSocket } from './src/server.js';

// Low-level pipeline building blocks — use when you need custom wiring
export { runPipeline, createChatbotHandler } from './src/pipeline.js';

// Registry builders
export {
    buildGuardRegistry,
    buildDispatcherRegistry,
    buildEnricherRegistry,
} from './src/registry.js';

// Registry runners — call from inside pipeline steps
export {
    runGuards,
    runDispatcher,
    runEnrichers,
} from './src/registry.js';

// Session store
export {
    createSessionStore,
    initSocketSession,
    cleanupSocketSession,
} from './src/session.js';

// Name gate middleware — wrap any chat handler to collect the user's name first
export { withNameGate } from './src/nameGate.js';
