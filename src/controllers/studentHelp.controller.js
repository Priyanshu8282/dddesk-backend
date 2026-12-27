const catchAsync = require('../utils/catchAsync');
const ApiError = require('../utils/ApiError');
const svc = require('../services/studentHelp.service');
const conversations = require('../services/aiConversation.service');
const AiHelpChat = require('../models/aiHelpChat.model');

// a student only ever reaches their own library and their own threads
const who = (req) => {
    if (!req.libraryId || !req.user?._id) throw new ApiError(400, 'Library context required');
    return { L: req.libraryId, me: req.user._id };
};

exports.chat = catchAsync(async (req, res) => {
    const { message, history, conversationId } = req.body;
    const { L, me } = who(req);
    const thread = await conversations.resolve('student', L, me, conversationId);
    // a saved thread is the context; the client's replayed turns only count for a brand-new chat
    const context = thread ? await conversations.recentTurns('student', thread) : history;
    const { reply, engine } = await svc.reply(message, context);
    const saved = await AiHelpChat.create({ libraryId: L, studentId: me, prompt: message, reply, engine });
    const conversation = await conversations.record('student', L, me, thread, saved._id, message);
    res.status(200).json({ success: true, data: { id: String(saved._id), reply, engine, conversationId: conversation.id, conversation, createdAt: saved.createdAt } });
});

exports.quickPrompts = catchAsync(async (req, res) => {
    res.status(200).json({ success: true, data: svc.getQuickPrompts() });
});

exports.listConversations = catchAsync(async (req, res) => {
    const { L, me } = who(req);
    res.status(200).json({ success: true, data: await conversations.list('student', L, me, req.query) });
});

exports.getConversation = catchAsync(async (req, res) => {
    const { L, me } = who(req);
    res.status(200).json({ success: true, data: await conversations.get('student', L, me, req.params.id) });
});

exports.createConversation = catchAsync(async (req, res) => {
    const { L, me } = who(req);
    res.status(201).json({ success: true, data: await conversations.create('student', L, me, req.body.title) });
});

exports.renameConversation = catchAsync(async (req, res) => {
    const { L, me } = who(req);
    res.status(200).json({ success: true, data: await conversations.rename('student', L, me, req.params.id, req.body.title) });
});

exports.deleteConversation = catchAsync(async (req, res) => {
    const { L, me } = who(req);
    res.status(200).json({ success: true, data: await conversations.remove('student', L, me, req.params.id) });
});
