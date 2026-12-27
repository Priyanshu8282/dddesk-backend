const mongoose = require('mongoose');

/**
 * One finished focus-timer session of a student (Study Tools module), or one imported day total from the app's old
 * on-device log (`sessions` > 1, clientId 'import:YYYY-MM-DD'). Private to the student; never shown to staff or the owner.
 * `day` is the IST calendar day 'YYYY-MM-DD' the session ended on, so per-day totals are a plain group-by.
 */
const studentFocusSessionSchema = new mongoose.Schema({
    libraryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Library', required: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
    day: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    minutes: { type: Number, required: true, min: 1, max: 1440 },
    sessions: { type: Number, default: 1, min: 1, max: 200 },
    startedAt: { type: Date },
    endedAt: { type: Date },
    // set by the app so a retried upload (flaky network, offline queue, migration) never counts a session twice
    clientId: { type: String, trim: true, maxlength: 64 }
}, { timestamps: true });

studentFocusSessionSchema.index({ studentId: 1, libraryId: 1, day: -1 });
studentFocusSessionSchema.index({ studentId: 1, clientId: 1 }, { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } });

module.exports = mongoose.model('StudentFocusSession', studentFocusSessionSchema);
