/**
 * Chat threads ("conversations") of the in-app assistants, so a user can reopen an earlier chat.
 *   kind 'owner'   -> owner/staff business assistant; exchanges in AiChat (adminId)
 *   kind 'student' -> student help assistant; exchanges in AiHelpChat (studentId)
 * Every query is pinned to (libraryId, userId, kind): nobody ever sees another user's threads, not even the
 * library owner a staff member's, and a student never an owner's.
 */
const mongoose = require('mongoose');
const AiConversation = require('../models/aiConversation.model');
const AiChat = require('../models/aiChat.model');
const AiHelpChat = require('../models/aiHelpChat.model');
const ApiError = require('../utils/ApiError');
const { istDateKey } = require('../utils/time');

const MAX_CONVERSATIONS = 50; // per user and kind; older threads are removed
const MAX_EXCHANGES = 200; // per thread; the next question starts a fresh thread
const TITLE_MAX = 60;
const DEFAULT_TITLE = 'New chat';
const LEGACY_GRACE_MS = 60 * 1000; // exchanges this new may still be getting attached to a thread

const KINDS = {
    owner: { model: AiChat, user: 'adminId', fields: 'prompt intent reply suggestedActions meta createdAt pendingAction.type pendingAction.status pendingAction.expiresAt pendingAction.preview pendingAction.result' },
    student: { model: AiHelpChat, user: 'studentId', fields: 'prompt reply engine createdAt' }
};

const oid = (v) => (v instanceof mongoose.Types.ObjectId ? v : new mongoose.Types.ObjectId(String(v)));
const kindOf = (kind) => {
    const k = KINDS[kind];
    if (!k) throw new ApiError(500, 'Unknown assistant');
    return k;
};
const owned = (kind, L, userId) => ({ libraryId: oid(L), userId: oid(userId), kind });

/** The user's own words, one line, cut to a short title. */
const titleFrom = (text) => {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!t) return DEFAULT_TITLE;
    return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1).trimEnd()}…` : t;
};

const view = (c) => ({
    id: String(c._id),
    title: c.title || DEFAULT_TITLE,
    messageCount: c.messageCount || 0,
    lastMessageAt: c.lastMessageAt,
    createdAt: c.createdAt
});

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Thread of this user, or 404 (another user's thread looks exactly like a missing one). */
const findOwned = async (kind, L, userId, id) => {
    if (!mongoose.isValidObjectId(id)) throw new ApiError(404, 'Conversation not found');
    const c = await AiConversation.findOne({ _id: oid(id), ...owned(kind, L, userId) });
    if (!c) throw new ApiError(404, 'Conversation not found');
    return c;
};

/** Soft-deletes threads beyond the newest MAX_CONVERSATIONS, with their messages. */
const prune = async (kind, L, userId) => {
    const old = await AiConversation.find(owned(kind, L, userId)).sort({ lastMessageAt: -1 }).skip(MAX_CONVERSATIONS).select('_id').lean();
    if (!old.length) return;
    const ids = old.map((c) => c._id);
    await AiConversation.updateMany({ _id: { $in: ids } }, { $set: { isDeleted: true } });
    await kindOf(kind).model.updateMany({ conversationId: { $in: ids } }, { $set: { isDeleted: true } });
};

/**
 * Owner exchanges saved before threads existed: grouped into one thread per day (IST), newest days first, once.
 * Only the newest MAX_CONVERSATIONS days are kept as threads; anything older stays out of the list.
 */
const adoptLegacy = async (L, userId) => {
    const base = { libraryId: oid(L), adminId: oid(userId), conversationId: null, createdAt: { $lt: new Date(Date.now() - LEGACY_GRACE_MS) } };
    if (!(await AiChat.exists({ ...base, isDeleted: false }))) return;
    const rows = await AiChat.find(base).select('_id prompt createdAt').sort({ createdAt: 1 }).limit(2000).lean();
    const days = new Map();
    for (const r of rows) {
        const key = istDateKey(r.createdAt);
        if (!days.has(key)) days.set(key, []);
        days.get(key).push(r);
    }
    const keep = [...days.keys()].sort().slice(-MAX_CONVERSATIONS);
    for (const key of keep) {
        const list = days.get(key);
        const c = await AiConversation.create({
            ...owned('owner', L, userId), title: titleFrom(list[0].prompt), messageCount: list.length,
            lastMessageAt: list[list.length - 1].createdAt
        });
        await AiChat.updateMany({ _id: { $in: list.map((r) => r._id) }, conversationId: null }, { $set: { conversationId: c._id } });
    }
    await prune('owner', L, userId);
};

/** The thread a new question goes into: the given one (must be the user's), or null to start one on save. */
exports.resolve = async (kind, L, userId, conversationId) => {
    if (!conversationId) return null;
    const c = await findOwned(kind, L, userId, conversationId);
    return c.messageCount >= MAX_EXCHANGES ? null : c;
};

/** Links a saved exchange to its thread (creating the thread on the first question) and returns the thread. */
exports.record = async (kind, L, userId, conversation, exchangeId, prompt) => {
    const k = kindOf(kind);
    let c = conversation;
    if (!c) {
        c = await AiConversation.create({ ...owned(kind, L, userId), title: titleFrom(prompt), messageCount: 0, lastMessageAt: new Date() });
        await prune(kind, L, userId);
    }
    if (exchangeId) await k.model.updateOne({ _id: exchangeId }, { $set: { conversationId: c._id } });
    const set = { lastMessageAt: new Date() };
    if (!c.titleEdited && (!c.messageCount || c.title === DEFAULT_TITLE)) set.title = titleFrom(prompt);
    const updated = await AiConversation.findOneAndUpdate({ _id: c._id }, { $set: set, $inc: { messageCount: 1 } }, { returnDocument: 'after' }).lean();
    return view(updated || c);
};

/** The last few turns of a thread, oldest first, to give the model context. */
exports.recentTurns = async (kind, conversation, turns = 6, maxChars = 600) => {
    if (!conversation) return [];
    const rows = await kindOf(kind).model.find({ conversationId: conversation._id }).select('prompt reply').sort({ createdAt: -1 }).limit(Math.ceil(turns / 2)).lean();
    const cut = (t) => String(t || '').slice(0, maxChars);
    return rows.reverse().flatMap((r) => [{ role: 'user', text: cut(r.prompt) }, { role: 'assistant', text: cut(r.reply) }]).filter((t) => t.text.trim()).slice(-turns);
};

exports.list = async (kind, L, userId, { search, limit } = {}) => {
    if (kind === 'owner') await adoptLegacy(L, userId);
    const q = { ...owned(kind, L, userId), messageCount: { $gt: 0 } };
    const s = String(search || '').trim().slice(0, 60);
    if (s) q.title = { $regex: escapeRegex(s), $options: 'i' };
    const rows = await AiConversation.find(q).sort({ lastMessageAt: -1 }).limit(Math.min(MAX_CONVERSATIONS, Number(limit) || MAX_CONVERSATIONS)).lean();
    return rows.map(view);
};

exports.get = async (kind, L, userId, id) => {
    const c = await findOwned(kind, L, userId, id);
    const k = kindOf(kind);
    const rows = await k.model.find({ conversationId: c._id, [k.user]: oid(userId), libraryId: oid(L) })
        .select(k.fields).sort({ createdAt: -1 }).limit(MAX_EXCHANGES).lean();
    const messages = rows.reverse().map((r) => ({
        id: String(r._id),
        prompt: r.prompt,
        reply: r.reply,
        intent: r.intent,
        engine: r.meta?.engine || r.engine,
        fellBack: r.meta?.fellBack,
        suggestedActions: r.suggestedActions,
        // the confirmation token is never stored in clear, so a reopened card is information only
        pendingAction: r.pendingAction?.type
            ? { type: r.pendingAction.type, status: r.pendingAction.status, expiresAt: r.pendingAction.expiresAt, preview: r.pendingAction.preview, result: r.pendingAction.result }
            : undefined,
        createdAt: r.createdAt
    }));
    return { conversation: view(c), messages };
};

/** An empty thread; earlier empty ones of the user are dropped so they never pile up. */
exports.create = async (kind, L, userId, title) => {
    await AiConversation.updateMany({ ...owned(kind, L, userId), messageCount: 0 }, { $set: { isDeleted: true } });
    const c = await AiConversation.create({ ...owned(kind, L, userId), title: title ? titleFrom(title) : DEFAULT_TITLE, titleEdited: !!title, messageCount: 0, lastMessageAt: new Date() });
    return view(c);
};

exports.rename = async (kind, L, userId, id, title) => {
    const c = await findOwned(kind, L, userId, id);
    c.title = titleFrom(title);
    c.titleEdited = true;
    await c.save();
    return view(c);
};

exports.remove = async (kind, L, userId, id) => {
    const c = await findOwned(kind, L, userId, id);
    await AiConversation.updateOne({ _id: c._id }, { $set: { isDeleted: true } });
    await kindOf(kind).model.updateMany({ conversationId: c._id }, { $set: { isDeleted: true } });
    return { id: String(c._id), deleted: true };
};

/** Every thread of the user (the "clear history" button). */
exports.removeAll = async (kind, L, userId) => {
    const ids = (await AiConversation.find(owned(kind, L, userId)).select('_id').lean()).map((c) => c._id);
    if (ids.length) await AiConversation.updateMany({ _id: { $in: ids } }, { $set: { isDeleted: true } });
};

exports.MAX_CONVERSATIONS = MAX_CONVERSATIONS;
exports.MAX_EXCHANGES = MAX_EXCHANGES;
exports._titleFrom = titleFrom;
