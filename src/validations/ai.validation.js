const { z } = require('zod');

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid id');

const queryAi = z.object({
    body: z.object({
        prompt: z.string().trim().min(1, 'Prompt cannot be empty').max(1000, 'Prompt too long'),
        libraryId: objectId.optional(), // honoured for superadmin only
        // the chat thread to continue; omitted = a new thread titled from this question
        conversationId: objectId.optional()
    }),
    query: z.object({ libraryId: objectId.optional() }).optional().default({})
});

const historyQuery = z.object({
    query: z.object({
        limit: z.coerce.number().int().min(1).max(50).optional().default(20),
        libraryId: objectId.optional()
    }).optional().default({})
});

const tenantQuery = z.object({
    query: z.object({ libraryId: objectId.optional() }).optional().default({})
});

const confirmAction = z.object({
    body: z.object({
        token: z.string().regex(/^[a-f0-9]{48}$/, 'Invalid confirmation token'),
        libraryId: objectId.optional(),
        // fee recorded by voice: which of the proposed students, and the payment method if changed on the card
        studentId: objectId.optional(),
        method: z.enum(['cash', 'upi', 'card', 'cheque', 'bank_transfer', 'online']).optional()
    }),
    query: z.object({ libraryId: objectId.optional() }).optional().default({})
});

const libQuery = z.object({ libraryId: objectId.optional() }).optional().default({});
const title = z.string().trim().min(1, 'Name cannot be empty').max(80, 'Name too long');

const listConversations = z.object({
    query: z.object({
        search: z.string().trim().max(60).optional(),
        limit: z.coerce.number().int().min(1).max(50).optional(),
        libraryId: objectId.optional()
    }).optional().default({})
});

const conversationParams = z.object({
    params: z.object({ id: objectId }),
    query: libQuery
});

const createConversation = z.object({
    body: z.object({ title: title.optional(), libraryId: objectId.optional() }).optional().default({}),
    query: libQuery
});

const renameConversation = z.object({
    params: z.object({ id: objectId }),
    body: z.object({ title, libraryId: objectId.optional() }),
    query: libQuery
});

module.exports = {
    listConversations,
    conversationParams,
    createConversation,
    renameConversation,
    queryAi,
    historyQuery,
    tenantQuery,
    confirmAction
};
