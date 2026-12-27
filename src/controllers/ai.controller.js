const catchAsync = require('../utils/catchAsync');
const ApiError = require('../utils/ApiError');
const audit = require('../utils/audit');
const { tenantId } = require('../middlewares/access.middleware');
const { oid } = require('../services/reportQuery');
const aiService = require('../services/ai.service');
const conversations = require('../services/aiConversation.service');

// Tenant as ObjectId. Only superadmin may target another library; everyone else is pinned to req.libraryId.
const scope = (req) => {
    const id = tenantId(req);
    if (!id) throw new ApiError(400, 'Library context required for assistant requests');
    return oid(id);
};

const ok = (res, data, message) => res.status(200).json({ success: true, message, data });

// The answer is saved into the user's chat thread (the given one, or a new one titled from this question).
exports.queryAssistant = catchAsync(async (req, res) => {
    const L = scope(req);
    const thread = await conversations.resolve('owner', L, req.user._id, req.body.conversationId);
    const result = await aiService.processQuery(L, req.user._id, req.body.prompt, req);
    const conversation = await conversations.record('owner', L, req.user._id, thread, result.id, req.body.prompt);
    ok(res, { ...result, conversationId: conversation.id, conversation }, 'AI response generated successfully');
});

exports.getInsights = catchAsync(async (req, res) => {
    ok(res, await aiService.generateInsights(scope(req)), 'Daily business insights generated successfully');
});

exports.getQuickPrompts = catchAsync(async (req, res) => {
    ok(res, aiService.getQuickPrompts(), 'Quick prompts retrieved successfully');
});

exports.getChatHistory = catchAsync(async (req, res) => {
    ok(res, await aiService.getChatHistory(scope(req), req.user._id, req.query.limit), 'Chat history retrieved successfully');
});

exports.clearChatHistory = catchAsync(async (req, res) => {
    const L = scope(req);
    await aiService.clearChatHistory(L, req.user._id);
    await conversations.removeAll('owner', L, req.user._id);
    res.status(200).json({ success: true, message: 'Conversation history cleared successfully' });
});

/* ------------------------------------------------ chat threads (own threads only) */
exports.listConversations = catchAsync(async (req, res) => {
    ok(res, await conversations.list('owner', scope(req), req.user._id, req.query), 'Conversations retrieved successfully');
});

exports.getConversation = catchAsync(async (req, res) => {
    ok(res, await conversations.get('owner', scope(req), req.user._id, req.params.id), 'Conversation retrieved successfully');
});

exports.createConversation = catchAsync(async (req, res) => {
    res.status(201).json({ success: true, message: 'Conversation started', data: await conversations.create('owner', scope(req), req.user._id, req.body.title) });
});

exports.renameConversation = catchAsync(async (req, res) => {
    ok(res, await conversations.rename('owner', scope(req), req.user._id, req.params.id, req.body.title), 'Conversation renamed');
});

exports.deleteConversation = catchAsync(async (req, res) => {
    ok(res, await conversations.remove('owner', scope(req), req.user._id, req.params.id), 'Conversation deleted');
});

// Explicit confirmation of a previously proposed action (nothing runs without this call)
exports.confirmAction = catchAsync(async (req, res) => {
    const L = scope(req);
    const result = await aiService.confirmAction(L, req.user._id, req.body.token, req, { studentId: req.body.studentId, method: req.body.method });
    audit(req, `ai.action.${result.type.toLowerCase()}`, 'AiChat', result.chatId, result.result);
    ok(res, result, 'Action completed');
});

exports.cancelAction = catchAsync(async (req, res) => {
    ok(res, await aiService.cancelAction(scope(req), req.user._id, req.body.token), 'Action cancelled');
});
