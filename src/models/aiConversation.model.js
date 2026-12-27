const mongoose = require('mongoose');

// One chat thread of the in-app assistant. Strictly per user and per library: an owner/staff thread
// (kind 'owner', userId = Admin) or a student help thread (kind 'student', userId = Student).
// The messages themselves live in AiChat (owner) / AiHelpChat (student), linked by conversationId.
// The title is only ever the user's own first question (trimmed), or a name the user typed.
const aiConversationSchema = new mongoose.Schema({
    libraryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Library', required: true },
    userId: { type: mongoose.Schema.Types.ObjectId, required: true },
    kind: { type: String, enum: ['owner', 'student'], required: true },
    title: { type: String, trim: true, maxlength: 80, default: 'New chat' },
    // a title the user typed is never replaced by the first-question title
    titleEdited: { type: Boolean, default: false },
    // number of question/answer exchanges in the thread
    messageCount: { type: Number, default: 0, min: 0 },
    lastMessageAt: { type: Date, default: Date.now },
    isDeleted: { type: Boolean, default: false }
}, { timestamps: true });

aiConversationSchema.index({ libraryId: 1, userId: 1, kind: 1, isDeleted: 1, lastMessageAt: -1 });

aiConversationSchema.pre(['find', 'findOne', 'countDocuments', 'findOneAndUpdate'], function () {
    if (this.getQuery().isDeleted === undefined) this.where({ isDeleted: false });
});

module.exports = mongoose.model('AiConversation', aiConversationSchema);
