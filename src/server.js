import { Server as SocketIO } from 'socket.io';
import { createChatbotHandler } from './pipeline.js';
import { withNameGate } from './nameGate.js';
import { createSessionStore, initSocketSession, cleanupSocketSession } from './session.js';

// ─────────────────────────────────────────────────────────────────────────────
// createChatbotSocket
//
// One-call setup for a Socket.IO chatbot server.
// Wires the pipeline, registries, session store, and optional name gate onto
// every new socket connection automatically.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Creates and configures a Socket.IO server with the chatbot pipeline.
 *
 * Minimal usage — bring your own pipeline steps:
 *
 *   const io = createChatbotSocket(httpServer, {
 *     pipeline: [classifyStep, guardStep, respondStep, dispatchStep],
 *     guardRegistry:      buildGuardRegistry(guardDefs),
 *     dispatcherRegistry: buildDispatcherRegistry(dispatcherDefs),
 *   });
 *
 * @param {import('http').Server} httpServer  Node.js http.Server
 * @param {object} config
 *
 * @param {Array<(ctx: object) => Promise<object>>} config.pipeline
 *   Ordered array of async step functions.  Each step receives ctx and must
 *   return a (possibly extended) ctx.  Set ctx.done = true to stop the pipeline.
 *
 * @param {Record<string, function[]>} [config.guardRegistry={}]
 *   Built with buildGuardRegistry().  Passed into every pipeline ctx.
 *
 * @param {Record<string, function[]>} [config.enricherRegistry={}]
 *   Built with buildEnricherRegistry().  Passed into every pipeline ctx.
 *
 * @param {Record<string, function>}   [config.dispatcherRegistry={}]
 *   Built with buildDispatcherRegistry().  Passed into every pipeline ctx.
 *
 * @param {string} [config.chatEvent='chat']
 *   Socket event name the server listens for incoming messages on.
 *
 * @param {function} [config.extractName]
 *   async (text: string, context?: object) => { name: string|null, isRefusal: boolean }
 *   When provided, wraps every chat handler with withNameGate().
 *   Omit this option to skip the name gate entirely.
 *
 * @param {object} [config.nameGateMessages]
 *   Override the name-gate prompt strings (see withNameGate docs).
 *
 * @param {function} [config.onError]
 *   async (error: Error, ctx: object) => void
 *   Custom pipeline error handler.  The default emits a fallback message and
 *   logs to console.
 *
 * @param {object} [config.corsOptions={}]
 *   Merged into the Socket.IO CORS config.
 *
 * @param {number} [config.maxHttpBufferSize=5e6]
 *   Socket.IO maxHttpBufferSize (bytes).
 *
 * @param {function} [config.onConnection]
 *   (io, socket, sessionStore) => void
 *   Called after the default wiring on each new connection.  Use this to
 *   attach additional socket event listeners (e.g. 'disconnect', admin events).
 *
 * @param {object} [config.sessionStore]
 *   Pass a pre-created session store if you need to share it across multiple
 *   servers or access it outside this function.  When omitted, one is created
 *   automatically.
 *
 * @returns {import('socket.io').Server}
 */
export function createChatbotSocket(httpServer, config = {}) {
    const {
        pipeline            = [],
        guardRegistry       = {},
        enricherRegistry    = {},
        dispatcherRegistry  = {},
        chatEvent           = 'chat',
        extractName,
        nameGateMessages,
        onError,
        corsOptions         = {},
        maxHttpBufferSize   = 5e6,
        onConnection,
        sessionStore: providedStore,
    } = config;

    const sessionStore = providedStore ?? createSessionStore();

    const io = new SocketIO(httpServer, {
        maxHttpBufferSize,
        cors: {
            origin:      true,
            methods:     ['GET', 'POST'],
            credentials: true,
            ...corsOptions,
        },
    });

    io.on('connection', (socket) => {
        initSocketSession(sessionStore, socket.id);

        const registries = { guardRegistry, enricherRegistry, dispatcherRegistry };
        const messageHandler = createChatbotHandler(
            io,
            socket,
            pipeline,
            registries,
            sessionStore,
            onError,
        );

        const chatHandler = extractName
            ? withNameGate(socket, messageHandler, {
                sessionStore,
                extractName,
                messages: nameGateMessages,
            })
            : messageHandler;

        socket.on(chatEvent, chatHandler);

        // onConnection is called before the SDK's disconnect cleanup so that any
        // disconnect handler the consumer registers inside onConnection fires first
        // (while session data is still intact) and the SDK cleanup runs last.
        if (onConnection) onConnection(io, socket, sessionStore);

        socket.on('disconnect', () => {
            cleanupSocketSession(sessionStore, socket.id);
        });
    });

    return io;
}
