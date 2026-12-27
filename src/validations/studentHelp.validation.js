const { z } = require('zod');

// Authenticated student help chatbot. No account/business data involved, so the body is small and strict,
// matching the public marketing-site chatbot's shape (publicChat.validation.js).
const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

const turn = z.strictObject({
    role: z.enum(['user', 'assistant']),
    text: z.string().trim().min(1).max(600),
});

const chat = z.object({
    body: z.strictObject({
        message: z.string().trim().min(1, 'Type a message first.').max(500, 'Please keep your message under 500 characters.'),
        // short recent-history the client replays each turn (older app versions); with a conversationId the server
        // uses the saved thread instead
        history: z.array(turn).max(6).optional().default([]),
        // the student's own chat thread to continue; omitted = a new thread titled from this message
        conversationId: objectId.optional(),
    }),
});

const title = z.string().trim().min(1, 'Name cannot be empty').max(80, 'Name too long');

const listConversations = z.object({
    query: z.object({
        search: z.string().trim().max(60).optional(),
        limit: z.coerce.number().int().min(1).max(50).optional(),
    }).optional().default({}),
});

const conversationParams = z.object({ params: z.object({ id: objectId }) });

const createConversation = z.object({ body: z.strictObject({ title: title.optional() }).optional().default({}) });

const renameConversation = z.object({ params: z.object({ id: objectId }), body: z.strictObject({ title }) });

module.exports = { chat, listConversations, conversationParams, createConversation, renameConversation };
