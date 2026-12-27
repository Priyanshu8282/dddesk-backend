const mongoose = require('mongoose');

// One question/answer exchange of the student "how do I use DDdesk?" help assistant, saved so the student can
// reopen a past conversation. Only what the student typed and the reply are stored; the assistant itself still has
// no access to any account data (see studentHelp.service.js).
const aiHelpChatSchema = new mongoose.Schema({
    libraryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Library', required: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
    // set right after the exchange is saved (aiConversation.service record)
    conversationId: { type: mongoose.Schema.Types.ObjectId, ref: 'AiConversation' },
    prompt: { type: String, required: true, trim: true, maxlength: 1000 },
    reply: { type: String, required: true },
    engine: { type: String, default: 'fallback' },
    isDeleted: { type: Boolean, default: false }
}, { timestamps: true });

aiHelpChatSchema.index({ conversationId: 1, isDeleted: 1, createdAt: 1 });
aiHelpChatSchema.index({ libraryId: 1, studentId: 1, createdAt: -1 });

aiHelpChatSchema.pre(['find', 'findOne', 'countDocuments'], function () {
    if (this.getQuery().isDeleted === undefined) this.where({ isDeleted: false });
});

module.exports = mongoose.model('AiHelpChat', aiHelpChatSchema);
