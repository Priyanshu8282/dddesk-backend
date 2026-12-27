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

// ─── Focus timer + exam countdown ────────────────────────────────────────────────
// IST calendar day written 'YYYY-MM-DD' that really exists (rejects 2027-02-30)
const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a YYYY-MM-DD date').refine((k) => {
    const [y, m, d] = k.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}, 'Not a real date');
const clientId = z.string().trim().min(1).max(64).regex(/^[\w:.-]+$/, 'Invalid client id');
const isoDate = z.coerce.date();

const focusStats = z.object({
    query: z.object({ days: z.coerce.number().int().min(1).max(90).optional() }).optional()
});

const logFocusSession = z.object({
    body: z.object({
        minutes: z.number().int().min(1).max(600),
        startedAt: isoDate.optional(),
        endedAt: isoDate.optional(),
        clientId: clientId.optional()
    })
});

const listFocusSessions = z.object({
    query: z.object({ limit: z.coerce.number().int().min(1).max(100).optional() }).optional()
});

// the app's old on-device daily totals, uploaded once (see the app's study sync)
const importFocusDays = z.object({
    body: z.object({
        days: z.array(z.object({
            date: dayKey,
            minutes: z.number().int().min(1).max(1440),
            sessions: z.number().int().min(1).max(200)
        })).min(1).max(120)
    })
});

const examFields = {
    name: z.string().trim().min(1, 'Name is required').max(80),
    date: dayKey,
    subject: z.string().trim().max(60).optional(),
    notes: z.string().trim().max(500).optional()
};

const createExam = z.object({ body: z.object({ ...examFields, clientId: clientId.optional() }) });

const updateExam = z.object({
    params: z.object({ id: objectId }),
    body: z.object({
        name: examFields.name.optional(),
        date: dayKey.optional(),
        subject: examFields.subject,
        notes: examFields.notes
    })
});

const importExams = z.object({
    body: z.object({ exams: z.array(z.object({ ...examFields, clientId })).min(1).max(50) })
});

module.exports = {
    idParam, createNote, updateNote, createHabit, renameHabit, setHabitToday,
    focusStats, logFocusSession, listFocusSessions, importFocusDays, createExam, updateExam, importExams
};
