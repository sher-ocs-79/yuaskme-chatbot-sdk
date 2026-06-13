/**
 * Example: external chatbot backend using @yuaskme/chatbot-sdk
 *
 * Covers:
 *   - Extended session store (custom Maps alongside SDK defaults)
 *   - Guard + enricher + dispatcher registries
 *   - runEnrichers inside a pipeline step
 *   - Custom runDispatcher wrapper (pre-check before SDK dispatch)
 *   - Simple name gate via extractName config option
 *   - Advanced name gate via withNameGate inside onConnection
 *   - onConnection for per-socket side-effects and custom Map cleanup
 *
 * Install deps:
 *   npm install socket.io express @yuaskme/chatbot-sdk
 *
 * Run:
 *   node server.js
 */

import http from 'http';
import express from 'express';
import {
    createChatbotSocket,
    createSessionStore,
    buildGuardRegistry,
    buildEnricherRegistry,
    buildDispatcherRegistry,
    runGuards,
    runDispatcher as sdkRunDispatcher,
    runEnrichers,
    withNameGate,
} from '@yuaskme/chatbot-sdk';

// ── Session store ──────────────────────────────────────────────────────────
// Start with the SDK defaults (convoHistory, lastIntent, awaitingName, etc.)
// and add any application-specific Maps.
//
// Pass this instance to createChatbotSocket so that pipeline steps and the
// onConnection callback share the same store.

const sessionStore = {
    ...createSessionStore(),
    // Application-specific additions
    cartItems:   new Map(),   // Items added to cart this session
    loyaltyTier: new Map(),   // Customer loyalty tier (resolved on login)
};

// ── Your AI integration ────────────────────────────────────────────────────
// Replace these stubs with real calls to your LLM / intent-classifier / KB.

async function classifyIntent(text, category) {
    // e.g. call Claude / OpenAI / your own classifier
    // Returns { Intent: string, Category?: string }
    return { Intent: 'inquiry', Category: category ?? 'general' };
}

async function generateReply(text, intent, convoHistory = []) {
    // e.g. call your AI with conversation history for context
    return `Echo [${intent}]: ${text}`;
}

async function extractNameFromText(text, context) {
    // context may contain dynamic fields your pipeline injects (e.g. business_id)
    // Should return { name: string|null, isRefusal: boolean }
    return { name: null, isRefusal: false };
}

// ── Guards ─────────────────────────────────────────────────────────────────
// Guards run per-category before the AI response is generated.
// Return true to stop the pipeline (message fully handled).
// Return false to pass through to the next guard / pipeline step.

const outsideHoursGuard = async ({ socket, message }) => {
    const hour = new Date().getHours();
    if (hour < 8 || hour >= 20) {
        socket.emit('message', { message: 'We are open 8 AM – 8 PM. Please try again then.' });
        return true;
    }
    return false;
};

const nameChangeGuard = async ({ socket, message, PromptIntent, sessionStore }) => {
    if (PromptIntent?.Intent !== 'name_change') return false;
    // Extract the new name, update sessionStore.userName, emit name_updated…
    // Return true only when the guard fully handles the message.
    return false;
};

// ── Enrichers ──────────────────────────────────────────────────────────────
// Enrichers inject extra context into the AI prompt before the final call.
// They run after KB / intent classification but before prompt assembly.
// Return any value to collect it; return null to skip silently.

const loyaltyEnricher = async ({ socket, message, sessionStore }) => {
    const tier = sessionStore.loyaltyTier.get(socket.id);
    if (!tier) return null;
    return { systemNote: `Customer is a ${tier} loyalty member.` };
};

// ── Dispatchers ────────────────────────────────────────────────────────────
// Dispatchers run after the AI response is emitted.
// Use them for side-effects: persisting records, emitting extra UI events, etc.

const bookingDispatcher = async ({ socket, message, responseData }) => {
    console.log('[bookingDispatcher] intent detected for:', message.message);
    socket.emit('show_booking_form', { prefill: responseData?.extracted });
};

const defaultDispatcher = async ({ socket, message, responseData }) => {
    // Add analytics, logging, or other side-effects here.
};

// ── Custom runDispatcher wrapper ───────────────────────────────────────────
// Wrap sdkRunDispatcher when you need a pre-check before dispatch fires —
// for example, a database lookup for a workspace-level custom response template.
// If you have no pre-check, import runDispatcher from the SDK and call it directly.

async function runDispatcher(registry, intent, ctx) {
    // Example: check your database for a workspace-level custom response.
    // const template = await CustomResponses.findOne({ intent, workspace: ctx.workspaceId });
    // if (template?.text) {
    //     ctx.socket.emit('message', { message: template.text, isHtml: true });
    //     return;
    // }
    await sdkRunDispatcher(registry, intent, ctx);
}

// ── Pipeline steps ─────────────────────────────────────────────────────────
// Steps are plain async functions: (ctx) => Promise<ctx>
// Each step extends ctx and returns it.  Set ctx.done = true to stop early.
//
// ctx always carries: io, socket, message, sessionStore,
//                     guardRegistry, enricherRegistry, dispatcherRegistry.

const pipeline = [
    // 1. Classify intent
    async (ctx) => {
        const category     = ctx.message.category ?? 'general';
        const PromptIntent = await classifyIntent(ctx.message.message, category);
        return { ...ctx, PromptIntent, category };
    },

    // 2. Run guards for this category — stops pipeline if handled
    async (ctx) => {
        const guards  = ctx.guardRegistry[ctx.category] ?? [];
        const handled = await runGuards(guards, ctx);
        return handled ? { ...ctx, done: true } : ctx;
    },

    // 3. Load conversation history from session store
    async (ctx) => {
        const convoHistory = ctx.sessionStore.convoHistory.get(ctx.socket.id) ?? [];
        return { ...ctx, convoHistory };
    },

    // 4. Run enrichers to inject extra context before the AI call
    async (ctx) => {
        const enrichers   = ctx.enricherRegistry[ctx.category] ?? [];
        const enrichments = await runEnrichers(enrichers, ctx);
        // enrichments is an array of non-null values from each enricher.
        // Merge them or pass them directly to your prompt-building function.
        return { ...ctx, enrichments };
    },

    // 5. Generate AI response and emit to client
    async (ctx) => {
        const reply = await generateReply(
            ctx.message.message,
            ctx.PromptIntent.Intent,
            ctx.convoHistory,
        );
        ctx.socket.emit('message', { message: reply, isHtml: false });

        // Append to conversation history for the next turn
        const history = ctx.sessionStore.convoHistory.get(ctx.socket.id) ?? [];
        history.push(
            { role: 'user',      content: ctx.message.message },
            { role: 'assistant', content: reply },
        );
        ctx.sessionStore.convoHistory.set(ctx.socket.id, history);

        return { ...ctx, responseData: { text: reply } };
    },

    // 6. Track last intent and dispatch for side-effects
    async (ctx) => {
        ctx.sessionStore.lastIntent.set(ctx.socket.id, ctx.PromptIntent.Intent);
        await runDispatcher(ctx.dispatcherRegistry, ctx.PromptIntent.Intent, ctx);
        return ctx;
    },
];

// ── Server setup ───────────────────────────────────────────────────────────

const app    = express();
const server = http.createServer(app);

app.use(express.json());
app.get('/health', (_req, res) => res.json({ status: 'ok' }));

const io = createChatbotSocket(server, {
    pipeline,
    sessionStore,   // share the extended store; pipeline ctx and onConnection use the same instance

    guardRegistry: buildGuardRegistry([
        { for: 'general', guard: outsideHoursGuard },
        { for: 'general', guard: nameChangeGuard },
    ]),

    dispatcherRegistry: buildDispatcherRegistry([
        { intent: 'booking', dispatcher: bookingDispatcher },
        { intent: 'default', dispatcher: defaultDispatcher },
    ]),

    enricherRegistry: buildEnricherRegistry([
        { for: 'general', enricher: loyaltyEnricher },
    ]),

    chatEvent: 'chat',   // React client emits: socket.emit('chat', payload)

    // Simple name gate: pass extractName here and the SDK wraps every chat handler
    // automatically.  For the advanced pattern (inject dynamic context into extractName),
    // see the "Advanced name gate" comment block below and omit this option.
    extractName: extractNameFromText,

    corsOptions: {
        origin: 'http://localhost:5173',   // React dev server
    },

    // onConnection fires BEFORE the SDK's disconnect cleanup handler is registered.
    // Any 'disconnect' handler you add here therefore runs while session data is still
    // intact — use this to safely clean up application-specific Maps.
    onConnection: (io, socket, sessionStore) => {
        console.log(`[server] connected: ${socket.id}`);

        socket.on('disconnect', () => {
            // Clean up application-specific Maps not covered by cleanupSocketSession.
            // The SDK cleans up all Maps from createSessionStore() automatically.
            sessionStore.cartItems.delete(socket.id);
            sessionStore.loyaltyTier.delete(socket.id);
            console.log(`[server] disconnected: ${socket.id}`);
        });

        // Example: broadcast workspace metadata to the client on connect
        socket.emit('workspace_meta', { theme: 'default', language: 'english' });
    },
});

// ── Advanced name gate (alternative to the extractName option above) ────────
//
// Use this pattern when you need to inject a dynamic value (e.g. business_id
// resolved during context load) into the extractName call.  Omit extractName
// from the createChatbotSocket config and register the gated handler manually
// inside onConnection instead:
//
//   import { createChatbotHandler, withNameGate } from '@yuaskme/chatbot-sdk';
//
//   onConnection: (io, socket, sessionStore) => {
//       const registries = { guardRegistry, enricherRegistry, dispatcherRegistry };
//       const handler = createChatbotHandler(io, socket, pipeline, registries, sessionStore);
//
//       const gatedHandler = withNameGate(socket, handler, {
//           sessionStore,
//           extractName: (text, ctx) => extractNameFromText(text, {
//               business_id: sessionStore.identifiers.get(socket.id),
//           }),
//       });
//
//       socket.on('chat', gatedHandler);
//   }

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
    console.log(`Chatbot server listening on http://localhost:${PORT}`);
});
