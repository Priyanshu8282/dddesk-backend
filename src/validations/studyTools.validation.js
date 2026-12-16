const { z } = require('zod');

const objectId = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid ID');
const idParam = z.object({ params: z.object({ id: objectId }) });

const createNote = z.object({
    body: z.object({
        title: z.string().trim().max(120).optional(),
        body: z.string().trim().max(10000).optional()
    })
});

const updateNote = z.object({
    params: z.object({ id: objectId }),
    body: z.object({
        title: z.string().trim().max(120).optional(),
        body: z.string().trim().max(10000).optional(),
        pinned: z.boolean().optional()
    })
});

const createHabit = z.object({
    body: z.object({
        name: z.string().trim().min(1, 'Name is required').max(60),
        icon: z.string().trim().max(40).optional()
    })
});

const renameHabit = z.object({
    params: z.object({ id: objectId }),
    body: z.object({
        name: z.string().trim().min(1).max(60).optional(),
        icon: z.string().trim().max(40).optional()
    })
});

const setHabitToday = z.object({
    params: z.object({ id: objectId }),
    body: z.object({ done: z.boolean().optional() })
});

module.exports = { idParam, createNote, updateNote, createHabit, renameHabit, setHabitToday };
