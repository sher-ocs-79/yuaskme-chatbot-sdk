// ─────────────────────────────────────────────────────────────────────────────
// Name gate middleware
//
// Intercepts incoming socket messages while the pipeline is waiting for the
// user to provide their name.  Once the name is collected (or declined), the
// gate clears itself and the original message is forwarded to the real handler.
//
// The name-extraction logic is injected by the caller so the SDK stays
// independent of any specific AI provider.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Capitalises each word of a name string.
 * @param {string} name
 * @returns {string}
 */
function capitalizeName(name) {
    return name
        .trim()
        .split(/\s+/)
        .map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ');
}

/**
 * Wraps a chat handler so that messages are intercepted for name collection
 * before being forwarded to the real handler.
 *
 * The gate activates when sessionStore.awaitingName.get(socket.id) === true.
 * Set that flag from inside any pipeline step or guard to trigger it.
 *
 * @param {object} socket           Socket.IO socket
 * @param {function} handler        The real message handler (async fn)
 * @param {object} options
 * @param {object} options.sessionStore
 *   Session store created by createSessionStore().  The gate reads/writes the
 *   awaitingName, userName, and identifiers Maps.
 * @param {function} options.extractName
 *   async (text: string, context?: object) => { name: string|null, isRefusal: boolean }
 *   Called when the user replies while the gate is active.
 *   - Return { name: 'Alice', isRefusal: false } to accept the name.
 *   - Return { name: null,    isRefusal: true  } when the user refuses to share.
 *   - Return { name: null,    isRefusal: false } when the reply contains no name
 *     (e.g. the user skipped straight to their actual question) — the gate clears
 *     itself and the message is forwarded unchanged.
 * @param {object} [options.messages]
 *   Override the built-in prompt strings.
 * @param {string} [options.messages.askAgain]
 *   Emitted when the user sends a blank message while the gate is active.
 * @param {string} [options.messages.greet]
 *   Emitted on first successful name collection.  Use {name} as a placeholder.
 * @param {string} [options.messages.rename]
 *   Emitted when the user provides a different name later.  Use {name}.
 * @param {string} [options.messages.refusal]
 *   Emitted when the user declines to share their name.
 * @returns {function} Wrapped async handler
 *
 * @example
 * // In your connection handler:
 * const chatHandler = createChatbotHandler(...);
 * const gatedHandler = withNameGate(socket, chatHandler, {
 *   sessionStore,
 *   extractName: async (text) => {
 *     const result = await myAI.extractName(text);
 *     return result; // { name, isRefusal }
 *   },
 * });
 * socket.on('chat', gatedHandler);
 */
export function withNameGate(socket, handler, { sessionStore, extractName, messages = {} }) {
    const msg = {
        askAgain: messages.askAgain ?? "I didn't catch your name. Could you please tell me your name?",
        greet:    messages.greet    ?? "Nice to meet you, {name}! What would you like to ask me?",
        rename:   messages.rename   ?? "Got it! I'll call you {name} from now on. What would you like to ask me?",
        refusal:  messages.refusal  ?? "No problem! What would you like to ask me?",
    };

    return async (payload) => {
        if (!sessionStore.awaitingName.get(socket.id)) return handler(payload);

        const raw = (
            typeof payload === 'string' ? payload : payload?.message || ''
        ).trim();

        if (!raw) {
            socket.emit('message', { message: msg.askAgain, ephemeral: true });
            return;
        }

        const context = {
            business_id: sessionStore.identifiers.get(socket.id) || null,
        };

        let name, isRefusal;
        try {
            ({ name, isRefusal } = await extractName(raw, context));
        } catch (err) {
            console.error('[nameGate] extractName threw — clearing gate and forwarding:', err);
            sessionStore.awaitingName.set(socket.id, false);
            return handler(payload);
        }

        if (name) {
            const formalName    = capitalizeName(name);
            const previousName  = sessionStore.userName.get(socket.id);
            sessionStore.userName.set(socket.id, formalName);
            sessionStore.awaitingName.set(socket.id, false);
            socket.emit('name_updated', { name: formalName });
            const template = previousName ? msg.rename : msg.greet;
            socket.emit('message', {
                message:   template.replace('{name}', formalName),
                ephemeral: true,
            });
            return;
        }

        if (isRefusal) {
            sessionStore.awaitingName.set(socket.id, false);
            socket.emit('message', { message: msg.refusal, ephemeral: true });
            return;
        }

        // No name found and not a refusal — user jumped straight to their question.
        // Clear the gate and let the message through.
        sessionStore.awaitingName.set(socket.id, false);
        return handler(payload);
    };
}
