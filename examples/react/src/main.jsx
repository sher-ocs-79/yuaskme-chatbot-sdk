import React from 'react';
import { createRoot } from 'react-dom/client';
import { ChatWidget } from '../components/ChatWidget.jsx';

function App() {
    return (
        <>
            {/* Page content — in a real app this is your website */}
            <div style={{ padding: '40px', maxWidth: '640px', margin: '0 auto' }}>
                <h1 style={{ fontSize: '24px', fontWeight: 700, marginBottom: '12px', color: '#1e293b' }}>
                    Chatbot SDK — React Example
                </h1>
                <p style={{ color: '#64748b', lineHeight: '1.6' }}>
                    The chat widget is in the bottom-right corner. Click the button to open it.
                    Messages are handled by the local example server running on{' '}
                    <code style={{ background: '#e2e8f0', padding: '2px 6px', borderRadius: '4px', fontSize: '13px' }}>
                        http://localhost:3001
                    </code>
                    .
                </p>
            </div>

            {/* Drop-in chat widget */}
            <ChatWidget
                serverUrl="http://localhost:3001"
                identifier="demo-workspace"
                language="english"
                title="SDK Demo Chat"
                placeholder="Ask me anything…"
            />
        </>
    );
}

createRoot(document.getElementById('root')).render(<App />);
