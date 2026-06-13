# @yuaskme/chatbot-sdk

Reusable chatbot pipeline framework with Socket.IO — guards, enrichers, dispatchers, session store, and name gate. Bring your own AI.

> Built for [YuAskMe](https://yuask.me) — the AI chatbot platform for businesses.

## What is this?

`@yuaskme/chatbot-sdk` is a **backend pipeline framework** for building real-time AI chatbots on top of Socket.IO. It gives you a structured, composable way to handle the full lifecycle of a chat message — from the moment a customer sends it to the moment the AI response reaches them — without dictating which AI provider you use, which database you store data in, or how your business logic works.

The SDK was extracted from a production chatbot system ([YuAskMe](https://yuaskme.com)) that powers chatbots across multiple business types — restaurants, hotels, and retail stores. The pipeline pattern it uses was developed to handle the complexity of real-world chatbots: stateful multi-turn flows, intent disambiguation, knowledge base lookups, real-time entity data, and human-handoff — all in a single request/response cycle.

### The problem it solves

A naive Socket.IO chatbot looks like this:

```js
socket.on('chat', async (message) => {
    const reply = await openai.chat(message.text);
    socket.emit('message', reply);
});
```

This works for demos. In production it falls apart because:

- **Business rules pile into one function.** Closed-hours checks, spam guards, order confirmation flows, name collection — they all end up as nested `if` statements in a single handler that becomes impossible to test or change safely.
- **No session state.** Each message arrives with no memory of what happened before. You bolt on a session object and pass it everywhere.
- **No separation between pre-AI and post-AI logic.** A "store is closed" message shouldn't call the AI at all. A booking intent needs to save a database record after the AI responds. These are fundamentally different concerns but end up tangled together.
- **Stateful flows break.** When a customer is mid-flow (confirming an order, providing their name, cancelling a reservation), a single mis-classified intent from the AI can blow up the flow. There's no interception layer.
- **One error kills everything.** An unhandled throw in a downstream step crashes the handler with no recovery path.

This SDK solves all of these with a single architectural pattern: the **pipeline**.

### How it works

Every incoming message passes through an ordered array of async step functions. Each step does one thing — classify intent, run guards, fetch KB data, call the AI, dispatch side-effects — and passes a context object to the next step. Any step can set `ctx.done = true` to stop the pipeline early.

Three plugin types slot in at specific points:

- **Guards** — run before the AI call. Check business rules, protect stateful flows, short-circuit when the AI isn't needed at all. Return `true` to stop the pipeline.
- **Enrichers** — run before prompt assembly. Inject live data (cart contents, booking history, customer tier) into the AI prompt without polluting the pipeline steps.
- **Dispatchers** — run after the AI responds. Handle intent-specific side-effects (save an order, emit a UI event, trigger a notification) without the AI step needing to know about them.

A shared **session store** — a plain object of `Map` instances keyed by `socket.id` — carries per-user state across turns (conversation history, last intent, awaiting-confirmation flags) without any external session infrastructure.

## How is this different from other chatbot tools?

### vs. simple Socket.IO / Express chatbot

The most common DIY approach is a single `socket.on('chat', handler)` function that grows until it's 300 lines long. This SDK imposes a structure on that handler — not to add ceremony, but to make each concern testable in isolation. Guards, enrichers, and dispatchers are plain functions you can unit-test without a socket. The pipeline runner is a for-loop — there's no magic.

### vs. Botpress / Rasa / Dialogflow

These are **full chatbot platforms** — they own the NLU, the dialogue manager, the training data, the deployment, and the UI. They're the right tool when you want a managed product. This SDK is the opposite: it owns only the transport layer (Socket.IO) and the message routing structure. You bring your own AI model, your own database, your own business logic. There's no training pipeline, no portal to log into, no vendor lock-in.

### vs. LangChain / LlamaIndex

LangChain and LlamaIndex are **AI orchestration frameworks** — they help you chain LLM calls, build RAG pipelines, and manage agents. They don't know anything about real-time sockets, session state, or user-facing chat UIs. This SDK is the layer below that — the real-time transport and routing layer that receives a socket message and decides what to do with it. You can use LangChain inside a pipeline step for the AI call; the two aren't competing.

### vs. raw Socket.IO

Socket.IO handles the WebSocket transport. This SDK handles everything that happens after a message arrives: session lookup, guard evaluation, AI call, enrichment, response dispatch, and cleanup. Without this SDK you write that logic yourself for every project.

### vs. serverless / webhook chatbots (Twilio, Meta, etc.)

Webhook-based chatbots are stateless HTTP request/response cycles. This SDK is built for **persistent socket connections** — the kind needed when a customer is typing in a live chat widget and expects instant, streaming responses. Session state lives in memory for the duration of the connection, not in a database round-trip on every message.

## Installation

```bash
npm install @yuaskme/chatbot-sdk socket.io
```

## Quick start

```js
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
} from '@yuaskme/chatbot-sdk';

// ── Extend the session store with your own Maps ────────────────────────────
const sessionStore = {
    ...createSessionStore(),
    cartItems: new Map(),   // application-specific addition
};

// ── Guards, enrichers, dispatchers ────────────────────────────────────────
const outsideHoursGuard = async ({ socket }) => {
    const hour = new Date().getHours();
    if (hour < 8 || hour >= 20) {
        socket.emit('message', { message: 'We are open 8 AM – 8 PM.' });
        return true;   // stop pipeline
    }
    return false;
};

const loyaltyEnricher = async ({ socket, sessionStore }) => {
    const tier = sessionStore.loyaltyTier?.get(socket.id);
    return tier ? { systemNote: `Customer is a ${tier} loyalty member.` } : null;
};

const bookingDispatcher = async ({ socket, responseData }) => {
    socket.emit('show_booking_form', { prefill: responseData?.extracted });
};

// Wrap sdkRunDispatcher when you need a pre-check (e.g. a DB template lookup)
async function runDispatcher(registry, intent, ctx) {
    // const template = await CustomResponses.findOne({ intent });
    // if (template) { ctx.socket.emit('message', { message: template.text }); return; }
    await sdkRunDispatcher(registry, intent, ctx);
}

// ── Pipeline ───────────────────────────────────────────────────────────────
const pipeline = [
    async (ctx) => {
        const category     = ctx.message.category ?? 'general';
        const PromptIntent = await myAI.classify(ctx.message.message, category);
        return { ...ctx, PromptIntent, category };
    },
    async (ctx) => {
        const guards  = ctx.guardRegistry[ctx.category] ?? [];
        const handled = await runGuards(guards, ctx);
        return handled ? { ...ctx, done: true } : ctx;
    },
    async (ctx) => {
        const enrichers   = ctx.enricherRegistry[ctx.category] ?? [];
        const enrichments = await runEnrichers(enrichers, ctx);
        return { ...ctx, enrichments };
    },
    async (ctx) => {
        const reply = await myAI.respond(ctx.message.message, ctx.PromptIntent.Intent);
        ctx.socket.emit('message', { message: reply });
        return { ...ctx, responseData: { text: reply } };
    },
    async (ctx) => {
        ctx.sessionStore.lastIntent.set(ctx.socket.id, ctx.PromptIntent.Intent);
        await runDispatcher(ctx.dispatcherRegistry, ctx.PromptIntent.Intent, ctx);
        return ctx;
    },
];

// ── Server ─────────────────────────────────────────────────────────────────
const app    = express();
const server = http.createServer(app);

const io = createChatbotSocket(server, {
    pipeline,
    sessionStore,

    guardRegistry:      buildGuardRegistry([{ for: 'general', guard: outsideHoursGuard }]),
    enricherRegistry:   buildEnricherRegistry([{ for: 'general', enricher: loyaltyEnricher }]),
    dispatcherRegistry: buildDispatcherRegistry([
        { intent: 'booking', dispatcher: bookingDispatcher },
        { intent: 'default', dispatcher: async () => {} },
    ]),

    chatEvent:   'chat',
    extractName: async (text) => myAI.extractName(text),

    corsOptions: { origin: 'http://localhost:5173' },

    // onConnection fires before the SDK's disconnect cleanup — safe to read
    // session data inside your disconnect handler.
    onConnection: (io, socket, sessionStore) => {
        socket.on('disconnect', () => {
            sessionStore.cartItems.delete(socket.id);   // clean up custom Maps
        });
    },
});

server.listen(3001);
```

## Concepts

### Pipeline

A pipeline is an ordered array of `async (ctx) => ctx` step functions. Each step receives the current context, may add fields, and returns it. Setting `ctx.done = true` stops all subsequent steps.

The context always contains:

| Field | Type | Description |
|-------|------|-------------|
| `io` | `Server` | Socket.IO server instance |
| `socket` | `Socket` | The connected socket |
| `message` | `object` | The incoming message payload |
| `sessionStore` | `SessionStore` | Per-socket session Maps |
| `guardRegistry` | `object` | Built with `buildGuardRegistry()` |
| `enricherRegistry` | `object` | Built with `buildEnricherRegistry()` |
| `dispatcherRegistry` | `object` | Built with `buildDispatcherRegistry()` |

Steps extend ctx freely — any field you return is available to downstream steps:

```js
async (ctx) => {
    const PromptIntent = await myAI.classify(ctx.message.message);
    return { ...ctx, PromptIntent };   // downstream steps read ctx.PromptIntent
}
```

Every step must return ctx (or an object derived from it). Returning `null` or `undefined` throws a descriptive error naming the offending step.

### Guards

Guards intercept a message before the AI response is sent. They run per-category in registration order. The first guard that returns `true` stops the pipeline.

```js
const nameChangeGuard = async ({ socket, message, PromptIntent, sessionStore }) => {
    if (PromptIntent?.Intent !== 'name_change') return false;
    // handle name change, update sessionStore.userName...
    return true;   // stop pipeline — no further steps run
};

buildGuardRegistry([
    { for: 'general',  guard: outsideHoursGuard },
    { for: 'general',  guard: nameChangeGuard },
    { for: 'ordering', guard: orderLockGuard },
]);
```

Guards are stateful-flow-aware by convention: check `sessionStore.lastIntent.get(socket.id)` to decide whether to intercept or pass through.

### Enrichers

Enrichers inject extra context into the AI prompt before the final response is generated. Multiple enrichers can target the same category — all run and their non-null return values are collected into an array.

```js
const cartEnricher = async ({ socket, sessionStore }) => {
    const cart = await db.getCart(sessionStore.identifiers.get(socket.id));
    return cart ? { cartSummary: JSON.stringify(cart) } : null;
};

buildEnricherRegistry([
    { for: 'order_taking', enricher: cartEnricher },
]);
```

Call `runEnrichers` inside your pipeline step to collect injections:

```js
async (ctx) => {
    const enrichers   = ctx.enricherRegistry[ctx.category] ?? [];
    const enrichments = await runEnrichers(enrichers, ctx);
    return { ...ctx, enrichments };
},
```

### Dispatchers

Dispatchers run after the AI response is emitted and handle intent-specific side-effects (persisting records, emitting extra UI events, etc.). Map `'default'` to catch unrecognised intents.

```js
const reservationDispatcher = async ({ socket, message, responseData }) => {
    await db.saveReservation({ text: message.message });
    socket.emit('show_reservation_form');
};

buildDispatcherRegistry([
    { intent: 'reservation', dispatcher: reservationDispatcher },
    { intent: 'chitchat',    dispatcher: chitchatDispatcher },
    { intent: 'greeting',    dispatcher: chitchatDispatcher },   // multiple intents → same dispatcher
    { intent: 'default',     dispatcher: defaultDispatcher },
]);
```

#### Custom dispatcher wrapper

Wrap `sdkRunDispatcher` when you need a pre-check before dispatch — for example, a database lookup for a workspace-level custom response template:

```js
import { runDispatcher as sdkRunDispatcher } from '@yuaskme/chatbot-sdk';

async function runDispatcher(registry, intent, ctx) {
    const template = await CustomResponses.findOne({ intent, workspace: ctx.workspaceId });
    if (template?.text) {
        ctx.socket.emit('message', { message: template.text, isHtml: true });
        return;
    }
    await sdkRunDispatcher(registry, intent, ctx);
}
```

### Session store

One store is shared across all connections. Every Map inside it is keyed by `socket.id`.

```js
import { createSessionStore } from '@yuaskme/chatbot-sdk';

// Built-in Maps (subset):
//   convoHistory, allMessages, prevResponses, lastIntent,
//   userName, identifiers, awaitingName, lastResponse, ...

const sessionStore = {
    ...createSessionStore(),
    // Add your own Maps:
    cartItems:   new Map(),
    loyaltyTier: new Map(),
};
```

Pass the store to `createChatbotSocket` so the pipeline and `onConnection` share the same instance. The SDK calls `initSocketSession` on connect (pre-fills boolean/array Maps) and `cleanupSocketSession` on disconnect (deletes all SDK Map entries for that socket). Clean up your own Maps inside `onConnection`'s disconnect handler:

```js
onConnection: (io, socket, sessionStore) => {
    socket.on('disconnect', () => {
        sessionStore.cartItems.delete(socket.id);
        sessionStore.loyaltyTier.delete(socket.id);
    });
},
```

### `onConnection` ordering

`onConnection` is called **before** the SDK registers its own disconnect cleanup. This means any disconnect handler you add inside `onConnection` runs first — while session data is still intact — and the SDK cleanup runs last. Always add disconnect handlers inside `onConnection`, not before calling `createChatbotSocket`.

### Name gate

Intercepts messages to collect the customer's name before the first real pipeline run. Activate it by setting `sessionStore.awaitingName.set(socket.id, true)` from any step or guard.

#### Simple (via config option)

Pass `extractName` to `createChatbotSocket` and the SDK wraps every chat handler automatically:

```js
createChatbotSocket(server, {
    extractName: async (text, context) => {
        return await myAI.extractName(text);
        // Must return { name: string|null, isRefusal: boolean }
    },
    nameGateMessages: {
        greet:   'Nice to meet you, {name}! How can I help?',
        rename:  'Got it, I\'ll call you {name}.',
        refusal: 'No problem! What can I help you with?',
    },
});
```

#### Advanced (via `withNameGate` directly)

Use this when you need to inject a dynamic value (e.g. `business_id` resolved during context load) into the `extractName` call. Omit `extractName` from the config and wire the gate manually inside `onConnection`:

```js
import { createChatbotHandler, withNameGate } from '@yuaskme/chatbot-sdk';

onConnection: (io, socket, sessionStore) => {
    const registries = { guardRegistry, enricherRegistry, dispatcherRegistry };
    const handler = createChatbotHandler(io, socket, pipeline, registries, sessionStore);

    const gatedHandler = withNameGate(socket, handler, {
        sessionStore,
        extractName: (text, ctx) => myAI.extractName(text, {
            business_id: sessionStore.identifiers.get(socket.id),
        }),
    });

    socket.on('chat', gatedHandler);
},
```

## API reference

### `createChatbotSocket(httpServer, config)`

Creates a Socket.IO server pre-wired with the pipeline.

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `pipeline` | `StepFn[]` | `[]` | Ordered pipeline step functions |
| `sessionStore` | `SessionStore` | auto | Pre-created store — share when extending with custom Maps |
| `guardRegistry` | `object` | `{}` | Built with `buildGuardRegistry()` |
| `enricherRegistry` | `object` | `{}` | Built with `buildEnricherRegistry()` |
| `dispatcherRegistry` | `object` | `{}` | Built with `buildDispatcherRegistry()` |
| `chatEvent` | `string` | `'chat'` | Socket event name for incoming messages |
| `extractName` | `async fn` | — | `(text, ctx?) => { name, isRefusal }` — enables name gate |
| `nameGateMessages` | `object` | — | Override name gate prompt strings |
| `onError` | `async fn` | — | `(error, ctx) => void` — custom pipeline error handler |
| `corsOptions` | `object` | `{}` | Merged into Socket.IO CORS config |
| `maxHttpBufferSize` | `number` | `5e6` | Socket.IO max buffer size (bytes) |
| `onConnection` | `fn` | — | `(io, socket, sessionStore) => void` — called on each new connection, before SDK disconnect cleanup |

Returns the Socket.IO `Server` instance.

---

### Registry builders

```js
buildGuardRegistry([
    { for: 'category', guard: myGuardFn },
]);

buildDispatcherRegistry([
    { intent: 'my_intent', dispatcher: myDispatcherFn },
    { intent: 'default',   dispatcher: fallbackFn },
]);

buildEnricherRegistry([
    { for: 'category', enricher: myEnricherFn },
]);
```

---

### Registry runners

```js
// Run from inside a pipeline step:
const handled = await runGuards(guardRegistry[category] ?? [], ctx);

const enrichments = await runEnrichers(enricherRegistry[category] ?? [], ctx);

await runDispatcher(dispatcherRegistry, intent, ctx);   // falls back to 'default'
```

---

### `createSessionStore()`

Returns a fresh store (a collection of `Map` instances keyed by `socket.id`).

Built-in Maps: `convoHistory`, `allMessages`, `prevResponses`, `lastResponse`, `lastIntent`, `userId`, `userName`, `identifiers`, `transactionId`, `chatType`, `awaitingName`, `currentSessionId`, `guestSessionToken`, `availabilityRooms`, `externalContext`, `awaitingOrderConfirmation`, `awaitingOrderPayment`, `awaitingCancellationRef`, `awaitingReservationConfirmation`, `awaitingHumanAssistanceConfirmation`, `pendingOrderNudgeTimers`, `upselled`, `pressedAssistance`.

---

### `initSocketSession(store, socketId)`

Pre-fills boolean/array Maps for a new socket. Called automatically by `createChatbotSocket` on connect.

### `cleanupSocketSession(store, socketId)`

Deletes all SDK Map entries for a socket. Called automatically by `createChatbotSocket` on disconnect. Custom Maps must be cleaned up manually.

---

### `createChatbotHandler(io, socket, steps, registries, sessionStore, onError)`

Low-level: creates a single socket message handler without setting up a Socket.IO server. Use when you need custom connection wiring.

### `runPipeline(steps, initialCtx, onError)`

Lowest-level: runs a steps array against an initial context object.

### `withNameGate(socket, handler, { sessionStore, extractName, messages })`

Wraps any chat handler to intercept messages for name collection. Activates when `sessionStore.awaitingName.get(socket.id) === true`. Emits `name_updated` with `{ name }` when a name is confirmed.

## React integration

A ready-to-use `useChatbot` hook and `ChatWidget` component are in [`examples/react/`](./examples/react/).

```jsx
import { ChatWidget } from './components/ChatWidget.jsx';

<ChatWidget
    serverUrl="http://localhost:3001"
    identifier="my-workspace"
    language="english"
    title="Chat with us"
    placeholder="Ask me anything…"
/>
```

The hook (`useChatbot`) handles the Socket.IO lifecycle, exposes `messages`, `sendMessage`, `isConnected`, `isBotTyping`, and `customerName`, and cleans up listeners on unmount.

For headless usage (bring your own UI):

```jsx
import { ChatbotProvider, useChatbotContext } from './components/ChatWidget.jsx';

function MyApp() {
    return (
        <ChatbotProvider serverUrl="http://localhost:3001" payload={{ identifier: 'my-workspace' }}>
            <MyChatUI />
        </ChatbotProvider>
    );
}

function MyChatUI() {
    const { messages, sendMessage, isConnected } = useChatbotContext();
    // ...
}
```

## Running the examples

**Backend** — full pipeline server with guards, enrichers, and dispatchers:

```bash
cd examples
npm install
node server.js        # listens on http://localhost:3001
```

**Frontend** — React chat widget (Vite dev server):

```bash
cd examples/react
npm install
npm run dev           # opens on http://localhost:5173
```

Open http://localhost:5173, click the chat button in the bottom-right corner, and start chatting.

## License

ISC — Developed by [Sherwin Ocubillo](https://yuask.me)
